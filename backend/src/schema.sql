-- Purchase Order Approval Tool Schema

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  roles TEXT[] NOT NULL CHECK (
    cardinality(roles) >= 1 AND roles <@ ARRAY['CREATOR', 'APPROVER']::TEXT[]
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id SERIAL PRIMARY KEY,
  po_number TEXT UNIQUE,
  po_date DATE,
  vendor_name TEXT,
  document_total NUMERIC(14, 2),
  calculated_total NUMERIC(14, 2),
  totals_match BOOLEAN NOT NULL DEFAULT FALSE,
  extraction_method TEXT NOT NULL DEFAULT 'manual' CHECK (
    extraction_method IN ('text_layer', 'manual', 'manual_unreadable')
  ),
  pdf_storage_key TEXT,
  pdf_original_name TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED')
  ),
  rejection_reason TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decided_by INTEGER REFERENCES users(id) ON DELETE RESTRICT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS po_line_items (
  id SERIAL PRIMARY KEY,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  sku TEXT,
  description TEXT,
  quantity NUMERIC(14, 3),
  unit_price NUMERIC(14, 2),
  line_total NUMERIC(14, 2),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS po_actions (
  id SERIAL PRIMARY KEY,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (
    action IN ('SUBMIT', 'APPROVE', 'REJECT', 'RESUBMIT')
  ),
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_created_by ON purchase_orders(created_by);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_po_line_items_po_id ON po_line_items(po_id);
CREATE INDEX IF NOT EXISTS idx_po_actions_po_id ON po_actions(po_id, created_at);
