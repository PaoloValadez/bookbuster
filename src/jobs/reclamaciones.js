const cron = require('node-cron');
const db = require('../db');

// Si pasaron los 15 días hábiles del contra-aviso y el titular no informó ninguna acción,
// el libro se restituye al catálogo. Todo en una sola sentencia, así no se procesa dos veces.
async function procesarReclamaciones() {
  const r = await db.query(
    `WITH r AS (
       UPDATE reclamaciones
       SET estado = 'restituido', fecha_resolucion = now(),
           motivo_resolucion = 'Plazo de 15 días hábiles sin acción informada por el titular'
       WHERE estado = 'contra_aviso' AND accion_informada = false AND fecha_limite_accion <= now()
       RETURNING libro_id, folio
     )
     UPDATE libros l SET estado = 'activo'
     FROM r WHERE l.id = r.libro_id AND l.estado = 'suspendido'
     RETURNING l.id, l.donador_id, r.folio`);
  for (const x of r.rows) {
    if (x.donador_id)
      await db.query("INSERT INTO notificaciones(usuario_id, evento, canal) VALUES($1, 'libro_restituido', 'correo')", [x.donador_id]);
    console.log(`[RESTITUCIÓN] Folio ${x.folio}: el libro ${x.id} volvió al catálogo`);
  }
  return r.rowCount;
}

function programar() {
  cron.schedule('15 * * * *', () => procesarReclamaciones().catch(console.error));
  console.log('Tarea de restitución por contra-aviso programada (cada hora)');
}

module.exports = { procesarReclamaciones, programar };