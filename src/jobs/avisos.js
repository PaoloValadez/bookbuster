const cron = require('node-cron');
const db = require('../db');

// Genera un aviso por cada renta que vence en las próximas 24 horas y aún no fue avisada
async function revisarVencimientos() {
  const r = await db.query(
    `INSERT INTO notificaciones(usuario_id, renta_id, evento, canal, fecha_referencia)
     SELECT r.usuario_id, r.id, 'renta_por_vencer', 'correo', r.fecha_vencimiento
     FROM rentas r JOIN libros l ON l.id = r.libro_id
     WHERE r.estado = 'activa' AND l.estado = 'activo'
       AND r.fecha_vencimiento > now()
       AND r.fecha_vencimiento <= now() + interval '24 hours'
     ON CONFLICT (renta_id, evento, fecha_referencia) DO NOTHING
     RETURNING usuario_id, renta_id`);

  // Por ahora el correo se simula en consola. Después se conecta nodemailer.
  for (const n of r.rows)
    console.log(`[AVISO] Usuario ${n.usuario_id}: su renta ${n.renta_id} vence en menos de 24 horas`);
  return r.rowCount;
}

// Se ejecuta al inicio de cada hora
function programar() {
  cron.schedule('0 * * * *', () => revisarVencimientos().catch(console.error));
  console.log('Tarea de avisos de vencimiento programada (cada hora)');
}

module.exports = { revisarVencimientos, programar };