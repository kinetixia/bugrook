// Keys and passwords that must not leave the server. Values are never shown, only their kind and place.
const RULES = [
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/], ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/], ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/],
  ['Stripe secret key', /\b[sr]k_live_[A-Za-z0-9]{20,}\b/], ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{30,}/], ['OpenAI key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/], ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ['Discord webhook', /discord(?:app)?\.com\/api\/webhooks\/\d{15,}\/[\w-]{40,}/], ['Discord bot token', /\b[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/], ['Telegram bot token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/],
  ['SendGrid key', /\bSG\.[\w-]{22}\.[\w-]{43}\b/], ['Mapbox secret token', /\bsk\.eyJ[\w-]{20,}\.[\w-]{20,}/], ['Supabase secret key', /\bsb_secret_[\w-]{20,}/], ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/], ['Hugging Face token', /\bhf_[A-Za-z0-9]{34}\b/], ['ElevenLabs key', /\bsk_[a-f0-9]{48}\b/],
  ['database address with a password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[^\s:@/'"`]+:(?!\/\/)([^\s@'"`]{3,})@(?!localhost|127\.0\.0\.1|db[:/]|postgres[:/])[\w.-]+/],
]
const NAMED = /\b([A-Za-z0-9_]*(?:secret|password|passwd|private_?key|api_?key|access_?token|auth_?token|service_?role)[A-Za-z0-9_]*)['"]?\s*[:=]\s*['"`]([^'"`\s]{12,})['"`]/ig
const FAKE = /example|placeholder|your[-_ ]?|xxxx|changeme|dummy|sample|<|\$\{|process\.env|import\.meta|not-a-real|test[-_]?(key|secret)|12345678|localhost/i
const spread = s => { const n = {}; for (const c of s) n[c] = (n[c] ?? 0) + 1; return Object.values(n).reduce((h, k) => h - k / s.length * Math.log2(k / s.length), 0) }
export function secrets(text) {
  const out = [], line = i => text.slice(0, i).split('\n').length
  for (const [kind, re] of RULES) for (const m of text.matchAll(new RegExp(re, 'g'))) { if (FAKE.test(m[0]) && kind !== 'private key') continue; out.push({ kind, line: line(m.index), sure: true }) }
  // A Supabase key says itself whether it may be public.
  for (const m of text.matchAll(/\beyJ[\w-]{10,}\.(eyJ[\w-]{10,})\.[\w-]{10,}/g)) try { const role = JSON.parse(Buffer.from(m[1], 'base64url').toString()).role; if (role === 'service_role') out.push({ kind: 'Supabase service key, which skips every rule of the database', line: line(m.index), sure: true }) } catch {}
  for (const m of text.matchAll(NAMED)) { const l = line(m.index); if (!/public|publishable|anon/i.test(m[1]) && !FAKE.test(m[2]) && spread(m[2]) > 3 && !/^[a-z]+([-_.][a-z]+)*$/i.test(m[2]) && !out.some(o => o.line === l)) out.push({ kind: `value called ${m[1]}`, line: l, sure: false }) }
  return out.filter((o, i) => out.findIndex(p => p.kind === o.kind && p.line === o.line) === i)
}
