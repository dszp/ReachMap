-- What stops if a vendor is down, and what someone decided about its place in Top vendors.
--
-- Only new columns, so every record stays as it is. "unknown" is a value of its own here too: "nothing" is only ever an answer
-- that someone recorded, with what shows it. The app refuses it without evidence.
ALTER TABLE vendor ADD COLUMN if_down TEXT NOT NULL DEFAULT 'unknown' CHECK (if_down IN ('stops','slows','nothing','unknown'));
ALTER TABLE vendor ADD COLUMN what_stops TEXT;
ALTER TABLE vendor ADD COLUMN if_down_evidence TEXT;

-- "points" leaves the place to the points. The other two need a reason, which the app checks. The history has who and when.
ALTER TABLE vendor ADD COLUMN top_call TEXT NOT NULL DEFAULT 'points' CHECK (top_call IN ('points','top','out'));
ALTER TABLE vendor ADD COLUMN top_reason TEXT;
