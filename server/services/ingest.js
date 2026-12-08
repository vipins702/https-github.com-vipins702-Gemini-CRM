import { generateLeadNormalization } from './ai.js';
import { intakeRecord } from './recordIntake.js';
import { cleanPhone } from './csv.js';

/**
 * Lead Ingestion Pipeline.
 * Inbound capture (webhook / web form) -> optional Gemini normalize -> field map -> dedupe -> Leads.
 */

const ALIASES = {
    firstName: ['firstName', 'first_name', 'fname', 'givenName', 'given_name'],
    lastName: ['lastName', 'last_name', 'lname', 'surname', 'familyName'],
    name: ['name', 'fullName', 'full_name', 'fullname'],
    email: ['email', 'emailAddress', 'email_address', 'e-mail', 'mail'],
    phone: ['phone', 'mobile', 'phoneNumber', 'phone_number', 'contact', 'contactNumber', 'tel'],
    company: ['company', 'organization', 'organisation', 'org', 'business', 'companyName'],
    title: ['title', 'jobTitle', 'job_title', 'designation', 'role'],
    website: ['website', 'url', 'site', 'web'],
    location: ['location', 'city', 'address', 'region', 'place'],
};
const CONTROL_KEYS = new Set(['_ai', 'tenant', 'key', 'source']);

function pick(obj, keys) {
    for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') return obj[k];
    }
    return undefined;
}

/** Meta's lead details come as field_data: [{ name, values: [..] }]; turn that into plain fields. */
function flattenFieldData(payload) {
    if (!Array.isArray(payload?.field_data)) return payload;
    const { field_data, ...rest } = payload;
    for (const f of field_data) if (f && typeof f.name === 'string') rest[f.name] = Array.isArray(f.values) ? f.values.join(', ') : f.values;
    return rest;
}

/** Is there anything here that identifies a person or a business? */
export const hasIdentity = (d) => ['name', 'firstName', 'lastName', 'email', 'phone', 'company'].some(k => String(d?.[k] ?? '').trim() !== '');

export function mapPayload(input) {
    const payload = flattenFieldData(input || {});
    const mapped = {};
    for (const [field, aliases] of Object.entries(ALIASES)) {
        const v = pick(payload, aliases);
        if (v !== undefined) mapped[field] = v;
    }
    // Split a full name when first/last are missing
    if (!mapped.firstName && !mapped.lastName && mapped.name) {
        const parts = String(mapped.name).trim().split(/\s+/);
        mapped.firstName = parts.shift();
        if (parts.length) mapped.lastName = parts.join(' ');
    }
    // Carry over any extra (non-aliased, non-control) fields
    const aliasSet = new Set(Object.values(ALIASES).flat());
    for (const [k, v] of Object.entries(payload)) {
        if (!aliasSet.has(k) && !CONTROL_KEYS.has(k) && !(k in mapped)) mapped[k] = v;
    }
    if (mapped.phone !== undefined) mapped.phone = cleanPhone(mapped.phone);
    return mapped;
}

/**
 * @returns {Promise<{ success:boolean, id?:string, deduped?:boolean, primaryDisplay?:string, aiUsed?:boolean }>}
 */
export async function ingestLead({ tenantId = 'default', source = 'webhook', payload = {}, useAI = false, dedupe = true, actorId = 'system' }) {
    // Meta's own webhook only says "a lead exists" (an id, no details). Saving that would create a blank lead.
    if (payload?.object === 'page' && Array.isArray(payload.entry)) {
        return { success: false, error: 'This is a Meta lead notification without the lead\'s details. A direct Meta connection is not available yet: send the details (name, phone or email) through a tool such as Zapier, or import the leads file.' };
    }

    // 1. Optional AI normalization (best-effort)
    let aiUsed = false;
    let normalized = mapPayload(payload);
    if (useAI) {
        const ai = await generateLeadNormalization(payload);
        if (ai) {
            aiUsed = true;
            normalized = { ...normalized, ...Object.fromEntries(Object.entries(ai).filter(([, v]) => v != null && String(v).trim() !== '')) };
        }
    }

    if (!hasIdentity(normalized)) return { success: false, error: 'No lead was created: the data has no name, email, phone or company.' };

    // 2. One way in for every channel (services/recordIntake.js): the object's duplicate rule, field triggers,
    //    score, owner (assignment rules / round-robin) and "created" journeys.
    const leadData = {
        ...normalized,
        source: normalized.source || `Capture: ${source}`,
        status: normalized.status || 'New',
        score: normalized.score ?? 10,
        _via: 'ingest',
        _capture_source: source,
        _captured_at: new Date().toISOString(),
    };
    const out = await intakeRecord(tenantId, 'lead', leadData, { channel: `capture: ${source}`, actorId, dedupe });
    if (out.action !== 'created') return { success: true, deduped: true, id: out.id };
    console.log(`[ingest] captured lead ${out.id} from "${source}"${aiUsed ? ' (AI-normalized)' : ''}`);
    return { success: true, id: out.id, deduped: false, primaryDisplay: out.name, aiUsed };
}
