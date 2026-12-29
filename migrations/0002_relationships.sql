-- Three facts in place of used_by: we use the vendor, we sell it to clients, clients use it.
-- "unknown" is a value of its own, and each fact has room for what shows it. Never the name of a client.
--
-- The table is changed in place, not built again, so that every row, reference and index stays as it is.
-- History is append-only: it keeps its entries about used_by, and no version changes here.
ALTER TABLE vendor ADD COLUMN internal TEXT NOT NULL DEFAULT 'unknown' CHECK (internal IN ('yes','no','unknown'));
ALTER TABLE vendor ADD COLUMN internal_evidence TEXT;
ALTER TABLE vendor ADD COLUMN sold_to_clients TEXT NOT NULL DEFAULT 'unknown' CHECK (sold_to_clients IN ('yes','no','unknown'));
ALTER TABLE vendor ADD COLUMN sold_evidence TEXT;
ALTER TABLE vendor ADD COLUMN clients_use TEXT NOT NULL DEFAULT 'unknown' CHECK (clients_use IN ('yes','no','unknown'));
ALTER TABLE vendor ADD COLUMN clients_use_evidence TEXT;

-- 'us' was the default, so it says nothing that someone checked. The other two were chosen.
UPDATE vendor SET
  internal = CASE used_by WHEN 'both' THEN 'yes' ELSE 'no' END,
  internal_evidence = 'Converted from the earlier "Used by" field.',
  clients_use = 'yes',
  clients_use_evidence = 'Converted from the earlier "Used by" field.'
WHERE used_by IN ('both','clients');

ALTER TABLE vendor DROP COLUMN used_by;
