CREATE TABLE usuarios (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  correo TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('cliente','donador','admin')),
  saldo_creditos INTEGER NOT NULL DEFAULT 0 CHECK (saldo_creditos >= 0),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE libros (
  id SERIAL PRIMARY KEY,
  titulo TEXT NOT NULL,
  autor TEXT,
  categoria TEXT,
  hash_sha256 TEXT UNIQUE NOT NULL,
  archivo TEXT NOT NULL,
  donador_id INTEGER REFERENCES usuarios(id),
  estado TEXT NOT NULL DEFAULT 'moderacion'
    CHECK (estado IN ('moderacion','activo','suspendido','baja')),
  declaracion_fecha TIMESTAMPTZ
);

CREATE TABLE rentas (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  libro_id INTEGER NOT NULL REFERENCES libros(id),
  fecha_inicio TIMESTAMPTZ NOT NULL DEFAULT now(),
  fecha_vencimiento TIMESTAMPTZ NOT NULL,
  creditos_cobrados INTEGER NOT NULL DEFAULT 20,
  estado TEXT NOT NULL DEFAULT 'activa'
);

CREATE TABLE compras (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  creditos INTEGER NOT NULL CHECK (creditos > 0 AND creditos % 50 = 0),
  referencia TEXT UNIQUE NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente','pagada','rechazada')),
  creada_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bitácora: solo se inserta. Monto positivo = entra, negativo = sale.
CREATE TABLE transacciones (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('compra','renta','comision','retiro','reembolso')),
  monto INTEGER NOT NULL,
  referencia TEXT,
  fecha TIMESTAMPTZ NOT NULL DEFAULT now()
);