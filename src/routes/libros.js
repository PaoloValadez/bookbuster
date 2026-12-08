const router = require('express').Router();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const db = require('../db');
const { autenticar, permitir, ah } = require('../middleware/auth');

// El archivo llega en memoria (máximo 20 MB) para validarlo antes de guardarlo
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// Catálogo: solo libros aprobados
router.get('/libros', autenticar, ah(async (req, res) => {
  const r = await db.query(
    `SELECT l.id, l.titulo, l.autor, l.categoria, u.nombre AS donador
     FROM libros l LEFT JOIN usuarios u ON u.id = l.donador_id
     WHERE l.estado = 'activo' ORDER BY l.titulo`);
  res.json(r.rows);
}));

// Donar un libro (solo donadores)
router.post('/libros', autenticar, permitir('donador'), upload.single('archivo'), ah(async (req, res) => {
  const { titulo, autor, categoria, aceptaDeclaracion } = req.body;
  if (!req.file || !titulo)
    return res.status(400).json({ error: 'Faltan el archivo o el título' });
  if (aceptaDeclaracion !== 'true')
    return res.status(400).json({ error: 'Debes aceptar la declaración de titularidad' });
  if (req.file.buffer.slice(0, 4).toString() !== '%PDF')
    return res.status(415).json({ error: 'Solo se admiten archivos PDF' });

  // La huella SHA-256 detecta libros duplicados
  const hash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  const dup = await db.query('SELECT 1 FROM libros WHERE hash_sha256 = $1', [hash]);
  if (dup.rowCount)
    return res.status(409).json({ error: 'Este libro ya existe en el catálogo' });

  fs.mkdirSync('storage', { recursive: true });
  const nombre = hash + '.pdf';
  fs.writeFileSync(path.join('storage', nombre), req.file.buffer);

  // Queda en moderación hasta que el administrador lo apruebe
  const r = await db.query(
    `INSERT INTO libros(titulo, autor, categoria, hash_sha256, archivo, donador_id, declaracion_fecha)
     VALUES($1, $2, $3, $4, $5, $6, now()) RETURNING id`,
    [titulo, autor, categoria, hash, nombre, req.usuario.id]);
  res.status(201).json({ libroId: r.rows[0].id, estado: 'moderacion' });
}));

// El administrador aprueba, rechaza o da de baja un libro
router.post('/admin/libros/:id/decision', autenticar, permitir('admin'), ah(async (req, res) => {
  if (!/^\d+$/.test(req.params.id))
    return res.status(400).json({ error: 'El id del libro debe ser un número' });
  const estado = { aprobar: 'activo', rechazar: 'baja', baja: 'baja' }[req.body.decision];
  if (!estado)
    return res.status(400).json({ error: 'Decisión inválida (aprobar, rechazar o baja)' });
  const r = await db.query('UPDATE libros SET estado = $1 WHERE id = $2 RETURNING id, estado',
    [estado, req.params.id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Libro no encontrado' });
  res.json(r.rows[0]);
}));
// El administrador ve los libros por estado (por defecto, los que esperan moderación)
router.get('/admin/libros', autenticar, permitir('admin'), ah(async (req, res) => {
  const estado = req.query.estado || 'moderacion';
  const r = await db.query(
    `SELECT l.id, l.titulo, l.autor, l.estado, u.nombre AS donador
     FROM libros l LEFT JOIN usuarios u ON u.id = l.donador_id
     WHERE l.estado = $1 ORDER BY l.id`, [estado]);
  res.json(r.rows);
}));

module.exports = router;