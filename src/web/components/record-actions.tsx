import type { Entity } from '../../shared/values.ts';
import type { StoredRecord, Values } from '../lib/draft.ts';
import { addTitle } from '../../shared/fields.ts';
import { ArchiveForm } from './ArchiveForm.tsx';
import { type FormOpener, Forms } from './forms.tsx';
import { RecordForm } from './RecordForm.tsx';

export const editKey = (entity: Entity, id: string) => `edit/${entity}/${id}`;
export const archiveKey = (entity: Entity, id: string) => `archive/${entity}/${id}`;

/** What can be done with a record. One that is archived can only be restored. */
export function RecordActions({ entity, record, name, more = [], onOpen, className }: {
  entity: Entity; record: StoredRecord & { archived: 0 | 1 }; name: string;
  /** What comes first. */
  more?: FormOpener[];
  /** Given where only the buttons belong here. Something else then shows the form for its key. */
  onOpen?: (action: 'edit' | 'archive') => void; className?: string;
}) {
  const id = record.id!;
  const isArchived = record.archived === 1;
  const edit: FormOpener = {
    key: editKey(entity, id), button: 'Edit', of: name,
    ...(onOpen ? { onOpen: () => onOpen('edit') } : { form: () => <RecordForm entity={entity} record={record} name={name} /> }),
  };
  const archive: FormOpener = {
    key: archiveKey(entity, id), button: isArchived ? 'Restore' : 'Archive', of: name,
    ...(onOpen ? { onOpen: () => onOpen('archive') } : { form: () => <ArchiveForm entity={entity} record={record} name={name} isArchived={isArchived} /> }),
  };
  return <Forms openers={isArchived ? [archive] : [...more, edit, archive]} {...(className && { className })} />;
}

/** The button and the form that add a record to this page, or open the page of the new record with `onSaved`. */
export const useAdd = (entity: Entity, parent: Values = {}, onSaved?: (id: string) => void): FormOpener => ({
  key: `add/${entity}/${Object.values(parent).join()}`, button: addTitle(entity),
  form: () => <RecordForm entity={entity} record={null} parent={parent} onSaved={onSaved} />,
});
