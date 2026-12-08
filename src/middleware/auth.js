const jwt = require('jsonwebtoken');

// Verifica el token JWT que manda el usuario
function autenticar(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Falta el token' });
  try {
    req.usuario = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido o vencido' });
  }
}

// Restringe una ruta a ciertos roles
const permitir = (...roles) => (req, res, next) =>
  roles.includes(req.usuario.rol)
    ? next()
    : res.status(403).json({ error: 'No tienes permiso para esta función' });

// Envuelve rutas async para mandar los errores al manejador general
const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next);

module.exports = { autenticar, permitir, ah };