-- Special Parts Inventory System - PostgreSQL Schema (Phase 2)
-- Compatible with Railway PostgreSQL and Supabase PostgreSQL.
-- Mirrors all 12 Google Sheets tabs with relational integrity, idempotency,
-- and non-negative stock constraints.

CREATE TABLE IF NOT EXISTS products (
  internal_sku       TEXT PRIMARY KEY,
  description        TEXT NOT NULL,
  brand              TEXT NOT NULL DEFAULT '',
  model              TEXT NOT NULL DEFAULT '',
  base_unit          TEXT NOT NULL DEFAULT 'PCS',
  barcode            TEXT NOT NULL DEFAULT '',
  serial_lot_control BOOLEAN NOT NULL DEFAULT FALSE,
  min_stock          NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_barcode ON products (barcode) WHERE barcode <> '';

CREATE TABLE IF NOT EXISTS suppliers (
  supplier_id            TEXT PRIMARY KEY,
  supplier_name          TEXT NOT NULL,
  contact                TEXT NOT NULL DEFAULT '',
  document_profile_notes TEXT NOT NULL DEFAULT '',
  active                 BOOLEAN NOT NULL DEFAULT TRUE,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS supplier_sku_mappings (
  mapping_id            TEXT PRIMARY KEY,
  supplier_id           TEXT NOT NULL REFERENCES suppliers (supplier_id),
  supplier_item_code    TEXT NOT NULL,
  internal_sku          TEXT NOT NULL REFERENCES products (internal_sku),
  description_reference TEXT NOT NULL DEFAULT '',
  supplier_unit         TEXT NOT NULL DEFAULT 'PCS',
  conversion_factor     NUMERIC(14, 4) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
  effective_date        DATE NOT NULL DEFAULT CURRENT_DATE,
  approved_by           TEXT NOT NULL DEFAULT '',
  UNIQUE (supplier_id, supplier_item_code)
);

CREATE TABLE IF NOT EXISTS locations (
  location_id TEXT PRIMARY KEY,
  zone        TEXT NOT NULL DEFAULT '',
  rack        TEXT NOT NULL DEFAULT '',
  shelf       TEXT NOT NULL DEFAULT '',
  bin         TEXT NOT NULL DEFAULT '',
  barcode     TEXT NOT NULL DEFAULT '',
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_locations_barcode ON locations (barcode) WHERE barcode <> '';

CREATE TABLE IF NOT EXISTS documents (
  document_id           TEXT PRIMARY KEY,
  document_type         TEXT NOT NULL,
  supplier_id           TEXT REFERENCES suppliers (supplier_id),
  supplier_name         TEXT NOT NULL DEFAULT '',
  document_no           TEXT NOT NULL DEFAULT '',
  document_date         TEXT NOT NULL DEFAULT '',
  delivery_no           TEXT NOT NULL DEFAULT '',
  customer_ship_to      TEXT NOT NULL DEFAULT '',
  po_number             TEXT NOT NULL DEFAULT '',
  currency              TEXT NOT NULL DEFAULT 'THB',
  subtotal              NUMERIC(14, 2) NOT NULL DEFAULT 0,
  discount              NUMERIC(14, 2) NOT NULL DEFAULT 0,
  vat                   NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total                 NUMERIC(14, 2) NOT NULL DEFAULT 0,
  drive_file_id         TEXT NOT NULL DEFAULT '',
  drive_url             TEXT NOT NULL DEFAULT '',
  file_name             TEXT NOT NULL DEFAULT '',
  file_mime_type        TEXT NOT NULL DEFAULT '',
  file_hash             TEXT NOT NULL DEFAULT '',
  status                TEXT NOT NULL DEFAULT 'Pending Review',
  uploaded_by           TEXT NOT NULL DEFAULT '',
  uploaded_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  posted_at             TIMESTAMPTZ,
  ai_overall_confidence NUMERIC(5, 4) NOT NULL DEFAULT 0,
  ai_quality_warnings   JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_fields_total       INTEGER NOT NULL DEFAULT 0,
  ai_fields_unchanged   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_documents_lookup
  ON documents (supplier_id, document_no, document_type);
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_file_hash_active
  ON documents (file_hash)
  WHERE file_hash <> '' AND status <> 'Rejected';

CREATE TABLE IF NOT EXISTS document_lines (
  document_line_id   TEXT PRIMARY KEY,
  document_id        TEXT NOT NULL REFERENCES documents (document_id) ON DELETE CASCADE,
  line_no            INTEGER NOT NULL,
  supplier_item_code TEXT NOT NULL DEFAULT '',
  internal_sku       TEXT REFERENCES products (internal_sku),
  description        TEXT NOT NULL DEFAULT '',
  brand              TEXT NOT NULL DEFAULT '',
  model              TEXT NOT NULL DEFAULT '',
  document_qty       NUMERIC(14, 4) NOT NULL DEFAULT 0,
  unit               TEXT NOT NULL DEFAULT 'PCS',
  conversion_factor  NUMERIC(14, 4) NOT NULL DEFAULT 1,
  unit_price         NUMERIC(14, 4) NOT NULL DEFAULT 0,
  discount           NUMERIC(14, 2) NOT NULL DEFAULT 0,
  net_value          NUMERIC(14, 2) NOT NULL DEFAULT 0,
  serial_or_lot_no   TEXT NOT NULL DEFAULT '',
  ai_confidence      NUMERIC(5, 4) NOT NULL DEFAULT 0,
  review_flag        BOOLEAN NOT NULL DEFAULT FALSE,
  review_reason      TEXT NOT NULL DEFAULT '',
  raw_ai_json        JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_document_lines_doc ON document_lines (document_id, line_no);

CREATE TABLE IF NOT EXISTS receiving (
  receiving_id      TEXT PRIMARY KEY,
  document_id       TEXT NOT NULL REFERENCES documents (document_id),
  document_line_id  TEXT NOT NULL REFERENCES document_lines (document_line_id),
  internal_sku      TEXT NOT NULL REFERENCES products (internal_sku),
  document_qty_base NUMERIC(14, 4) NOT NULL DEFAULT 0,
  actual_qty_base   NUMERIC(14, 4) NOT NULL DEFAULT 0,
  accepted_qty_base NUMERIC(14, 4) NOT NULL DEFAULT 0,
  damaged_qty_base  NUMERIC(14, 4) NOT NULL DEFAULT 0,
  variance_qty_base NUMERIC(14, 4) NOT NULL DEFAULT 0,
  serial_or_lot_no  TEXT NOT NULL DEFAULT '',
  allocations_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes             TEXT NOT NULL DEFAULT '',
  confirmed_by      TEXT NOT NULL DEFAULT '',
  confirmed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  posted_status     TEXT NOT NULL DEFAULT 'Pending',
  idempotency_key   TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS inventory (
  inventory_key    TEXT PRIMARY KEY,
  internal_sku     TEXT NOT NULL REFERENCES products (internal_sku),
  location_id      TEXT NOT NULL REFERENCES locations (location_id),
  serial_or_lot_no TEXT NOT NULL DEFAULT '',
  on_hand_qty      NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (on_hand_qty >= 0),
  reserved_qty     NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_reserved_lte_on_hand CHECK (reserved_qty <= on_hand_qty)
);

CREATE INDEX IF NOT EXISTS idx_inventory_sku ON inventory (internal_sku);
CREATE INDEX IF NOT EXISTS idx_inventory_location ON inventory (location_id);

-- Immutable ledger: rows should never be deleted or overwritten.
CREATE TABLE IF NOT EXISTS transactions (
  transaction_id   TEXT PRIMARY KEY,
  idempotency_key  TEXT NOT NULL UNIQUE,
  type             TEXT NOT NULL CHECK (
    type IN ('IN', 'OUT', 'MOVE', 'ADJUST', 'RESERVE', 'RELEASE', 'RETURN_VENDOR', 'RETURN_CUSTOMER', 'REVERSAL')
  ),
  internal_sku     TEXT NOT NULL REFERENCES products (internal_sku),
  qty              NUMERIC(14, 4) NOT NULL CHECK (qty <> 0),
  unit             TEXT NOT NULL DEFAULT 'PCS',
  from_location_id TEXT NOT NULL DEFAULT '',
  to_location_id   TEXT NOT NULL DEFAULT '',
  serial_or_lot_no TEXT NOT NULL DEFAULT '',
  reference_id     TEXT NOT NULL DEFAULT '',
  reason           TEXT NOT NULL DEFAULT '',
  performed_by     TEXT NOT NULL DEFAULT '',
  confirmed_by     TEXT NOT NULL DEFAULT '',
  timestamp        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_sku_ts ON transactions (internal_sku, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_ref ON transactions (reference_id) WHERE reference_id <> '';

CREATE TABLE IF NOT EXISTS users_roles (
  user_id      TEXT PRIMARY KEY,
  email        TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  role         TEXT NOT NULL CHECK (role IN ('Administrator', 'Reviewer / Supervisor', 'Operator / Receiver')),
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  log_id      TEXT PRIMARY KEY,
  entity      TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  action      TEXT NOT NULL,
  before_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  after_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason      TEXT NOT NULL DEFAULT '',
  user_email  TEXT NOT NULL DEFAULT '',
  timestamp   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity, entity_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS system_config (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
