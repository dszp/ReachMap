import { Link } from '@tanstack/react-router';
import { Page } from './page.tsx';

const Back = () => <p className="mt-4"><Link to="/" search={{}} className="link">Go to vendors</Link></p>;

export const PageNotFound = () => <Page kind="Not found" title="Page not found"><p className="mt-2">Nothing is at this address.</p><Back /></Page>;
/** `noun` is the kind of record, such as "vendor". */
export const RecordNotFound = ({ noun }: { noun: string }) => <Page kind="Not found" title="Record not found"><NoSuchRecord noun={noun} /><Back /></Page>;
export const NoSuchRecord = ({ noun }: { noun: string }) => <p className="mt-2">{`There is no ${noun} with this ID.`}</p>;
