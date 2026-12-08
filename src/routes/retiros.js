const router = require('express').Router();
const db = require('../db');
const { autenticar, permitir, ah } = require('../middleware/auth');
const { validarClabe, cifrar } = require('../utils/clabe');
const { liberarRetiros } = require('../jobs/retiros');

const MULTIPLO = 500;   // los retiros son en múltiplos de 500 créditos
const PORCENTAJE = 0.8; // se paga el 80% del valor
const DIAS_RETENCION = 15;

// Tasas de retención como fracción (0.01 = 1%). Se dejan en 0 hasta confirmarlas con un contador.
const TASA_ISR = Number(process.env.RETENCION_ISR || 0);
const TASA_IVA = Number(process.env.RETENCION_IVA || 0);
const redondear = n => Math.round(n * 100) / 100;

// RFC de persona física (13) o moral (12): letras, fecha AAMMDD y homoclave
function rfcValido(rfc) {
  const m = /^[A-ZÑ&]{3,4}(\d{2})(\d{2})(\d{2})[A-Z0-9]{3}$/.exec(rfc);
  if (!m) return false;
  const mes = Number(m[2]), dia = Number(m[3]);
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31;
}

// El donador registra su CLABE (se guarda cifrada)
router.put('/donador/clabe', autenticar, permitir('donador'), ah(async (req, res) => {
  const clabe = String(req.body.clabe || '').replace(/\s/g, '');
  if (!validarClabe(clabe))
    return res.status(400).json({ error: 'La CLABE debe tener 18 dígitos y un dígito verificador válido' });
  await db.query('UPDATE usuarios SET cuenta_clabe_cifrada = $1 WHERE id = $2', [cifrar(clabe), req.usuario.id]);
  res.json({ mensaje: 'CLABE registrada', terminacion: clabe.slice(-4) });
}));

// RF-18: el donador registra su RFC
router.put('/donador/fiscal', autenticar, permitir('donador'), ah(async (req, res) => {
  const rfc = String(req.body.rfc || '').replace(/\s/g, '').toUpperCase();
  if (!rfcValido(rfc))
    return res.status(400).json({ error: 'El RFC no tiene un formato válido (12 caracteres para persona moral, 13 para persona física)' });
  await db.query('UPDATE usuarios SET rfc = $1 WHERE id = $2', [rfc, req.usuario.id]);
  res.json({ mensaje: 'RFC registrado', rfc });
}));

router.get('/donador/fiscal', autenticar, permitir('donador'), ah(async (req, res) => {
  const r = await db.query('SELECT rfc FROM usuarios WHERE id = $1', [req.usuario.id]);
  res.json({ rfc: r.rows[0].rfc });
}));

// Solicitar un retiro: se descuentan los créditos y el pago queda en retención 15 días
router.post('/retiros', autenticar, permitir('donador'), ah(async (req, res) => {
  const creditos = Number(req.body.creditos);
  if (!Number.isInteger(creditos) || creditos <= 0 || creditos % MULTIPLO !== 0)
    return res.status(400).json({ error: 'Solo se retiran créditos en múltiplos de ' + MULTIPLO });

  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const u = await c.query(
      'SELECT saldo_creditos, cuenta_clabe_cifrada, rfc FROM usuarios WHERE id = $1 FOR UPDATE', [req.usuario.id]);
    if (!u.rows[0].cuenta_clabe_cifrada) {
      await c.query('ROLLBACK');
      return res.status(400).json({ error: 'Primero registra tu CLABE' });
    }
    if (!u.rows[0].rfc) {
      await c.query('ROLLBACK');
      return res.status(400).json({ error: 'Primero registra tu RFC' });
    }
    if (u.rows[0].saldo_creditos < creditos) {
      await c.query('ROLLBACK');
      return res.status(402).json({ error: 'Saldo insuficiente para este retiro' });
    }
    const bruto = Math.round(creditos * PORCENTAJE);
    const isr = redondear(bruto * TASA_ISR);
    const iva = redondear(bruto * TASA_IVA);
    const neto = redondear(bruto - isr - iva);

    await c.query('UPDATE usuarios SET saldo_creditos = saldo_creditos - $1 WHERE id = $2', [creditos, req.usuario.id]);
    const r = await c.query(
      `INSERT INTO retiros(usuario_id, creditos, monto_pesos, retencion_isr, retencion_iva, monto_neto, rfc_donador, estado, fecha_liberacion)
       VALUES($1, $2, $3, $4, $5, $6, $7, 'retencion', now() + make_interval(days => $8::int))
       RETURNING id, creditos, monto_pesos AS monto_bruto, retencion_isr, retencion_iva, monto_neto, estado, fecha_liberacion`,
      [req.usuario.id, creditos, bruto, isr, iva, neto, u.rows[0].rfc, DIAS_RETENCION]);
    await c.query(
      "INSERT INTO transacciones(usuario_id, tipo, monto, referencia) VALUES($1, 'retiro', $2, $3)",
      [req.usuario.id, -creditos, 'retiro-' + r.rows[0].id]);
    await c.query('COMMIT');
    res.status(201).json(r.rows[0]);
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

// Mis retiros
router.get('/retiros', autenticar, permitir('donador'), ah(async (req, res) => {
  const r = await db.query(
    `SELECT id, creditos, monto_pesos AS monto_bruto, retencion_isr, retencion_iva, monto_neto,
            estado, fecha_solicitud, fecha_liberacion
     FROM retiros WHERE usuario_id = $1 ORDER BY id DESC`, [req.usuario.id]);
  res.json(r.rows);
}));

// RF-18: comprobante interno del retiro (monto bruto, retenciones y neto)
router.get('/retiros/:id/comprobante', autenticar, permitir('donador'), ah(async (req, res) => {
  if (!/^\d+$/.test(req.params.id))
    return res.status(400).json({ error: 'El id del retiro debe ser un número' });
  const r = await db.query(
    `SELECT id, creditos, monto_pesos, retencion_isr, retencion_iva, monto_neto, rfc_donador,
            estado, fecha_solicitud, fecha_liberacion
     FROM retiros WHERE id = $1 AND usuario_id = $2`, [req.params.id, req.usuario.id]);
  const x = r.rows[0];
  if (!x) return res.status(404).json({ error: 'Retiro no encontrado' });
  res.json({
    comprobante: `COM-${new Date(x.fecha_solicitud).getFullYear()}-${String(x.id).padStart(4, '0')}`,
    rfc: x.rfc_donador,
    creditos: x.creditos,
    montoBruto: Number(x.monto_pesos),
    retencionIsr: Number(x.retencion_isr),
    retencionIva: Number(x.retencion_iva),
    montoNeto: Number(x.monto_neto),
    estado: x.estado,
    fechaSolicitud: x.fecha_solicitud,
    fechaLiberacion: x.fecha_liberacion,
    leyenda: 'Comprobante interno de retiro. No es un CFDI: la facturación y las retenciones deben validarse con un contador.'
  });
}));

// SOLO PARA DESARROLLO: libera los retiros vencidos sin esperar a la tarea programada
if (process.env.NODE_ENV !== 'production') {
  router.post('/dev/liberar-retiros', autenticar, permitir('admin'), ah(async (req, res) => {
    res.json({ retirosLiberados: await liberarRetiros() });
  }));
}

module.exports = router;