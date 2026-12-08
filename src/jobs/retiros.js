const cron = require('node-cron');
const db = require('../db');

// Pasa a "pagado" los retiros cuya retención de 15 días ya terminó.
// El UPDATE es atómico, así que un retiro no se procesa dos veces.
async function liberarRetiros() {
  const r = await db.query(
    `UPDATE retiros SET estado = 'pagado'
     WHERE estado = 'retencion' AND fecha_liberacion <= now()
     RETURNING id, usuario_id, COALESCE(monto_neto, monto_pesos) AS monto_pesos`);
  for (const x of r.rows) {
    await db.query(
      "INSERT INTO notificaciones(usuario_id, evento, canal) VALUES($1, 'retiro_procesado', 'correo')",
      [x.usuario_id]);
    // Por ahora el pago SPEI se simula en consola
    console.log(`[PAGO SIMULADO] Retiro ${x.id}: $${x.monto_pesos} por SPEI al usuario ${x.usuario_id}`);
  }
  return r.rowCount;
}

function programar() {
  cron.schedule('30 * * * *', () => liberarRetiros().catch(console.error));
  console.log('Tarea de liberación de retiros programada (cada hora)');
}

module.exports = { liberarRetiros, programar };