require('dotenv').config();
const express = require('express');
const db = require('./db');

const app = express();
app.use(express.json());
app.use(express.static('public'));

// Ruta de prueba: confirma que el servidor y la base de datos funcionan
app.get('/api/salud', async (req, res) => {
  try {
    const r = await db.query('SELECT count(*) FROM usuarios');
    res.json({ ok: true, usuarios: Number(r.rows[0].count) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api', require('./routes/creditos'));
app.use('/api', require('./routes/libros'));
app.use('/api', require('./routes/rentas'));
app.use('/api', require('./routes/notificaciones'));
app.use('/api', require('./routes/retiros'));
app.use('/api', require('./routes/reclamaciones'));

// Manejador general de errores
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

const puerto = process.env.PORT || 3000;
app.listen(puerto, () => console.log('BookBuster en http://localhost:' + puerto));
require('./jobs/avisos').programar();
require('./jobs/retiros').programar();
require('./jobs/reclamaciones').programar();