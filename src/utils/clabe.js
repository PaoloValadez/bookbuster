const crypto = require('crypto');

// Una CLABE tiene 18 dígitos; el último es un dígito verificador (pesos 3, 7, 1)
function validarClabe(clabe) {
  if (!/^\d{18}$/.test(clabe || '')) return false;
  const pesos = [3, 7, 1];
  let suma = 0;
  for (let i = 0; i < 17; i++) suma += (Number(clabe[i]) * pesos[i % 3]) % 10;
  return (10 - (suma % 10)) % 10 === Number(clabe[17]);
}

// Cifrado AES-256-GCM: la CLABE no se guarda en texto plano (RNF-09)
function llave() {
  const k = process.env.CLABE_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(k)) throw new Error('Falta CLABE_KEY en el .env (64 caracteres hexadecimales)');
  return Buffer.from(k, 'hex');
}

function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', llave(), iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), datos].map(b => b.toString('base64')).join(':');
}

function descifrar(valor) {
  const [iv, tag, datos] = valor.split(':').map(p => Buffer.from(p, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', llave(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(datos), d.final()]).toString('utf8');
}

module.exports = { validarClabe, cifrar, descifrar };