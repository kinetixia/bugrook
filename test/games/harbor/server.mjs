// The server of the harbour. FIXED=1 is the repaired one.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'
import { WebSocketServer } from 'ws'
const FIXED = process.env.FIXED === '1', root = process.env.ROOT, players = new Map(), scores = [], PRICES = { rope: 5 }, taken = new Set()
const server = createServer(async (req, res) => { try {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (req.method === 'POST' && path === '/score') {
    let body = ''; for await (const c of req) body += c
    let s; try { s = JSON.parse(body) } catch { return res.writeHead(400).end() }
    if (FIXED && !(Number.isInteger(s?.score) && s.score >= 0 && s.score <= 500 && typeof s.name === 'string' && s.name.length < 20)) return res.writeHead(400).end()
    scores.push({ name: s.name, score: s.score }); return res.writeHead(204).end()
  }
  if (path === '/scores') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(scores))
  if (FIXED && !/^\/($|index\.html$|main\.js$|settings\.json$)/.test(path)) return res.writeHead(404).end()
  try { res.writeHead(200, { 'content-type': path.endsWith('.js') ? 'text/javascript' : path === '/' || path.endsWith('.html') ? 'text/html' : 'text/plain' }).end(await readFile(join(root, normalize(path === '/' ? '/index.html' : path)))) } catch { if (!res.headersSent) res.writeHead(404); res.end() }
} catch { try { if (!res.headersSent) res.writeHead(500); res.end() } catch {} } })
const wss = new WebSocketServer({ server, ...(FIXED ? { maxPayload: 4096 } : {}) })
const all = m => { const s = JSON.stringify(m); for (const c of wss.clients) if (c.readyState === 1) c.send(s) }
const number = (v, low, high) => typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high
let last = 0
wss.on('connection', ws => {
  const me = { id: 'p' + ++last, name: 'guest', x: 0, z: 0, coins: 50, rope: 0 }; players.set(me.id, me)
  ws.on('close', () => players.delete(me.id))
  ws.send(JSON.stringify({ type: 'welcome', id: me.id }))
  ws.on('message', raw => {
    if (FIXED) return careful(raw)
    const m = JSON.parse(raw)
    switch (m.type) {
      case 'join': Object.assign(me, m); break
      case 'move': { const p = players.get(m.id); p.x = m.x; p.z = m.z; break }
      case 'chat': all({ type: 'chat', from: me.name, text: m.text }); break
      case 'buy': if (me.coins >= PRICES[m.item] * m.count) { me.coins -= PRICES[m.item] * m.count; me.rope += m.count } break
      case 'collect': me.coins += 10; break
    }
  })
  function careful(raw) {
    let m; try { m = JSON.parse(raw) } catch { return }
    if (!m || typeof m !== 'object') return
    if (m.type === 'join' && typeof m.name === 'string') me.name = m.name.slice(0, 16)
    if (m.type === 'move' && number(m.x, -40, 40) && number(m.z, -40, 40) && Math.hypot(m.x - me.x, m.z - me.z) < 3) { me.x = m.x; me.z = m.z }
    if (m.type === 'chat' && typeof m.text === 'string') all({ type: 'chat', from: me.name, text: m.text.slice(0, 200) })
    if (m.type === 'buy' && Object.hasOwn(PRICES, m.item) && Number.isInteger(m.count) && m.count > 0 && m.count < 100 && me.coins >= PRICES[m.item] * m.count) { me.coins -= PRICES[m.item] * m.count; me.rope += m.count }
    if (m.type === 'collect' && Number.isInteger(m.coin) && m.coin < 10 && m.coin >= 0 && !taken.has(m.coin)) { taken.add(m.coin); me.coins += 10 }
  }
})
setInterval(() => all({ type: 'state', players: [...players.values()] }), 50)
server.listen(+process.env.PORT, '127.0.0.1')
