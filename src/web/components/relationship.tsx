import { factsText } from '../../shared/fields.ts';
import { type Facts, type Ties, relationshipOf } from '../../shared/relationship.ts';

/** What a vendor is to us, and the three facts behind it. `name` says which vendor that is. The page of the vendor also has the evidence. */
export const Relationship = ({ vendor, ties, name }: { vendor: Facts; ties?: Ties; name?: string | undefined }) => (
  <p className="mt-2 mb-3 wrap-anywhere">{name && `${name}: `}<strong className="font-semibold">{relationshipOf(vendor, ties)}</strong>{`. ${factsText(vendor)}`}</p>
);
