const router = require('express').Router();
const path = require('path');
const db = require('../db');
const { autenticar, permitir, ah } = require('../middleware/auth');
const clientes = permitir('cliente', 'donador');

const COSTO = 20;  // créditos por renta
const DIAS = 7;    // duración de la renta

// Rentar un libro
router.post('/rentas', autenticar, clientes, ah(async (req, res) => {
  const libroId = Number(req.body.libroId);
  if (!Number.isInteger(libroId))
    return res.status(400).json({ error: 'Falta el libroId' });

  const c = await db.connect();
  try {
    await c.query('BEGIN');

    // Bloquea la fila del usuario para que dos rentas simultáneas no gasten el mismo saldo
    const u = await c.query('SELECT saldo_creditos FROM usuarios WHERE id = $1 FOR UPDATE', [req.usuario.id]);
    const l = await c.query('SELECT id, donador_id, estado FROM libros WHERE id = $1', [libroId]);
    const libro = l.rows[0];

    if (!libro || libro.estado !== 'activo') {
      await c.query('ROLLBACK');
      return res.status(404).json({ error: 'Libro no disponible' });
    }

    const ya = await c.query(
      `SELECT 1 FROM rentas
       WHERE usuario_id = $1 AND libro_id = $2 AND estado = 'activa' AND fecha_vencimiento > now()`,
      [req.usuario.id, libroId]);
    if (ya.rowCount) {
      await c.query('ROLLBACK');
      return res.status(409).json({ error: 'Ya tienes una renta vigente de este libro' });
    }

    if (u.rows[0].saldo_creditos < COSTO) {
      await c.query('ROLLBACK');
      return res.status(402).json({ error: 'Saldo insuficiente. Compra créditos para rentar' });
    }

    // Descuenta los 20 créditos y crea la renta
    await c.query('UPDATE usuarios SET saldo_creditos = saldo_creditos - $1 WHERE id = $2', [COSTO, req.usuario.id]);
    const r = await c.query(
      `INSERT INTO rentas(usuario_id, libro_id, fecha_vencimiento, creditos_cobrados)
       VALUES($1, $2, now() + make_interval(days => $3::int), $4)
       RETURNING id, fecha_vencimiento`,
      [req.usuario.id, libroId, DIAS, COSTO]);
    const rentaId = r.rows[0].id;
    await c.query(
      "INSERT INTO transacciones(usuario_id, tipo, monto, referencia) VALUES($1, 'renta', $2, $3)",
      [req.usuario.id, -COSTO, 'renta-' + rentaId]);

    // Comisión del 5% = 1 crédito para el donador (no aplica si renta su propio libro)
    if (libro.donador_id && libro.donador_id !== req.usuario.id) {
      await c.query('UPDATE usuarios SET saldo_creditos = saldo_creditos + 1 WHERE id = $1', [libro.donador_id]);
      await c.query(
        "INSERT INTO transacciones(usuario_id, tipo, monto, referencia) VALUES($1, 'comision', 1, $2)",
        [libro.donador_id, 'renta-' + rentaId]);
    }

    await c.query('COMMIT');
    res.status(201).json({ rentaId, fechaVencimiento: r.rows[0].fecha_vencimiento });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}));

// Mis rentas
router.get('/rentas', autenticar, ah(async (req, res) => {
  const r = await db.query(
    `SELECT r.id, l.titulo, r.fecha_vencimiento,
            (r.fecha_vencimiento > now() AND l.estado = 'activo') AS vigente
     FROM rentas r JOIN libros l ON l.id = r.libro_id
     WHERE r.usuario_id = $1 ORDER BY r.fecha_inicio DESC`,
    [req.usuario.id]);
  res.json(r.rows);
}));

// Leer el libro: solo con renta vigente y sin entregar el archivo original como descarga
router.get('/rentas/:id/lectura', autenticar, ah(async (req, res) => {
  const r = await db.query(
    `SELECT r.fecha_vencimiento, l.archivo, l.estado
     FROM rentas r JOIN libros l ON l.id = r.libro_id
     WHERE r.id = $1 AND r.usuario_id = $2`,
    [req.params.id, req.usuario.id]);
  const x = r.rows[0];
  if (!x) return res.status(404).json({ error: 'Renta no encontrada' });
  if (new Date(x.fecha_vencimiento) <= new Date())
    return res.status(403).json({ error: 'La renta venció. Renueva para seguir leyendo' });
  if (x.estado !== 'activo')
    return res.status(403).json({ error: 'El libro no está disponible' });

  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'inline',
    'Cache-Control': 'no-store'
  });
  res.sendFile(path.resolve('storage', x.archivo));
}));

module.exports = router;