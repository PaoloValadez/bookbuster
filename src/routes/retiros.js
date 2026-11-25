const router = require('express').Router();
const db = require('../db');
const { autenticar, permitir, ah } = require('../middleware/auth');
const { validarClabe, cifrar } = require('../utils/clabe');
const { liberarRetiros } = require('../jobs/retiros');

const MULTIPLO = 500;   // los retiros son en múltiplos de 500 créditos
const PORCENTAJE = 0.8; // se paga el 80% del valor
const DIAS_RETENCION = 15;

// El donador registra su CLABE (se guarda cifrada)
router.put('/donador/clabe', autenticar, permitir('donador'), ah(async (req, res) => {
  const clabe = String(req.body.clabe || '').replace(/\s/g, '');
  if (!validarClabe(clabe))
    return res.status(400).json({ error: 'La CLABE debe tener 18 dígitos y un dígito verificador válido' });
  await db.query('UPDATE usuarios SET cuenta_clabe_cifrada = $1 WHERE id = $2', [cifrar(clabe), req.usuario.id]);
  res.json({ mensaje: 'CLABE registrada', terminacion: clabe.slice(-4) });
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
      'SELECT saldo_creditos, cuenta_clabe_cifrada FROM usuarios WHERE id = $1 FOR UPDATE', [req.usuario.id]);
    if (!u.rows[0].cuenta_clabe_cifrada) {
      await c.query('ROLLBACK');
      return res.status(400).json({ error: 'Primero registra tu CLABE' });
    }
    if (u.rows[0].saldo_creditos < creditos) {
      await c.query('ROLLBACK');
      return res.status(402).json({ error: 'Saldo insuficiente para este retiro' });
    }
    const monto = Math.round(creditos * PORCENTAJE);
    await c.query('UPDATE usuarios SET saldo_creditos = saldo_creditos - $1 WHERE id = $2', [creditos, req.usuario.id]);
    const r = await c.query(
      `INSERT INTO retiros(usuario_id, creditos, monto_pesos, estado, fecha_liberacion)
       VALUES($1, $2, $3, 'retencion', now() + make_interval(days => $4::int))
       RETURNING id, creditos, monto_pesos, estado, fecha_liberacion`,
      [req.usuario.id, creditos, monto, DIAS_RETENCION]);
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
    `SELECT id, creditos, monto_pesos, estado, fecha_solicitud, fecha_liberacion
     FROM retiros WHERE usuario_id = $1 ORDER BY id DESC`, [req.usuario.id]);
  res.json(r.rows);
}));

// SOLO PARA DESARROLLO: libera los retiros vencidos sin esperar a la tarea programada
if (process.env.NODE_ENV !== 'production') {
  router.post('/dev/liberar-retiros', autenticar, permitir('admin'), ah(async (req, res) => {
    res.json({ retirosLiberados: await liberarRetiros() });
  }));
}

module.exports = router;