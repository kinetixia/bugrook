// Watches one value and remembers which line of code wrote it.
export const caught = { hit: null, writers: new Map(), first: undefined, last: undefined, seen: false, reason: '' }
let base = null, busy = false
const stack = () => new Error().stack ?? ''
function own(o, key) {
  if (Object.hasOwn(o, key)) return key
  if (Object.hasOwn(o, '_' + key)) return '_' + key
  let p = o; while ((p = Object.getPrototypeOf(p))) if (Object.hasOwn(p, key)) return key
  return key
}
// find: gives the object that holds the value, or null as long as it does not exist. test: is this the value we look for?
export function watch({ find, keys, test, frame }) {
  let holder; try { holder = find() } catch (e) { caught.reason = String(e.message); return }
  if (!holder || typeof holder !== 'object' && typeof holder !== 'function') { caught.reason = `the value does not exist yet`; return }
  if (holder === base) return
  base = holder; caught.seen = true; caught.reason = ''
  if (ArrayBuffer.isView(holder)) { caught.reason = 'the value sits in a typed array, which cannot be watched'; return }
  for (const wanted of keys) {
    const key = own(holder, wanted), old = Object.getOwnPropertyDescriptor(holder, key)
    if (old && !old.configurable) { caught.reason = `${key} is sealed`; continue }
    let inherited = null; if (!old) { let p = holder; while ((p = Object.getPrototypeOf(p))) { const d = Object.getOwnPropertyDescriptor(p, key); if (d) { inherited = d; break } } }
    const get = old?.get ?? inherited?.get, set = old?.set ?? inherited?.set
    let v = get ? undefined : holder[key]
    const now = () => get ? get.call(holder) : v
    caught.first ??= now(); caught.last = now()
    // It may be wrong from the start. Then the line that made the object is not known, only the frame.
    if (test && test(now())) { caught.hit ??= { key: wanted, before: undefined, value: String(now()), frame: frame(), stack: '', born: true } }
    Object.defineProperty(holder, key, {
      configurable: true, enumerable: old?.enumerable ?? true, get: now,
      set(n) {
        const before = now(); if (get) set?.call(holder, n); else v = n
        if (busy) return
        busy = true
        try {
          const is = now(); caught.last = is
          if (test) { if (!caught.hit && test(is)) caught.hit = { key: wanted, before: String(before), value: String(is), frame: frame(), stack: stack() } }
          else if (!Object.is(is, before)) { const s = stack(), site = s.split('\n').slice(2, 14).join('\n'), w = caught.writers.get(site); if (w) { w.times++; w.last = String(is) } else if (caught.writers.size < 40) caught.writers.set(site, { times: 1, stack: s, from: String(before), first: String(is), last: String(is), frame: frame() }) }
        } finally { busy = false }
      },
    })
  }
}
