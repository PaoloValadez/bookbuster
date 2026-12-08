// Suma días hábiles (lunes a viernes). No considera días festivos oficiales.
function sumarDiasHabiles(desde, n) {
  const d = new Date(desde);
  let agregados = 0;
  while (agregados < n) {
    d.setDate(d.getDate() + 1);
    const dia = d.getDay();            // 0 = domingo, 6 = sábado
    if (dia !== 0 && dia !== 6) agregados++;
  }
  return d;
}
module.exports = { sumarDiasHabiles };