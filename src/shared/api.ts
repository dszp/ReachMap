import type { Change, Count, Observation } from './inventory.ts';
import type { LeftOut } from './left-out.ts';
import type { Answers } from './reach.ts';
import type { Ties } from './relationship.ts';
import type { PersonRole } from './roles.ts';
import type { FACTS } from './values.ts';
import type { Entity, FieldError, OrdinaryRow, Row } from './model.ts';

/** Who made a request. /api/me returns this and nothing more. */
export type Who =
  | { kind: 'person'; role: PersonRole; actor: string; method: 'main' | 'email' | 'backup' } // actor is the email in lower case
  | { kind: 'agent'; role: 'agent'; actor: 'agent'; method: 'token' };

/** The body of every API answer that isn't a success. */
export type ApiError = { error: string; requestId?: string };

// In every answer, null means not recorded, and '' is text that was recorded as empty.

/** The entities with a page of their own. Credentials come only from /api/sensitive. */
export type RecordEntity = Exclude<Entity, 'credential'>;
/** The entities that credentials belong to. */
export type CredentialParent = 'connection' | 'vendor_use';

/** A value of any field as history and observations keep it: as text, or as a list for a field that holds one. */
export type RecordedValue = string | string[] | null;
export type ObservationEntry = Omit<Observation, 'entity' | 'entityId' | 'value'> & { value: RecordedValue };
/** The newest count of one source, or of one person's or agent's way of counting. */
export type CountEntry = Omit<Count, 'dataItemId'>;

/** The newest value that a source reported for a field of a record. */
export type SourceReport = { entity: 'vendor' | 'vendor_use' | 'connection'; entityId: string; field: string; source: string; value: RecordedValue; observedAt: string };

/** GET /api/map: every record that is not archived. A record can refer to one that is. GET /api/archived has the others. */
export type MapAnswer = {
  systems: OrdinaryRow<'system'>[];
  vendors: OrdinaryRow<'vendor'>[];
  vendorUses: OrdinaryRow<'vendor_use'>[];
  connections: OrdinaryRow<'connection'>[];
  /** Counts are newest first. */
  dataItems: (OrdinaryRow<'data_item'> & { counts: CountEntry[] })[];
  /**
   * What sources report about these records, for the fields in LISTED. Also what agrees: a page
   * compares with the record that it shows, which can be newer than the one here.
   */
  reports: SourceReport[];
  /** The date of the latest import's inventory, or null if nothing was imported. */
  collected: string | null;
  /** What the latest import says about all of its data, such as that it is made up. Every page and export shows it. */
  notice: string | null;
};

/** GET /api/record/:entity/:id, archived records included. */
export type RecordAnswer<E extends RecordEntity> = {
  record: OrdinaryRow<E>;
  /** The latest value that each source reported for each ordinary field. */
  observations: ObservationEntry[];
} & (E extends 'data_item' ? { counts: CountEntry[] }
  : E extends CredentialParent ? { credentialCount: number } // archived ones don't count
    : unknown);

/** POST /api/lookup. */
export type LookupRequest = { q: string };
export type LookupAnswer = {
  /** Vendors, then systems that none of those vendors own. Each of the two has what belongs to the vendors that we use or sell first, by rankOf in relationship.ts, then by name. */
  hits: {
    title: string;
    end: { entity: 'vendor' | 'system'; id: string; archived: 0 | 1 };
    /** Current ones: highest access level first, then those of the vendors that we use or sell, then by name, then by ID. A higher level that a source reports counts as the level. */
    connections: OrdinaryRow<'connection'>[];
    /** How many more there are that are archived. */
    archivedConnections: number;
    /** The systems of a vendor that match too, archived ones included. Their connections are among the vendor's. */
    matchingSystems: { id: string; name: string; archived: 0 | 1 }[];
    /** The vendor itself, or the one that provides the system, archived or not. It says where to check and whom to call. */
    vendor: OrdinaryRow<'vendor'> | null;
    /** What we have with that vendor, its other systems included. Nothing without a vendor. */
    vendorTies: Ties;
  }[];
  /** Vendors and systems that match, are archived and have no current connections. They are not among the hits. */
  archived: { title: string; end: { entity: 'vendor' | 'system'; id: string; archived: 0 | 1 }; archivedConnections: number; vendor: OrdinaryRow<'vendor'> | null; vendorTies: Ties }[];
  /** What sources report about these connections and vendors that differs from what is recorded, for the fields in LISTED. */
  reports: SourceReport[];
};

/** GET /api/history/:entity/:id, newest first, for all six entities. A value that is not ordinary is replaced by HIDDEN. */
export type HistoryAnswer = {
  changes: (Omit<Change, 'entity' | 'entityId' | 'requestId' | 'fields'> & { fields: { field: string; old: RecordedValue; new: RecordedValue }[] })[];
};

/** POST /api/sensitive. Only a CredentialParent is found; any other entity gives 404. Each read is recorded in access_event. */
export type SensitiveRequest = { entity: string; id: string };
export type SensitiveAnswer = {
  /** Always null for a vendor use, which has no such field. */
  credentialLocation: string | null;
  /** Archived ones last. */
  credentials: (Row<'credential'> & { observations: ObservationEntry[] })[];
  /** The latest value that each source reported for each field that is not ordinary. */
  observations: ObservationEntry[];
};

// Who made a change, and when, are never part of a request. The server knows both.

/** Status 400. Several errors can have the same field, and '' stands for the request or record as a whole. */
export type Invalid = { ok: false; error: 'invalid'; errors: FieldError[] };

/** POST /api/changes. */
export interface ChangeRequest {
  entity: Entity;
  /** null creates a record. The answer has its new ID. */
  id: string | null;
  /** The version that the sender edited. null for a new record. */
  version: number | null;
  /** The fields to set. `{ archived: true }` or `{ archived: false }` goes on its own. */
  patch: Record<string, unknown>;
  /** The agent must give one. */
  reason?: string | null;
  /**
   * A UUID that the sender makes for this request. If the answer is lost, the same request can be sent
   * again: a change that is stored already gives its own answer, and nothing is written. That answer
   * goes by the ID alone. It says nothing about how the rest of the request compares with what is stored.
   */
  requestId?: string;
}
export type ChangeResult =
  /**
   * An edit that changes nothing gives the version it already had. If it sent a sensitive value that
   * is already stored, an access_event records it, as for /api/sensitive.
   */
  | { ok: true; id: string; version: number }
  | Invalid
  /**
   * Status 409: the record is not at the version that was sent. `version` is the current one.
   * `changed` has each field of the patch whose current value differs from what was sent, in the
   * order of the field rules. It has every sensitive field of the patch, equal or not, and `theirs`
   * is then HIDDEN: otherwise the answer would confirm a guess.
   */
  | { ok: false; error: 'conflict'; version: number; changed: { field: string; theirs: unknown }[] }
  | { ok: false; error: 'not-found' }; // status 404

/** POST /api/counts. */
export interface CountRequest {
  dataItemId: string;
  count: number;
  /** YYYY-MM-DD */
  countedOn: string;
  source: string;
  /** Only the agent may send this. true: a source reported the count. Otherwise the agent counted. */
  automatic?: boolean;
}
/** POST /api/observations, for the agent only. Stored together or not at all. */
export interface ObservationsRequest {
  source: string;
  /** An ISO date and time with a time zone, such as 2026-01-02T03:04:05Z. */
  observedAt: string;
  /** 1 to 500. A value has the same form as in a patch. */
  items: { entity: Entity; entityId: string; field: string; value: unknown }[];
}
/** The answer to both. Neither has a version, because neither changes a record. */
export type AppendResult = { ok: true } | Invalid;

/**
 * POST /api/backup. The answer is a Backup, and each request is recorded in access_event. Without
 * withCredentials, the backup says in `incomplete` that every sensitive value is left out: links and
 * references are null, and a value that a record must have is HIDDEN. So is a link or a reference
 * inside other text.
 */
export type BackupRequest = { withCredentials: boolean };

/** POST /api/export. The answer is a workbook. `timeZone` is a name such as America/New_York. */
export type ExportRequest = { findings?: boolean; timeZone?: string };
export type ExportedConnection = Pick<OrdinaryRow<'connection'>, 'orgId' | 'vendorId' | 'name' | 'fromVendorId' | 'fromSystemId' | 'toVendorId' | 'toSystemId' | 'flow' | 'dataTypes' | 'accessLevel' | 'accessBy' | 'status' | 'turnOff'> & { id: string };
/** What a source reports about a connection that differs from what is recorded. */
export type ExportedReport = Omit<SourceReport, 'entity'>;
/** POST /api/export/flowchart, with {}. Everything that is current, for charts on paper, as it was at one moment. */
export type FlowchartAnswer = {
  at: string;
  /** The person who asked. */
  by: string;
  collected: string | null;
  notice: string | null;
  /** Archived ones only where something current, or a report, refers to them. */
  vendors: (Pick<OrdinaryRow<'vendor'>, 'name' | 'archived' | Answers | (typeof FACTS)[number][0]> & { id: string })[];
  systems: (Pick<OrdinaryRow<'system'>, 'name' | 'vendorId' | Answers | 'archived'> & { id: string })[];
  connections: ExportedConnection[];
  reports: ExportedReport[];
  dataItems: (Pick<OrdinaryRow<'data_item'>, 'vendorId' | 'systemId'> & { counts: { count: number }[] })[];
  leftOut: LeftOut;
};
