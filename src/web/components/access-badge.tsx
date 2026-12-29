import { CircleQuestionMark, CircleX, Database, Eye, Link2, LogIn, type LucideIcon, Pencil, ShieldAlert, Unlink2, UserPen, UserSearch } from 'lucide-react';
import { ACCESS_LABELS, type AccessLevel } from '../../shared/format.ts';
import type { SignKind } from '../../shared/legend.ts';
import type { Reach } from '../../shared/reach.ts';

// One shape for one meaning, wherever it is: a pencil changes, an eye or a magnifier reads, a person beside it is the
// signed-in user, and a question mark is what nobody has confirmed. A cross is a recorded no.

const ICONS: Record<AccessLevel, LucideIcon> = {
  admin: ShieldAlert, write: Pencil, unknown: CircleQuestionMark, 'user-write': UserPen, read: Eye, 'user-read': UserSearch, 'sign-in': LogIn,
};

/** The words carry the meaning. The color and the icon only make the levels quicker to find. */
export function AccessBadge({ level }: { level: AccessLevel }) {
  const Icon = ICONS[level];
  return (
    <span className="inline-flex items-center gap-1.5 font-medium" data-sign={`level/${level}`}>
      <span aria-hidden className="access-mark" data-level={level}><Icon className="size-4" strokeWidth={2.25} /></span>
      {ACCESS_LABELS[level]}
    </span>
  );
}

const FACT_ICONS: { [K in Extract<SignKind, keyof Reach>]: Record<Reach[K], LucideIcon> } = {
  connected: { yes: Link2, 'sign-in': LogIn, off: Unlink2, no: CircleX, unknown: CircleQuestionMark },
  holds: { yes: Database, no: CircleX, unknown: CircleQuestionMark },
  access: { change: Pencil, 'read-more': Eye, read: Eye, none: LogIn, off: Unlink2, no: CircleX, unknown: CircleQuestionMark },
};
/** One of the three facts about a vendor or a system. It has no color: that belongs to the access level of a connection. */
export function FactLine({ kind, fact, text }: { kind: keyof typeof FACT_ICONS; fact: string; text: string }) {
  const Icon = (FACT_ICONS[kind] as Record<string, LucideIcon>)[fact]!;
  return (
    <span data-sign={`${kind}/${fact}`} className={`flex items-center gap-1.5 ${fact === 'unknown' ? 'text-muted-foreground' : ''}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />
      <span className="min-w-0 truncate in-data-one-per-row:whitespace-normal in-data-one-per-row:overflow-visible">{text}</span>
    </span>
  );
}
