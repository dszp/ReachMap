// Where text breaks into lines, for paper. Nothing can measure it there, so this counts.

/** What a character takes of a line. */
type WidthOf = (char: string) => number;

/** The lines of a text, each as where it starts and ends. A line breaks after a space, or inside a word that is longer than a line. */
export function linesOf(text: string, width: number, widthOf: WidthOf = () => 1): { start: number; end: number }[] {
  const lines: { start: number; end: number }[] = [];
  let [start, used, wordStart, usedBeforeWord, at] = [0, 0, 0, 0, 0];
  const next = (end: number, from: number, rest: number) => {
    lines.push({ start, end });
    [start, wordStart, usedBeforeWord, used] = [from, from, 0, rest];
  };
  for (const char of text) {
    const after = at + char.length;
    if (char === '\n') next(at, after, 0);
    else if (char === ' ') {
      used += widthOf(char);
      [wordStart, usedBeforeWord] = [after, used];
    } else {
      const w = widthOf(char);
      if (used + w > width && at > start) wordStart > start ? next(wordStart - 1, wordStart, used - usedBeforeWord) : next(at, at, 0);
      // The rest of the word can be too long for the new line as well.
      if (used + w > width && at > start) next(at, at, 0);
      used += w;
    }
    at = after;
  }
  lines.push({ start, end: text.length });
  return lines;
}

/** For a font whose characters all count as one. Chinese, Japanese and Korean ones, and pictures, take two. */
export const inCharacters: WidthOf = (char) => {
  const code = char.codePointAt(0)!;
  return code < 0x1100 || (code >= 0x1e00 && code < 0x2600) ? 1 : 2;
};

/** Of Arial and Helvetica, in thousandths of the size, from the space to "~". */
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
/** What a character takes at a font size. A little more than in Arial, because another font can stand in for it. */
export const inPixels = (size: number, isBold = false): WidthOf => (char) => {
  const code = char.codePointAt(0)!;
  const width = WIDTHS[code - 32] ?? (code > 0xffff ? 1300 : code >= 0x1100 ? 1000 : 780);
  return ((isBold ? Math.max(290, width * 1.08) : width) * size * 1.03) / 1000;
};
export const widthOfText = (text: string, widthOf: WidthOf): number => [...text].reduce((sum, char) => sum + widthOf(char), 0);

/** The text in at most `most` lines. What doesn't fit ends in "…". */
export function fitted(text: string, width: number, widthOf: WidthOf, most: number): string[] {
  const lines = linesOf(text, width, widthOf);
  const shown = lines.slice(0, most).map(({ start, end }) => text.slice(start, end));
  if (lines.length <= most) return shown;
  const rest = text.slice(lines[most - 1]!.start).replaceAll('\n', ' ');
  let [last, used] = ['', widthOf('…')];
  for (const char of rest) {
    used += widthOf(char);
    if (used > width) break;
    last += char;
  }
  return [...shown.slice(0, -1), `${last.trimEnd()}…`];
}
