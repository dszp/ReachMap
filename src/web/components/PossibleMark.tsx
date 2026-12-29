/** For what permissions allow and nobody has seen. A dashed line already means disabled, so this has stripes, and always the word. */
export const PossibleMark = ({ text = 'Possible, not proven' }: { text?: string }) => (
  <span data-sign="mark/possible" className="striped inline-block py-0.5 pr-2 pl-3 text-xs font-semibold">{text}</span>
);
