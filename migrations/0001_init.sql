-- NULL means not recorded. Organizations come from the import, not from here.
-- Every editable table ends with two shared columns: version, which goes up by one with each
-- change, and archived, which hides a record without deleting it.

CREATE TABLE org (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL
);

CREATE TABLE vendor (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  used_by TEXT NOT NULL DEFAULT 'us' CHECK (used_by IN ('us','clients','both')), -- never the name of a client
  -- Where to check in an incident, and whom to call.
  website TEXT,
  status_pages TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(status_pages)), -- [] means not recorded
  security_page TEXT,
  security_contact TEXT,
  support_contact TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))
);

-- One organization's use of a vendor.
CREATE TABLE vendor_use (
  id TEXT PRIMARY KEY NOT NULL, -- '<org>:<vendor>'
  org_id TEXT NOT NULL REFERENCES org(id),
  vendor_id TEXT NOT NULL REFERENCES vendor(id),
  status TEXT NOT NULL,
  owner TEXT,
  last_reviewed TEXT,
  notes TEXT,
  payment_evidence TEXT,
  contract_term TEXT,
  renewal_date TEXT,
  notice_period TEXT,
  cost TEXT,
  contract_link TEXT,
  diligence_link TEXT,
  diligence_review_date TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  UNIQUE (org_id, vendor_id)
);

CREATE TABLE system (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE,
  vendor_id TEXT REFERENCES vendor(id),
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))
);

CREATE TABLE connection (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES org(id),
  vendor_id TEXT NOT NULL REFERENCES vendor(id),
  name TEXT NOT NULL,
  from_vendor_id TEXT REFERENCES vendor(id),
  from_system_id TEXT REFERENCES system(id),
  to_vendor_id TEXT REFERENCES vendor(id),
  to_system_id TEXT REFERENCES system(id),
  flow TEXT NOT NULL CHECK (flow IN ('forward','reverse','both','unknown')), -- forward: data moves from "from" to "to"
  data_types TEXT NOT NULL CHECK (json_valid(data_types)),
  access_level TEXT NOT NULL CHECK (access_level IN ('admin','write','unknown','user-write','read','user-read','sign-in')),
  access_detail TEXT,
  sign_in TEXT,
  turn_off TEXT,
  owner TEXT,
  status TEXT NOT NULL CHECK (status IN ('enabled','disabled','unknown')),
  last_used TEXT, -- a date, or a few words such as "no record"
  last_used_evidence TEXT,
  last_reviewed TEXT,
  source TEXT,
  confidence TEXT,
  flags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(flags)),
  finding TEXT,
  priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),
  credential_location TEXT, -- sensitive
  version INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  CHECK ((from_vendor_id IS NULL) <> (from_system_id IS NULL)),
  CHECK ((to_vendor_id IS NULL) <> (to_system_id IS NULL))
);

-- A kind of data that a vendor or a system holds.
CREATE TABLE data_item (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES org(id),
  vendor_id TEXT REFERENCES vendor(id),
  system_id TEXT REFERENCES system(id),
  data_type TEXT NOT NULL,
  contents TEXT,
  sensitivity TEXT NOT NULL CHECK (sensitivity IN ('public','internal','confidential','restricted')),
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  CHECK ((vendor_id IS NULL) <> (system_id IS NULL))
);

-- Points to a 1Password item. Never holds a secret value.
CREATE TABLE credential (
  id TEXT PRIMARY KEY NOT NULL,
  vendor_use_id TEXT REFERENCES vendor_use(id),
  connection_id TEXT REFERENCES connection(id),
  -- title to last_rotated are all sensitive
  title TEXT NOT NULL,
  link TEXT,
  secret_ref TEXT,
  purpose TEXT NOT NULL,
  last_rotated TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  CHECK ((vendor_use_id IS NULL) <> (connection_id IS NULL))
);

CREATE TABLE data_count (
  id INTEGER PRIMARY KEY CHECK (id > 0),
  data_item_id TEXT NOT NULL REFERENCES data_item(id),
  count INTEGER NOT NULL CHECK (typeof(count) = 'integer' AND count >= 0),
  counted_on TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('person','agent','source')),
  actor TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

-- What a source reported about a field, kept apart from the field's recorded value.
CREATE TABLE observation (
  id INTEGER PRIMARY KEY CHECK (id > 0),
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  field TEXT NOT NULL,
  source TEXT NOT NULL,
  value TEXT,
  observed_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

-- History. The primary key is also the lock: two changes cannot both write the same version.
-- WITHOUT ROWID here and below, so that a row has no second, hidden key to be replaced through.
CREATE TABLE change_set (
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create','edit','archive','restore')),
  actor TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('person','agent','import')),
  reason TEXT,
  at TEXT NOT NULL,
  -- A UUID that the sender made, so that a request that is sent again changes nothing.
  request_id TEXT,
  PRIMARY KEY (entity, entity_id, version)
) WITHOUT ROWID;

CREATE TABLE change_field (
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  field TEXT NOT NULL,
  old TEXT,
  new TEXT,
  PRIMARY KEY (entity, entity_id, version, field),
  FOREIGN KEY (entity, entity_id, version) REFERENCES change_set(entity, entity_id, version)
) WITHOUT ROWID;

CREATE TABLE access_event (
  id INTEGER PRIMARY KEY CHECK (id > 0),
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  method TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('sensitive','export','backup-sign-in')),
  entity TEXT,
  entity_id TEXT
);

CREATE TABLE import_run (
  id INTEGER PRIMARY KEY,
  imported_at TEXT NOT NULL,
  collected TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  meta TEXT NOT NULL
);

-- These tables only grow. Without the insert triggers, INSERT OR REPLACE would delete the old row
-- without firing the delete trigger. HISTORY_EXISTS and REQUEST_EXISTS in src/shared/history.ts have
-- the same texts as the insert triggers.
CREATE TRIGGER change_set_no_replace BEFORE INSERT ON change_set
WHEN EXISTS (SELECT 1 FROM change_set WHERE entity = NEW.entity AND entity_id = NEW.entity_id AND version = NEW.version)
BEGIN SELECT RAISE(ABORT, 'append-only: already recorded'); END;
CREATE TRIGGER change_set_no_repeat BEFORE INSERT ON change_set
WHEN EXISTS (SELECT 1 FROM change_set WHERE request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'append-only: request already recorded'); END;
CREATE TRIGGER change_set_no_update BEFORE UPDATE ON change_set BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER change_set_no_delete BEFORE DELETE ON change_set BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER change_field_no_replace BEFORE INSERT ON change_field
WHEN EXISTS (SELECT 1 FROM change_field WHERE entity = NEW.entity AND entity_id = NEW.entity_id AND version = NEW.version AND field = NEW.field)
BEGIN SELECT RAISE(ABORT, 'append-only: already recorded'); END;
CREATE TRIGGER change_field_no_update BEFORE UPDATE ON change_field BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER change_field_no_delete BEFORE DELETE ON change_field BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER access_event_no_replace BEFORE INSERT ON access_event
WHEN EXISTS (SELECT 1 FROM access_event WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'append-only: already recorded'); END;
CREATE TRIGGER access_event_no_update BEFORE UPDATE ON access_event BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER access_event_no_delete BEFORE DELETE ON access_event BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER data_count_no_replace BEFORE INSERT ON data_count
WHEN EXISTS (SELECT 1 FROM data_count WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'append-only: already recorded'); END;
CREATE TRIGGER data_count_no_update BEFORE UPDATE ON data_count BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER data_count_no_delete BEFORE DELETE ON data_count BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER observation_no_replace BEFORE INSERT ON observation
WHEN EXISTS (SELECT 1 FROM observation WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'append-only: already recorded'); END;
CREATE TRIGGER observation_no_update BEFORE UPDATE ON observation BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER observation_no_delete BEFORE DELETE ON observation BEGIN SELECT RAISE(ABORT, 'append-only'); END;

CREATE UNIQUE INDEX change_set_request ON change_set(request_id) WHERE request_id IS NOT NULL;
-- vendor_use(org_id) is covered by its UNIQUE constraint.
CREATE INDEX vendor_use_vendor ON vendor_use(vendor_id);
CREATE INDEX system_vendor ON system(vendor_id);
CREATE INDEX connection_org ON connection(org_id);
CREATE INDEX connection_vendor ON connection(vendor_id);
CREATE INDEX connection_from_vendor ON connection(from_vendor_id);
CREATE INDEX connection_from_system ON connection(from_system_id);
CREATE INDEX connection_to_vendor ON connection(to_vendor_id);
CREATE INDEX connection_to_system ON connection(to_system_id);
CREATE INDEX data_item_org ON data_item(org_id);
CREATE INDEX data_item_vendor ON data_item(vendor_id);
CREATE INDEX data_item_system ON data_item(system_id);
CREATE INDEX credential_vendor_use ON credential(vendor_use_id);
CREATE INDEX credential_connection ON credential(connection_id);
CREATE INDEX data_count_latest ON data_count(data_item_id, kind, source, counted_on, id);
CREATE INDEX observation_latest ON observation(entity, entity_id, field, source, observed_at, id);

CREATE VIEW latest_count AS
  SELECT id, data_item_id, count, counted_on, source, kind, actor, recorded_at
  FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY data_item_id, kind, source ORDER BY counted_on DESC, id DESC) AS newest
    FROM data_count
  )
  WHERE newest = 1;

CREATE VIEW latest_observation AS
  SELECT id, entity, entity_id, field, source, value, observed_at, actor, recorded_at
  FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY entity, entity_id, field, source ORDER BY observed_at DESC, id DESC) AS newest
    FROM observation
  )
  WHERE newest = 1;
