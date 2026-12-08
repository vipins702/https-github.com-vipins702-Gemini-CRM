// Leads from Meta ads: the native export file (UTF-16, tabs, "p:" phones) and what the capture link accepts.
//   JWT_SECRET=x ADMIN_PASSWORD=... node server/index.js
//   E2E_EMAIL=admin@flowcrm.com E2E_PASSWORD=... node server/test/meta-leads.mjs
const BASE = process.env.E2E_BASE || 'http://localhost:3015/api';
const tag = Date.now().toString().slice(-6);
const call = async (method, p, token, body) => {
    const form = body instanceof FormData;
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body && !form) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + p, { method, headers, body: form ? body : body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch { /* empty */ }
    return { s: res.status, j };
};
const A = (await call('POST', '/auth/login', null, { email: process.env.E2E_EMAIL || 'admin@flowcrm.com', password: process.env.E2E_PASSWORD })).j?.token;
if (!A) { console.log('Cannot log in as admin'); process.exit(2); }
const fails = []; let pass = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else { fails.push(name); console.log(`FAIL  ${name}${detail ? '  -> ' + detail : ''}`); } };
const leads = async () => (await call('GET', '/data/lead', A)).j || [];
const upload = (content) => { const f = new FormData(); f.append('file', new Blob([content]), 'leads.csv'); return call('POST', '/data/lead/import', A, f); };
const phone = (n) => `+9196${String(10000000 + Number(tag) * 7 + n).slice(0, 8)}`;
const mail = (n) => `meta.${tag}.${n}@example.com`;

console.log('== Native Meta export');
const tsv = `id\tcreated_time\tfull_name\tphone_number\temail\r\nl:${tag}1\t2026-12-01\tMeera Shah\tp:${phone(1)}\t${mail(1)}\r\nl:${tag}2\t2026-12-01\t"Ravi\tKumar"\tp:${phone(2)}\t${mail(2)}\r\n`;
let r = await upload(Buffer.from('﻿' + tsv, 'utf16le'));
check('two leads in the file are two leads imported, no errors', r.s === 200 && r.j?.imported === 2 && r.j?.total === 2 && !r.j?.errors?.length, JSON.stringify(r.j));
let m = (await leads()).find(x => x.email === mail(1));
check('name is split, phone has no "p:"', m?.firstName === 'Meera' && m?.lastName === 'Shah' && m?.phone === phone(1), JSON.stringify(m));
check('Meta\'s lead id is kept but is not the record id', m?.externalId === `l:${tag}1` && m?.id !== `l:${tag}1`, JSON.stringify([m?.id, m?.externalId]));

console.log('== Other file shapes');
r = await upload(`full_name;phone_number;email\n"Asha ""A"" Verma";p:${phone(3)};${mail(3)}\n`);
check('semicolons and doubled quotes are read', r.j?.imported === 1 && (await leads()).find(x => x.email === mail(3))?.phone === phone(3), JSON.stringify(r.j));
r = await upload(`firstName,lastName,email,notes\nLine,Break,${mail(4)},"first line\nsecond, line"\n`);
check('a quoted line break stays inside its value', r.j?.imported === 1 && (await leads()).find(x => x.email === mail(4))?.notes === 'first line\nsecond, line', JSON.stringify(r.j));
r = await upload(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 1, 2]));
check('an Excel file is refused with a reason', r.s === 400 && /CSV/.test(r.j?.error || ''), JSON.stringify(r));
const before = (await leads()).length;
r = await upload('created_time,campaign\n2026-12-01,Winter\n');
check('rows with nobody in them are reported, not saved', r.j?.imported === 0 && r.j?.errors?.length === 1 && (await leads()).length === before, JSON.stringify(r.j));

console.log('== Capture link');
const key = (await call('GET', '/ingest-key', A)).j?.key;
const send = (body) => call('POST', `/ingest/facebook?key=${key}`, null, body);
const n0 = (await leads()).length;
r = await send({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: '1' } }] }] });
check('Meta\'s bare notification is refused with a reason', r.s === 422 && /Meta/.test(r.j?.error || ''), JSON.stringify(r));
r = await send({ campaign: 'x' });
check('data with nobody in it is refused', r.s === 422, JSON.stringify(r));
check('and neither created a blank lead', (await leads()).length === n0);
r = await send({ full_name: 'Sunil Rao', phone_number: `p:${phone(5)}` });
check('a flat post (Zapier style) saves a clean lead', r.s === 200 && (await leads()).find(x => x.id === r.j?.id)?.phone === phone(5), JSON.stringify(r));
r = await send({ field_data: [{ name: 'full_name', values: ['Nina Das'] }, { name: 'email', values: [mail(6)] }] });
check('Meta field_data is understood', r.s === 200 && (await leads()).find(x => x.id === r.j?.id)?.firstName === 'Nina', JSON.stringify(r));

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
