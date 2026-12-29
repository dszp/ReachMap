// Reads a workbook back without the library that wrote it. Enough for the files that this app makes.

/** The files in a ZIP archive, as text. */
export async function unzip(bytes: ArrayBuffer): Promise<Map<string, string>> {
  const view = new DataView(bytes);
  let end = bytes.byteLength - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  const files = new Map<string, string>();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const [method, size, name, extra, comment, start] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
    const data = new Blob([bytes.slice(from, from + size)]).stream();
    files.set(new TextDecoder().decode(bytes.slice(at + 46, at + 46 + name)), await new Response(method === 8 ? data.pipeThrough(new DecompressionStream('deflate-raw')) : data).text());
    at += 46 + name + extra + comment;
  }
  return files;
}

const plain = (xml: string) => xml.replace(/&(lt|gt|quot|apos|amp|#\d+);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[name] ?? String.fromCodePoint(Number(name.slice(1))));

/** `kind` is 's' for text and 'n' for a number or a date. `format` is the number format. */
export type ReadCell = { value: string | number; kind: string; isFormula: boolean; format: string };
export type ReadSheet = { name: string; xml: string; header: string; footer: string; rows: (ReadCell | undefined)[][]; /** Each row by the text of its header. */ records: Record<string, ReadCell | undefined>[] };

export async function readWorkbook(bytes: ArrayBuffer): Promise<{ files: Map<string, string>; sheets: ReadSheet[]; sheet: (name: string) => ReadSheet }> {
  const files = await unzip(bytes);
  const shared = [...files.get('xl/sharedStrings.xml')!.matchAll(/<si>(.*?)<\/si>/gs)].map(([, text]) => plain(text!.replace(/<[^>]*>/g, '')));
  const styles = files.get('xl/styles.xml')!;
  const formats = new Map([...styles.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map(([, id, code]) => [id, plain(code!)]));
  const cellStyles = [...(/<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(styles)?.[1] ?? '').matchAll(/<xf\b[^>]*>/g)].map(([xf]) => {
    const id = /numFmtId="(\d+)"/.exec(xf)?.[1] ?? '0';
    // 49 is the one for text that every spreadsheet program has.
    return formats.get(id) ?? (id === '49' ? '@' : id);
  });
  const sheets = [...files.get('xl/workbook.xml')!.matchAll(/<sheet [^>]*>/g)].map(([tag], i): ReadSheet => {
    const xml = files.get(`xl/worksheets/sheet${i + 1}.xml`)!;
    const rows = [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map(([, row]) => {
      const cells: (ReadCell | undefined)[] = [];
      for (const [, attributes, inner = ''] of row!.matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
        const column = [.../r="([A-Z]+)/.exec(attributes!)![1]!].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
        const value = /<v>(.*?)<\/v>/s.exec(inner)?.[1];
        const kind = /t="(\w+)"/.exec(attributes!)?.[1] ?? 'n';
        if (value !== undefined) cells[column] = { value: kind === 's' ? shared[Number(value)]! : Number(value), kind, isFormula: inner.includes('<f'), format: cellStyles[Number(/s="(\d+)"/.exec(attributes!)?.[1] ?? 0)] ?? '' };
      }
      return cells;
    });
    const heads = rows[0]?.map((cell) => String(cell?.value)) ?? [];
    const part = (name: string) => plain(new RegExp(`<${name}>(.*?)</${name}>`, 's').exec(xml)?.[1] ?? '');
    return { name: plain(/name="([^"]*)"/.exec(tag)![1]!), xml, header: part('oddHeader'), footer: part('oddFooter'), rows, records: rows.slice(1).map((row) => Object.fromEntries(heads.map((head, n) => [head, row[n]]))) };
  });
  return { files, sheets, sheet: (name) => sheets.find((sheet) => sheet.name === name)! };
}
export const textOf = (sheet: ReadSheet): string => sheet.rows.map((row) => row.map((cell) => cell?.value ?? '').join('\t')).join('\n');
/** The day that Excel shows for a number. */
export const dayOf = (cell: ReadCell | undefined): string => new Date(Date.UTC(1899, 11, 30) + Number(cell!.value) * 86_400_000).toISOString().slice(0, 10);

/** The names of the elements directly inside the outermost one, in order. */
export function childrenOf(xml: string): string[] {
  const found: string[] = [];
  let depth = 0;
  for (const [, end, name, self] of xml.matchAll(/<(\/?)([a-zA-Z]\w*)[^>]*?(\/?)>/g)) {
    if (end) { depth--; continue; }
    if (depth === 1) found.push(name!);
    if (!self) depth++;
  }
  return found;
}
