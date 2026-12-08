require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('../src/db');

(async () => {
  const [, , correo, password] = process.argv;
  if (!correo || !password) {
    console.log('Uso: node scripts/crear-admin.js correo contraseña');
    process.exit(1);
  }
  const hash = await bcrypt.hash(password, 12);
  await db.query(
    "INSERT INTO usuarios(nombre,correo,password_hash,rol) VALUES('Administrador',$1,$2,'admin')",
    [correo.toLowerCase(), hash]);
  console.log('Administrador creado');
  await db.end();
})();