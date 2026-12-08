ALTER TABLE rentas ADD COLUMN IF NOT EXISTS creditos_reembolsados INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS reclamaciones (
  id SERIAL PRIMARY KEY,
  folio TEXT UNIQUE NOT NULL,
  libro_id INTEGER NOT NULL REFERENCES libros(id),
  titular_nombre TEXT NOT NULL,
  titular_correo TEXT NOT NULL,
  descripcion_obra TEXT NOT NULL,
  evidencia TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'suspendido'
    CHECK (estado IN ('suspendido','en_revision','contra_aviso','restituido','baja')),
  fecha_recepcion TIMESTAMPTZ NOT NULL DEFAULT now(),
  fecha_limite_revision TIMESTAMPTZ NOT NULL,
  contra_aviso_texto TEXT,
  contra_aviso_evidencia TEXT,
  contra_aviso_fecha TIMESTAMPTZ,
  fecha_limite_accion TIMESTAMPTZ,
  accion_informada BOOLEAN NOT NULL DEFAULT false,
  fecha_resolucion TIMESTAMPTZ,
  motivo_resolucion TEXT
);