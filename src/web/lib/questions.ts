import { type Question, questionsOf } from '../../shared/questions.ts';
import { type Records, current } from './records.ts';

/** Each record once. */
export const flat = <T,>(groups: Map<string, T[]>) => [...new Set([...groups.values()].flat())];
export const questionsIn = (records: Records) => questionsOf({
  vendors: current([...records.vendors.values()]), systems: current([...records.systems.values()]), connections: current([...records.connections.values()]), vendorUses: current(flat(records.usesOfVendor)),
  dataItems: current([...flat(records.dataOfVendor), ...flat(records.dataOfSystem)]), reports: [...records.reportsOf.values()].flat(), reachOf: records.reachOf,
});

/** What someone chose on To fill in, and what they can take back there. Another page can choose a vendor before it links there. */
export const FILL_IN = 'To fill in';
/** How to take an answer back: the values that it replaced. */
export type Undo = { entity: Question['entity']; recordId: string; before: Record<string, unknown>; about: string };
/** `later` has the questions that were put off here, in that order. Only those that store nothing need it, but it also puts the others in order. */
export type FillInView = { vendor: string; kind: string; later: string[]; undo: Undo[] };
export const FILL_IN_START: FillInView = { vendor: '', kind: '', later: [], undo: [] };
