const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { ah } = require('../middleware/auth');

router.post('/registro', ah(async (req, res) => {
  const { nombre, correo, contraseña, rol } = req.body;
  if (!nombre || !correo || !contraseña || contraseña.length < 8)
    return res.status(400).json({ error: 'Nombre, correo y contraseña de 8 caracteres o más son obligatorios' });
  if (!['cliente', 'donador'].includes(rol))
    return res.status(400).json({ error: 'El rol debe ser cliente o donador' });
  const hash = await bcrypt.hash(contraseña, 12);
  try {
    const r = await db.query(
      'INSERT INTO usuarios(nombre,correo,password_hash,rol) VALUES($1,$2,$3,$4) RETURNING id,rol',
      [nombre, correo.toLowerCase(), hash, rol]);
    res.status(201).json({ usuarioId: r.rows[0].id, rol: r.rows[0].rol });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ese correo ya está registrado' });
    throw e;
  }
}));

router.post('/login', ah(async (req, res) => {
  const { correo, contraseña } = req.body;
  const r = await db.query('SELECT * FROM usuarios WHERE correo=$1', [(correo || '').toLowerCase()]);
  const u = r.rows[0];
  if (!u || !(await bcrypt.compare(contraseña || '', u.password_hash)))
    return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
  const token = jwt.sign(
    { id: u.id, rol: u.rol, nombre: u.nombre, correo: u.correo },
    process.env.JWT_SECRET, { expiresIn: '2h' });
  res.json({ token, rol: u.rol });
}));

module.exports = router;