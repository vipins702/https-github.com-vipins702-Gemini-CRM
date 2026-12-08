// Reading the files people really upload: UTF-8 or UTF-16 (Meta's lead export is UTF-16), separated by commas,
// tabs or semicolons, with quoted values that may hold the separator or a line break.

/** The text of an uploaded file, whatever its Unicode encoding. Throws when it is not a text file. */
export function decodeText(buffer) {
    let enc = 'utf-8';
    if (buffer[0] === 0xff && buffer[1] === 0xfe) enc = 'utf-16le';
    else if (buffer[0] === 0xfe && buffer[1] === 0xff) enc = 'utf-16be';
    else if (buffer.length > 3 && buffer[1] === 0 && buffer[3] === 0) enc = 'utf-16le';
    const text = new TextDecoder(enc).decode(buffer).replace(/^\uFEFF/, '');
    if (text.includes('\u0000') || text.startsWith('PK\u0003')) throw new Error('This is not a text file. Save it as CSV and try again.');
    return text;
}

/** The separator used by the header line: the most frequent of tab, comma and semicolon outside quotes. */
export function detectDelimiter(text) {
    const count = { ',': 0, '\t': 0, ';': 0 };
    let quoted = false;
    for (const ch of text) {
        if (ch === '"') quoted = !quoted;
        else if (!quoted && (ch === '\n' || ch === '\r')) break;
        else if (!quoted && ch in count) count[ch]++;
    }
    return Object.entries(count).sort((a, b) => b[1] - a[1])[0][1] ? Object.entries(count).sort((a, b) => b[1] - a[1])[0][0] : ',';
}

/** Rows of trimmed values; blank lines are dropped. */
export function parseDelimited(text, delimiter = detectDelimiter(text)) {
    const rows = [];
    let row = [], cur = '', quoted = false;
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

/** Meta writes phone numbers as "p:+9198...": the prefix is not part of the number. */
export const cleanPhone = (v) => (typeof v === 'string' ? v.replace(/^\s*p:\s*/i, '').trim() : v);
