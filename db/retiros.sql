ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cuenta_clabe_cifrada TEXT;

CREATE TABLE IF NOT EXISTS retiros (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  creditos INTEGER NOT NULL CHECK (creditos > 0 AND creditos % 500 = 0),
  monto_pesos INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'retencion'
    CHECK (estado IN ('retencion','pagado','rechazado')),
  fecha_solicitud TIMESTAMPTZ NOT NULL DEFAULT now(),
  fecha_liberacion TIMESTAMPTZ NOT NULL
);