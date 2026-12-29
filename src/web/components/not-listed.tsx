import { type Listed, notListed } from '../../shared/format.ts';

/** Under a list: the archived records that it leaves out, on paper too. */
export function NotListed({ archived, noun }: { archived: number | undefined; noun: Listed }) {
  const text = notListed(archived, noun);
  return text && <p className="mt-3">{text}</p>;
}
