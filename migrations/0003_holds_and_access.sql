-- Connected to, holds data and can access data are three facts. The first is any connection. These columns are for the other two.
-- "unknown" is a value of its own everywhere: what nobody confirmed must never look like "no".
--
-- The tables are changed in place, as in 0002. History keeps its entries, and no version changes here.

-- Which end of a connection has the access level. The other end is what it can read or change.
ALTER TABLE connection ADD COLUMN access_by TEXT NOT NULL DEFAULT 'unknown' CHECK (access_by IN ('from','to','both','unknown'));

-- Each is an answer for when the records don't give it: a connection, or a kind of data that is held. "no" is only ever
-- one that someone recorded, with what shows it. The app refuses "no" without evidence.
ALTER TABLE vendor ADD COLUMN is_connected TEXT NOT NULL DEFAULT 'unknown' CHECK (is_connected IN ('yes','no','unknown'));
ALTER TABLE vendor ADD COLUMN connected_evidence TEXT;
ALTER TABLE vendor ADD COLUMN holds_data TEXT NOT NULL DEFAULT 'unknown' CHECK (holds_data IN ('yes','no','unknown'));
ALTER TABLE vendor ADD COLUMN holds_evidence TEXT;
ALTER TABLE vendor ADD COLUMN can_access TEXT NOT NULL DEFAULT 'unknown' CHECK (can_access IN ('change','read','no','unknown'));
ALTER TABLE vendor ADD COLUMN access_evidence TEXT;
ALTER TABLE system ADD COLUMN is_connected TEXT NOT NULL DEFAULT 'unknown' CHECK (is_connected IN ('yes','no','unknown'));
ALTER TABLE system ADD COLUMN connected_evidence TEXT;
ALTER TABLE system ADD COLUMN holds_data TEXT NOT NULL DEFAULT 'unknown' CHECK (holds_data IN ('yes','no','unknown'));
ALTER TABLE system ADD COLUMN holds_evidence TEXT;
ALTER TABLE system ADD COLUMN can_access TEXT NOT NULL DEFAULT 'unknown' CHECK (can_access IN ('change','read','no','unknown'));
ALTER TABLE system ADD COLUMN access_evidence TEXT;
ALTER TABLE vendor_use ADD COLUMN has_contract TEXT NOT NULL DEFAULT 'unknown' CHECK (has_contract IN ('yes','no','unknown'));
ALTER TABLE vendor_use ADD COLUMN contract_evidence TEXT;

-- An older "no" can lack evidence. The app now refuses that, so the record could not be edited, and no backup of it restored.
UPDATE vendor SET internal_evidence = 'Recorded before "no" needed evidence.' WHERE internal = 'no' AND trim(coalesce(internal_evidence, '')) = '';
UPDATE vendor SET sold_evidence = 'Recorded before "no" needed evidence.' WHERE sold_to_clients = 'no' AND trim(coalesce(sold_evidence, '')) = '';
UPDATE vendor SET clients_use_evidence = 'Recorded before "no" needed evidence.' WHERE clients_use = 'no' AND trim(coalesce(clients_use_evidence, '')) = '';

-- What shows that a vendor has none of something. Without it, an empty field only means that nobody recorded one.
ALTER TABLE vendor ADD COLUMN no_status_page TEXT;
ALTER TABLE vendor ADD COLUMN no_security_page TEXT;
ALTER TABLE vendor ADD COLUMN no_security_contact TEXT;
ALTER TABLE vendor ADD COLUMN no_support_contact TEXT;

-- Whose data it is, and what shows that it is held.
ALTER TABLE data_item ADD COLUMN about TEXT NOT NULL DEFAULT 'unknown' CHECK (about IN ('us','clients','both','unknown'));
ALTER TABLE data_item ADD COLUMN evidence TEXT;

-- A vendor's own connection gives the access to that vendor, if it is at one end only. Otherwise nobody can tell from here.
UPDATE connection SET access_by = CASE
  WHEN at.is_from AND NOT at.is_to THEN 'from'
  WHEN at.is_to AND NOT at.is_from THEN 'to'
  ELSE 'unknown' END
FROM (
  SELECT c.id,
    c.vendor_id = coalesce(c.from_vendor_id, f.vendor_id, '') AS is_from,
    c.vendor_id = coalesce(c.to_vendor_id, t.vendor_id, '') AS is_to
  FROM connection AS c LEFT JOIN system AS f ON f.id = c.from_system_id LEFT JOIN system AS t ON t.id = c.to_system_id
) AS at
WHERE at.id = connection.id;
