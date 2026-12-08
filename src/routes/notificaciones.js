const router = require('express').Router();
const db = require('../db');
const { autenticar, permitir, ah } = require('../middleware/auth');
const { revisarVencimientos } = require('../jobs/avisos');

// Historial de avisos del usuario
router.get('/notificaciones', autenticar, ah(async (req, res) => {
  const r = await db.query(
    `SELECT evento, canal, estado, renta_id, fecha_envio
     FROM notificaciones WHERE usuario_id = $1
     ORDER BY fecha_envio DESC LIMIT 20`, [req.usuario.id]);
  res.json(r.rows);
}));

// SOLO PARA DESARROLLO: dispara la revisión sin esperar a la tarea programada
if (process.env.NODE_ENV !== 'production') {
  router.post('/dev/revisar-vencimientos', autenticar, permitir('admin'), ah(async (req, res) => {
    res.json({ avisosGenerados: await revisarVencimientos() });
  }));
}

module.exports = router;