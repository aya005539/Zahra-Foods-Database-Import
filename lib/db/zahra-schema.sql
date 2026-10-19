CREATE TABLE production_lines (
  line_id integer PRIMARY KEY,
  line_name text,
  supervisor_name text
);
CREATE TABLE raw_ingredient_lots (
  lot_id text PRIMARY KEY,
  ingredient_name text,
  supplier text,
  received_date date,
  expiry_date date
);
CREATE TABLE batch_records (
  batch_id text PRIMARY KEY,
  line_id integer REFERENCES production_lines(line_id),
  product_name text,
  ingredient_lot_id text REFERENCES raw_ingredient_lots(lot_id),
  shift text,
  produced_qty_kg numeric,
  produced_at timestamp without time zone,
  entered_at timestamp without time zone,
  expiry_date date,
  notes text
);
CREATE TABLE whatsapp_orders (
  order_id integer PRIMARY KEY,
  customer_name text,
  channel text,
  message_text text,
  requested_product text,
  requested_qty_kg numeric,
  order_received_at timestamp without time zone,
  logged_at timestamp without time zone,
  taken_by text,
  status text
);
CREATE TABLE production_schedule (
  schedule_id integer PRIMARY KEY,
  line_id integer REFERENCES production_lines(line_id),
  schedule_date date,
  committed_kg numeric,
  capacity_kg numeric
);
CREATE TABLE finished_lots (
  finished_lot_id text PRIMARY KEY,
  product_name text,
  ship_date date,
  customer_name text
);
CREATE TABLE finished_lot_batches (
  finished_lot_id text REFERENCES finished_lots(finished_lot_id),
  batch_id text REFERENCES batch_records(batch_id),
  PRIMARY KEY (finished_lot_id, batch_id)
);
