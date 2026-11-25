const router = require('express').Router();
const db = require('../db');
const { autenticar, permitir, ah } = require('../middleware/auth');
const { sumarDiasHabiles } = require('../utils/fechas');
const { procesarReclamaciones } = require('../jobs/reclamaciones');

const COSTO = 20;            // créditos por 7 días de renta
const DIAS = 7;
const DIAS_REVISION = 5;     // meta interna de revisión (días hábiles)
const DIAS_CONTRAAVISO = 15; // plazo del titular tras un contra-aviso (días hábiles)

// Límite simple: máximo 10 avisos por IP cada hora (la ruta es pública)
const intentos = new Map();
function limitar(req, res, next) {
  const ahora = Date.now();
  const lista = (intentos.get(req.ip) || []).filter(t => ahora - t < 3600000);
  if (lista.length >= 10) return res.status(429).json({ error: 'Demasiados avisos desde esta conexión. Intenta más tarde' });
  lista.push(ahora);
  intentos.set(req.ip, lista);
  next();
}

const notificar = (c, usuarioId, evento, rentaId = null, referencia = null) =>
  c.query(
    "INSERT INTO notificaciones(usuario_id, renta_id, evento, canal, fecha_referencia) VALUES($1, $2, $3, 'correo', $4)",
    [usuarioId, rentaId, evento, referencia]);

// RF-17: reembolsa en bookcredits las rentas vigentes de un libro suspendido
// y revierte la comisión del donador (hasta donde alcance su saldo)
async function reembolsarRentas(c, libro, folio) {
  const q = await c.query(
    `SELECT id, usuario_id, fecha_vencimiento, creditos_cobrados,
            CEIL(EXTRACT(EPOCH FROM (fecha_vencimiento - now())) / 86400)::int AS dias
     FROM rentas
     WHERE libro_id = $1 AND estado = 'activa' AND fecha_vencimiento > now()
     FOR UPDATE`, [libro.id]);
  let total = 0;
  for (const r of q.rows) {
    // 20 créditos por 7 días, proporcional a los días no disfrutados, redondeado hacia arriba
    const monto = Math.min(Math.ceil(COSTO * r.dias / DIAS), r.creditos_cobrados);
    await c.query("UPDATE rentas SET estado = 'reembolsada', creditos_reembolsados = $1 WHERE id = $2", [monto, r.id]);
    await c.query('UPDATE usuarios SET saldo_creditos = saldo_creditos + $1 WHERE id = $2', [monto, r.usuario_id]);
    await c.query(
      "INSERT INTO transacciones(usuario_id, tipo, monto, referencia) VALUES($1, 'reembolso', $2, $3)",
      [r.usuario_id, monto, `${folio}-renta-${r.id}`]);
    await notificar(c, r.usuario_id, 'renta_reembolsada', r.id, r.fecha_vencimiento);

    if (libro.donador_id && libro.donador_id !== r.usuario_id) {
      const comisiones = Math.round(r.creditos_cobrados / COSTO);   // 1 por renta y 1 por cada renovación
      const d = await c.query('SELECT saldo_creditos FROM usuarios WHERE id = $1 FOR UPDATE', [libro.donador_id]);
      const revertir = Math.min(comisiones, d.rows[0].saldo_creditos);
      if (revertir > 0) {
        await c.query('UPDATE usuarios SET saldo_creditos = saldo_creditos - $1 WHERE id = $2', [revertir, libro.donador_id]);
        await c.query(
          "INSERT INTO transacciones(usuario_id, tipo, monto, referencia) VALUES($1, 'comision', $2, $3)",
          [libro.donador_id, -revertir, `${folio}-reversion-${r.id}`]);
      }
    }
    total++;
  }
  return total;
}

// RF-10 y RF-12: aviso de un titular de derechos (no necesita cuenta)
router.post('/reclamaciones', limitar, ah(async (req, res) => {
  const libroId = Number(req.body.libroId);
  const nombre = String(req.body.titular_nombre || '').trim();
  const correo = String(req.body.titular_correo || '').trim();
  const obra = String(req.body.descripcion_obra || '').trim();
  const evidencia = String(req.body.evidencia || '').trim();

  const faltan = [];
  if (!Number.isInteger(libroId)) faltan.push('libroId');
  if (!nombre) faltan.push('titular_nombre');
  if (!/^\S+@\S+\.\S+$/.test(correo)) faltan.push('titular_correo');
  if (!obra) faltan.push('descripcion_obra');
  if (!evidencia) faltan.push('evidencia');
  if (faltan.length)
    return res.status(422).json({ error: 'Aviso incompleto. Falta o es inválido: ' + faltan.join(', ') });

  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const l = await c.query('SELECT id, donador_id, estado FROM libros WHERE id = $1 FOR UPDATE', [libroId]);
    const libro = l.rows[0];
    if (!libro) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'Libro no encontrado' }); }
    if (libro.estado !== 'activo') {
      await c.query('ROLLBACK');
      return res.status(409).json({ error: 'El libro no está publicado en el catálogo (puede estar ya suspendido)' });
    }

    // Suspensión expedita: el libro sale del catálogo de inmediato
    await c.query("UPDATE libros SET estado = 'suspendido' WHERE id = $1", [libroId]);

    const idq = await c.query("SELECT nextval(pg_get_serial_sequence('reclamaciones', 'id')) AS id");
    const id = idq.rows[0].id;
    const folio = `REC-${new Date().getFullYear()}-${String(id).padStart(4, '0')}`;
    const limite = sumarDiasHabiles(new Date(), DIAS_REVISION);
    await c.query(
      `INSERT INTO reclamaciones(id, folio, libro_id, titular_nombre, titular_correo, descripcion_obra, evidencia, fecha_limite_revision)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, folio, libroId, nombre, correo, obra, evidencia, limite]);

    const reembolsadas = await reembolsarRentas(c, libro, folio);
    if (libro.donador_id) await notificar(c, libro.donador_id, 'libro_suspendido');

    await c.query('COMMIT');
    res.status(201).json({ folio, estado: 'suspendido', fechaLimiteRevision: limite, rentasReembolsadas: reembolsadas });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

// Seguimiento público del trámite (solo estado y fechas, sin datos personales)
router.get('/reclamaciones/:folio', ah(async (req, res) => {
  const r = await db.query(
    `SELECT folio, estado, fecha_recepcion, fecha_limite_revision, fecha_limite_accion, accion_informada, fecha_resolucion
     FROM reclamaciones WHERE folio = $1`, [req.params.folio.toUpperCase()]);
  if (!r.rowCount) return res.status(404).json({ error: 'Folio no encontrado' });
  res.json(r.rows[0]);
}));

// RF-16: contra-aviso del donador
router.post('/reclamaciones/:folio/contra-aviso', autenticar, permitir('donador'), ah(async (req, res) => {
  const texto = String(req.body.texto || '').trim();
  const evidencia = String(req.body.evidencia || '').trim();
  if (!texto || !evidencia)
    return res.status(422).json({ error: 'El contra-aviso requiere una declaración y evidencia de titularidad, licencia o uso permitido' });

  const folio = req.params.folio.toUpperCase();
  const q = await db.query(
    `SELECT r.id, r.estado, r.titular_correo
     FROM reclamaciones r JOIN libros l ON l.id = r.libro_id
     WHERE r.folio = $1 AND l.donador_id = $2`, [folio, req.usuario.id]);
  const rec = q.rows[0];
  if (!rec) return res.status(404).json({ error: 'Reclamación no encontrada' });
  if (!['suspendido', 'en_revision'].includes(rec.estado))
    return res.status(409).json({ error: 'Esta reclamación ya no admite contra-aviso' });

  const limite = sumarDiasHabiles(new Date(), DIAS_CONTRAAVISO);
  await db.query(
    `UPDATE reclamaciones
     SET estado = 'contra_aviso', contra_aviso_texto = $1, contra_aviso_evidencia = $2,
         contra_aviso_fecha = now(), fecha_limite_accion = $3
     WHERE id = $4`, [texto, evidencia, limite, rec.id]);
  // Por ahora el correo al titular se simula en consola
  console.log(`[AVISO] Notificar al titular (${rec.titular_correo}) del contra-aviso del folio ${folio}`);
  res.status(201).json({ folio, estado: 'contra_aviso', fechaLimiteAccion: limite });
}));

// Administrador: lista de reclamaciones, con alerta si pasó la meta de 5 días hábiles
router.get('/admin/reclamaciones', autenticar, permitir('admin'), ah(async (req, res) => {
  const r = await db.query(
    `SELECT folio, libro_id, estado, fecha_recepcion, fecha_limite_revision, fecha_limite_accion, accion_informada,
            (estado IN ('suspendido','en_revision','contra_aviso') AND fecha_limite_revision < now()) AS vencida_revision
     FROM reclamaciones ORDER BY id DESC`);
  res.json(r.rows);
}));

// Administrador: el titular informó que inició una acción; el libro sigue suspendido
router.post('/admin/reclamaciones/:folio/accion-informada', autenticar, permitir('admin'), ah(async (req, res) => {
  const r = await db.query(
    `UPDATE reclamaciones SET accion_informada = true,
            estado = CASE WHEN estado = 'contra_aviso' THEN 'en_revision' ELSE estado END
     WHERE folio = $1 AND estado IN ('suspendido','en_revision','contra_aviso')
     RETURNING folio, estado, accion_informada`, [req.params.folio.toUpperCase()]);
  if (!r.rowCount) return res.status(404).json({ error: 'Reclamación no encontrada o ya resuelta' });
  res.json(r.rows[0]);
}));

// Administrador: resolución final (baja definitiva o restituir el libro)
router.post('/admin/reclamaciones/:folio/resolucion', autenticar, permitir('admin'), ah(async (req, res) => {
  const decision = req.body.decision;
  const motivo = String(req.body.motivo || '').trim();
  if (!['baja', 'restituir'].includes(decision))
    return res.status(400).json({ error: 'La decisión debe ser baja o restituir' });
  if (!motivo) return res.status(400).json({ error: 'El motivo es obligatorio' });

  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const q = await c.query(
      `SELECT r.id, r.libro_id, l.donador_id FROM reclamaciones r JOIN libros l ON l.id = r.libro_id
       WHERE r.folio = $1 AND r.estado IN ('suspendido','en_revision','contra_aviso') FOR UPDATE OF r`,
      [req.params.folio.toUpperCase()]);
    const rec = q.rows[0];
    if (!rec) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'Reclamación no encontrada o ya resuelta' }); }
    const estadoRec = decision === 'baja' ? 'baja' : 'restituido';
    const estadoLibro = decision === 'baja' ? 'baja' : 'activo';
    await c.query('UPDATE reclamaciones SET estado = $1, fecha_resolucion = now(), motivo_resolucion = $2 WHERE id = $3',
      [estadoRec, motivo, rec.id]);
    await c.query('UPDATE libros SET estado = $1 WHERE id = $2', [estadoLibro, rec.libro_id]);
    if (rec.donador_id) await notificar(c, rec.donador_id, decision === 'baja' ? 'libro_dado_de_baja' : 'libro_restituido');
    await c.query('COMMIT');
    res.json({ folio: req.params.folio.toUpperCase(), estado: estadoRec, libro: estadoLibro });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

// SOLO PARA DESARROLLO: ejecuta la restitución automática sin esperar a la tarea programada
if (process.env.NODE_ENV !== 'production') {
  router.post('/dev/procesar-reclamaciones', autenticar, permitir('admin'), ah(async (req, res) => {
    res.json({ restituidas: await procesarReclamaciones() });
  }));
}

module.exports = router;