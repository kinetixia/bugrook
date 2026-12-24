// Checks on the running game's own server whether a value a real player could change goes through.
// Only against a server the creator started on their own computer, in the creator's own game.
import { parse, leaves, change, get } from './codec.mjs'

class Line {
  constructor(url) { this.url = url; this.heard = []; this.closed = false }
  open() { return new Promise((ok, no) => { const ws = this.ws = new WebSocket(this.url); ws.binaryType = 'arraybuffer'; const t = setTimeout(() => { try { ws.close() } catch {} ; no(new Error('the server did not answer the connection')) }, 9000); ws.onopen = () => { clearTimeout(t); ok() }; ws.onerror = () => { clearTimeout(t); no(new Error('connection failed')) }; ws.onclose = () => { this.closed = true }; ws.onmessage = e => { const data = typeof e.data === 'string' ? e.data : { b64: Buffer.from(e.data).toString('base64') }; this.heard.push({ data, p: parse(data) }) } }) }
  say(raw) { this.ws.send(typeof raw === 'string' ? raw : Buffer.from(raw.b64, 'base64')) }
  warm(ms) { return new Promise(r => setTimeout(r, ms)) }
  has(from, mark) { return this.heard.slice(from).some(h => { const b = h.p?.body ?? h.data; return typeof b === 'object' ? JSON.stringify(b).includes(mark) : String(b).includes(mark) }) }
  get dead() { return this.closed || !this.ws || this.ws.readyState > 1 }
  close() { try { this.ws?.close() } catch {} }
}

// talk: the lines the game itself sent its server on this route (strings or {b64}), in order, control lines included.
export async function probe({ url, talk, say }) {
  const hits = [], isControl = l => { const p = parse(l); return !p || p.control || p.lang === 'socket.io' && !p.name }
  const hello = talk.filter(isControl), moves = talk.filter(l => !isControl(l))
  if (!moves.length) return { hits, spoke: 0 }
  let watcher = new Line(url), actor = new Line(url)
  const reopen = async () => { watcher = new Line(url); await watcher.open(); for (const h of hello) try { watcher.say(h) } catch {} ; await watcher.warm(300) }
  try {
    await watcher.open(); await actor.open()
    for (const h of hello) { try { watcher.say(h); actor.say(h) } catch {} }
    await actor.warm(700)
    const seen = new Set(); let tag = 0
    for (const raw of moves) {
      const p = parse(raw); if (!p || p.control || !p.body || typeof p.body !== 'object') continue
      for (const [path, value] of leaves(p.body)) {
        // The name of the message (its "type") is not a value to change: a different type is just a different message.
        if (p.key && path.length === 1 && path[0] === p.key) continue
        if (typeof value !== 'number' || !Number.isFinite(value)) continue
        const spot = `${p.name}|${path.join('.')}`; if (seen.has(spot)) continue; seen.add(spot)
        const mark = value >= 0 ? 7000000 + (++tag) : -(7000000 + (++tag))   // a number no game uses, unique to this try
        const at = watcher.heard.length
        if (actor.dead) break
        try { actor.say(p.write(change(p.body, path, mark), p.name)) } catch { continue }
        await actor.warm(350)
        if (actor.dead) { hits.push({ name: p.name, field: path.join('.'), crash: true }); break }
        if (watcher.has(at, String(mark))) hits.push({ name: p.name, field: path.join('.'), relay: true })
      }
    }
  } finally { watcher?.close(); actor?.close() }
  return { hits, spoke: moves.length }
}
