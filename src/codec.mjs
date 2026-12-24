// The languages games speak with their servers: JSON, socket.io, MessagePack and Colyseus.
const utf = new TextDecoder(), enc = new TextEncoder()
export function unpack(bytes, at = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let i = at
  const text = n => { if (i + n > bytes.length) throw new Error('short'); const s = utf.decode(bytes.subarray(i, i + n)); i += n; return s }
  const bin = n => { if (i + n > bytes.length) throw new Error('short'); const b = bytes.slice(i, i + n); i += n; return { $bin: Buffer.from(b).toString('base64') } }
  const list = n => Array.from({ length: n }, read), map = n => { const o = {}; for (let k = 0; k < n; k++) { const key = read(); Object.defineProperty(o, String(key), { value: read(), enumerable: true, configurable: true, writable: true }) } return o }
  const num = (f, n) => { const v = view[f](i); i += n; return typeof v === 'bigint' ? Number(v) : v }
  function read() {
    if (i >= bytes.length) throw new Error('short')
    const b = bytes[i++]
    if (b < 0x80) return b; if (b < 0x90) return map(b & 15); if (b < 0xa0) return list(b & 15); if (b < 0xc0) return text(b & 31); if (b >= 0xe0) return b - 256
    switch (b) {
      case 0xc0: return null; case 0xc2: return false; case 0xc3: return true
      case 0xc4: return bin(num('getUint8', 1)); case 0xc5: return bin(num('getUint16', 2)); case 0xc6: return bin(num('getUint32', 4))
      case 0xca: return num('getFloat32', 4); case 0xcb: return num('getFloat64', 8)
      case 0xcc: return num('getUint8', 1); case 0xcd: return num('getUint16', 2); case 0xce: return num('getUint32', 4); case 0xcf: return num('getBigUint64', 8)
      case 0xd0: return num('getInt8', 1); case 0xd1: return num('getInt16', 2); case 0xd2: return num('getInt32', 4); case 0xd3: return num('getBigInt64', 8)
      case 0xd9: return text(num('getUint8', 1)); case 0xda: return text(num('getUint16', 2)); case 0xdb: return text(num('getUint32', 4))
      case 0xdc: return list(num('getUint16', 2)); case 0xdd: return list(num('getUint32', 4)); case 0xde: return map(num('getUint16', 2)); case 0xdf: return map(num('getUint32', 4))
    }
    throw new Error('not MessagePack')
  }
  const value = read(); return { value, end: i }
}
export function pack(v) {
  const out = [], u16 = n => out.push(n >> 8 & 255, n & 255), u32 = n => out.push(n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255)
  const put = v => {
    if (v === null || v === undefined) out.push(0xc0); else if (v === true) out.push(0xc3); else if (v === false) out.push(0xc2)
    else if (typeof v === 'number') { if (Number.isInteger(v) && v >= 0 && v < 128) out.push(v); else if (Number.isInteger(v) && v < 0 && v >= -32) out.push(v + 256); else if (Number.isInteger(v) && v >= 0 && v < 2 ** 32) { out.push(0xce); u32(v) } else { out.push(0xcb); const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, v); out.push(...new Uint8Array(d.buffer)) } }
    else if (typeof v === 'string') { const b = enc.encode(v); if (b.length < 32) out.push(0xa0 | b.length); else { out.push(0xdb); u32(b.length) } for (const x of b) out.push(x) }
    else if (Array.isArray(v)) { out.push(0xdc); u16(v.length); v.forEach(put) }
    else if (typeof v.$bin === 'string') { const b = Buffer.from(v.$bin, 'base64'); out.push(0xc6); u32(b.length); for (const x of b) out.push(x) }
    else { const e = Object.entries(v); out.push(0xde); u16(e.length); for (const [k, x] of e) { put(k); put(x) } }
  }
  put(v); return Uint8Array.from(out)
}
const b64 = b => ({ b64: Buffer.from(b).toString('base64') })
const NAMES = ['type', 't', 'event', 'e', 'op', 'action', 'cmd', 'command', 'kind', 'msg', 'message', 'method', 'a']
const nameKey = m => NAMES.find(k => typeof m[k] === 'string' && m[k].length < 40 && !/\s/.test(m[k]))
// What is this line, and how is a changed one written? Gives { name, body, write(body) } or null for an unknown language.
export function parse(data) {
  if (typeof data === 'string') {
    const io = data.match(/^(4?2(?:\/[^,]*,)?)(\d*)(\[[\s\S]*)$/)
    if (io) try { const a = JSON.parse(io[3]); if (typeof a[0] === 'string') return { lang: 'socket.io', name: a[0], body: a.length === 2 ? a[1] : a.slice(1), write: (b, name = a[0]) => io[1] + JSON.stringify([name, ...a.length === 2 ? [b] : [].concat(b)]), raw: t => io[1] + t } } catch {}
    if (/^(0\{|[1-6]$|2probe|3probe|40|41)/.test(data)) return { lang: 'socket.io', control: true }
    let m; try { m = JSON.parse(data) } catch { return null }
    if (Array.isArray(m) && typeof m[0] === 'string') return { lang: 'JSON', name: m[0], body: m.length === 2 ? m[1] : m.slice(1), write: (b, name = m[0]) => JSON.stringify([name, ...m.length === 2 ? [b] : [].concat(b)]), raw: t => t }
    if (m && typeof m === 'object' && !Array.isArray(m)) { const k = nameKey(m); return { lang: 'JSON', key: k, name: k ? m[k] : `{${Object.keys(m).slice(0, 5).join(', ')}}`, body: m, write: (b, name) => JSON.stringify(name === undefined || !k ? b : { ...b, [k]: name }), raw: t => t } }
    return { lang: 'JSON', name: Array.isArray(m) ? '[list]' : typeof m, body: m, write: b => JSON.stringify(b), raw: t => t }
  }
  const bytes = Uint8Array.from(Buffer.from(data.b64, 'base64')); if (!bytes.length) return null
  // Colyseus: 13, the name of the message, then its content.
  if (bytes[0] === 13) try { const n = unpack(bytes, 1); if (typeof n.value === 'string' || typeof n.value === 'number') { const has = n.end < bytes.length, v = has ? unpack(bytes, n.end) : { value: undefined, end: n.end }; if (v.end === bytes.length) return { lang: 'Colyseus', name: String(n.value), body: v.value, write: (b, name = n.value) => b64([13, ...pack(name), ...b === undefined ? [] : pack(b)]), raw: null } } } catch {}
  try { const v = unpack(bytes); if (v.end === bytes.length && v.value && typeof v.value === 'object') { const m = v.value, list = Array.isArray(m) && typeof m[0] === 'string', k = !Array.isArray(m) && nameKey(m); return { lang: 'MessagePack', key: k || undefined, name: list ? m[0] : k ? m[k] : Array.isArray(m) ? '[list]' : `{${Object.keys(m).slice(0, 5).join(', ')}}`, body: list ? (m.length === 2 ? m[1] : m.slice(1)) : m, write: (b, name) => b64(pack(list ? [name ?? m[0], ...m.length === 2 ? [b] : [].concat(b)] : name === undefined || !k ? b : { ...b, [k]: name })), raw: null } } } catch {}
  return null
}
// Every simple value inside, with the way to it.
export function leaves(v, path = [], out = [], depth = 0) {
  if (v !== null && typeof v === 'object' && depth < 8) { for (const [k, x] of Object.entries(v)) { if (out.length > 5000) break; leaves(x, [...path, k], out, depth + 1) } } else out.push([path, v])
  return out
}
export const change = (v, path, to) => { if (!path.length) return to; const c = Array.isArray(v) ? [...v] : { ...v }; if (to === GONE && path.length === 1) { delete c[path[0]]; return c } Object.defineProperty(c, path[0], { value: change(v?.[path[0]], path.slice(1), to), enumerable: true, writable: true, configurable: true }); return c }
export const GONE = Symbol('gone')
export const get = (v, path) => path.reduce((o, k) => o?.[k], v)
