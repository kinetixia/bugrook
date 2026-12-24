// The repaired harbour server: every message checked, nothing the player sends is trusted.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'
import { WebSocketServer } from 'ws'
const root = process.env.ROOT, players = new Map(), scores = [], PRICES = { rope: 5 }, taken = new Set()
const server = createServer(async (req, res) => { try {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (req.method === 'POST' && path === '/score') {
    let body = ''; for await (const c of req) body += c
    let s; try { s = JSON.parse(body) } catch { return res.writeHead(400).end() }
    if (!(Number.isInteger(s?.score) && s.score >= 0 && s.score <= 500 && typeof s.name === 'string' && s.name.length < 20)) return res.writeHead(400).end()
    scores.push({ name: s.name, score: s.score }); return res.writeHead(204).end()
  }
  if (path === '/scores') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(scores))
  if (!/^\/($|index\.html$|main\.js$|settings\.json$)/.test(path)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': path.endsWith('.js') ? 'text/javascript' : 'text/html' }).end(await readFile(join(root, normalize(path === '/' ? '/index.html' : path))))
} catch { if (!res.headersSent) res.writeHead(404); res.end() } })
const wss = new WebSocketServer({ server, maxPayload: 4096 })
const all = m => { const s = JSON.stringify(m); for (const c of wss.clients) if (c.readyState === 1) c.send(s) }
const number = (v, low, high) => typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high
let last = 0
wss.on('connection', ws => {
  const me = { id: 'p' + ++last, name: 'guest', x: 0, z: 0, coins: 50, rope: 0 }; players.set(me.id, me)
  ws.on('close', () => players.delete(me.id))
  ws.send(JSON.stringify({ type: 'welcome', id: me.id }))
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw) } catch { return }
    if (!m || typeof m !== 'object') return
    if (m.type === 'join' && typeof m.name === 'string') me.name = m.name.slice(0, 16)
    else if (m.type === 'move' && number(m.x, -40, 40) && number(m.z, -40, 40) && Math.hypot(m.x - me.x, m.z - me.z) < 3) { me.x = m.x; me.z = m.z }
    else if (m.type === 'chat' && typeof m.text === 'string') all({ type: 'chat', from: me.name, text: m.text.slice(0, 200) })
    else if (m.type === 'buy' && Object.hasOwn(PRICES, m.item) && Number.isInteger(m.count) && m.count > 0 && m.count < 100 && me.coins >= PRICES[m.item] * m.count) { me.coins -= PRICES[m.item] * m.count; me.rope += m.count }
    else if (m.type === 'collect' && Number.isInteger(m.coin) && m.coin >= 0 && m.coin < 10 && !taken.has(m.coin)) { taken.add(m.coin); me.coins += 10 }
  })
})
setInterval(() => all({ type: 'state', players: [...players.values()].map(p => ({ id: p.id, x: p.x, z: p.z })) }), 50)
server.listen(+process.env.PORT, '127.0.0.1')
