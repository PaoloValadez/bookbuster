ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS rfc TEXT;

ALTER TABLE retiros ADD COLUMN IF NOT EXISTS retencion_isr NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE retiros ADD COLUMN IF NOT EXISTS retencion_iva NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE retiros ADD COLUMN IF NOT EXISTS monto_neto NUMERIC(10,2);
ALTER TABLE retiros ADD COLUMN IF NOT EXISTS rfc_donador TEXT;

-- Los retiros anteriores no tenían retenciones: su neto es igual al bruto
UPDATE retiros SET monto_neto = monto_pesos WHERE monto_neto IS NULL;