// The import preview reads a file the same way the server does (server/services/csv.js).
export function readTable(buffer: ArrayBuffer): string[][] {
  const bytes = new Uint8Array(buffer);
  let enc = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) enc = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) enc = 'utf-16be';
  else if (bytes.length > 3 && bytes[1] === 0 && bytes[3] === 0) enc = 'utf-16le';
  const text = new TextDecoder(enc).decode(bytes).replace(/^\uFEFF/, '');
  if (text.includes('\u0000') || text.startsWith('PK\u0003')) return [];

  const header = text.split(/\r?\n/, 1)[0] || '';
  const delimiter = ['\t', ';', ','].reduce((best, d) => (header.split(d).length > header.split(best).length ? d : best), ',');
  const rows: string[][] = [];
  let row: string[] = [], cur = '', quoted = false;
  const endRow = () => { row.push(cur.trim()); cur = ''; if (row.some(v => v !== '')) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') { quoted = true; cur = ''; }
    else if (ch === delimiter) { row.push(cur.trim()); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else cur += ch;
  }
  endRow();
  return rows;
}
