const router = require('express').Router();
const crypto = require('crypto');
const db = require('../db');
const { autenticar, permitir, ah } = require('../middleware/auth');
const clientes = permitir('cliente', 'donador');

// Procesa la confirmación de pago. Es idempotente: si llega repetida, no acredita dos veces.
async function procesarPago(referencia, estado) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const q = await c.query('SELECT * FROM compras WHERE referencia=$1 FOR UPDATE', [referencia]);
    const compra = q.rows[0];
    if (!compra) {
      await c.query('ROLLBACK');
      return { codigo: 404, cuerpo: { error: 'Compra no encontrada' } };
    }
    if (compra.estado !== 'pendiente') {
      await c.query('ROLLBACK');
      return { codigo: 200, cuerpo: { mensaje: 'Pago ya procesado' } };
    }
    if (estado === 'exitoso') {
      await c.query("UPDATE compras SET estado='pagada' WHERE id=$1", [compra.id]);
      await c.query('UPDATE usuarios SET saldo_creditos = saldo_creditos + $1 WHERE id=$2',
        [compra.creditos, compra.usuario_id]);
      await c.query("INSERT INTO transacciones(usuario_id,tipo,monto,referencia) VALUES($1,'compra',$2,$3)",
        [compra.usuario_id, compra.creditos, referencia]);
    } else {
      await c.query("UPDATE compras SET estado='rechazada' WHERE id=$1", [compra.id]);
    }
    await c.query('COMMIT');
    return { codigo: 200, cuerpo: { mensaje: estado === 'exitoso' ? 'Créditos acreditados' : 'Pago rechazado' } };
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

// El cliente elige un paquete; la compra queda pendiente hasta que la pasarela confirme
router.post('/creditos/compras', autenticar, clientes, ah(async (req, res) => {
  const paquete = Number(req.body.paquete);
  if (!Number.isInteger(paquete) || paquete <= 0 || paquete % 50 !== 0)
    return res.status(400).json({ error: 'Solo se venden paquetes en múltiplos de 50 créditos' });
  const referencia = 'SIM-' + crypto.randomUUID();
  const r = await db.query(
    'INSERT INTO compras(usuario_id,creditos,referencia) VALUES($1,$2,$3) RETURNING id',
    [req.usuario.id, paquete, referencia]);
  res.status(201).json({ compraId: r.rows[0].id, referencia, urlPago: 'simulada' });
}));

// Aquí llegará la pasarela real. Se protege con un secreto compartido.
router.post('/webhooks/pagos', ah(async (req, res) => {
  if (req.headers['x-webhook-secret'] !== process.env.WEBHOOK_SECRET)
    return res.status(401).json({ error: 'Firma inválida' });
  const { codigo, cuerpo } = await procesarPago(req.body.referencia, req.body.estado);
  res.status(codigo).json(cuerpo);
}));

// SOLO PARA DESARROLLO: simula que la pasarela confirmó el pago
if (process.env.NODE_ENV !== 'production') {
  router.post('/dev/simular-pago', autenticar, ah(async (req, res) => {
    const { codigo, cuerpo } = await procesarPago(req.body.referencia, 'exitoso');
    res.status(codigo).json(cuerpo);
  }));
}

// Saldo e historial del usuario
router.get('/saldo', autenticar, ah(async (req, res) => {
  const s = await db.query('SELECT saldo_creditos FROM usuarios WHERE id=$1', [req.usuario.id]);
  const m = await db.query(
    'SELECT tipo,monto,referencia,fecha FROM transacciones WHERE usuario_id=$1 ORDER BY fecha DESC LIMIT 20',
    [req.usuario.id]);
  res.json({ saldo: s.rows[0].saldo_creditos, movimientos: m.rows });
}));

module.exports = router;