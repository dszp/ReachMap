import { isSafeLink } from '../../shared/links.ts';
import { ACCESS_LEVELS, CONTACTS, WEB_LINKS } from '../../shared/values.ts';
import { type AccessLevel, EMPTY_LIST, EMPTY_TEXT, type FieldValue, NOT_RECORDED, describe } from '../../shared/format.ts';
import { AccessBadge } from './access-badge.tsx';

export const NotRecorded = () => <span className="text-muted-foreground italic">{NOT_RECORDED}</span>;

const isAccessLevel = (value: unknown): value is AccessLevel => (ACCESS_LEVELS as readonly unknown[]).includes(value);

/** The value of a field, in the way that suits the field. */
export function Value({ field, value }: { field: string; value: FieldValue }) {
  if (value === null) return <NotRecorded />;
  if (typeof value === 'object') {
    // An empty list of addresses is how "not recorded" is stored.
    if (describe(field, value) === NOT_RECORDED) return <NotRecorded />;
    if (!value.length) return <span className="text-muted-foreground">{EMPTY_LIST}</span>;
    if (WEB_LINKS.includes(field)) return <ul className="grid gap-1">{value.map((entry, i) => <li key={i}><StoredLink href={entry} /></li>)}</ul>;
    return <ul className="flex flex-wrap gap-1.5">{value.map((entry, i) => <li key={i} className="rounded-md border border-border px-2 py-0.5">{entry}</li>)}</ul>;
  }
  if (field === 'accessLevel' && isAccessLevel(value)) return <AccessBadge level={value} />;
  const text = describe(field, value);
  if (text === EMPTY_TEXT) return <span className="text-muted-foreground italic">{text}</span>;
  // The address of a form. Nothing else becomes a link, not even a part of the text.
  if (WEB_LINKS.includes(field) || (CONTACTS.includes(field) && isSafeLink(text))) return <StoredLink href={String(value)} />;
  return <span className="whitespace-pre-wrap">{text}</span>;
}

/** Opens only what the field rules would accept today. An older or edited record can hold something else. */
function StoredLink({ href }: { href: string }) {
  if (!isSafeLink(href)) return <span>This address is not safe to open.</span>;
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="link break-all">{href}</a>;
}
