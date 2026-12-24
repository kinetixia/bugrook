import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scan } from '../src/scan.mjs'
import { parse, pack, unpack, change, leaves } from '../src/codec.mjs'
import { secrets } from '../src/secrets.mjs'

import { execFileSync } from 'node:child_process'
async function project(files, git = false) { const d = await mkdtemp(join(tmpdir(), 'sentinel-scan-')); for (const [f, text] of Object.entries(files)) { await mkdir(join(d, f, '..'), { recursive: true }); await writeFile(join(d, f), text) } if (git) { execFileSync('git', ['init', '-q'], { cwd: d }); execFileSync('git', ['add', '-A'], { cwd: d }) } return d }
const has = (r, rule, part) => r.found.some(f => f.rule === rule && (!part || (f.title + ' ' + f.at + ' ' + (f.fields ?? []).join()).includes(part)))

test('messages: reads JSON, socket.io, MessagePack and Colyseus and writes them back', () => {
  for (const line of ['["move",{"x":1,"y":2}]', '42["move",{"x":1}]', '{"type":"buy","count":3}']) {
    const p = parse(line); assert.ok(p, line); const changed = p.write(change(p.body, Object.keys(p.body)[0] === '0' ? [0] : [[...leaves(p.body)][0][0][0]], 9), p.name)
    assert.equal(typeof changed, 'string')
  }
  const mp = { b64: Buffer.from(pack(['move', { x: 5, z: 6 }])).toString('base64') }, p = parse(mp)
  assert.equal(p.lang, 'MessagePack'); assert.equal(p.name, 'move')
  const back = p.write(change(p.body, ['x'], 99), 'move'); assert.deepEqual(unpack(Buffer.from(back.b64, 'base64')).value, ['move', { x: 99, z: 6 }])
  const col = { b64: Buffer.from([13, ...pack('hit'), ...pack({ dmg: 10 })]).toString('base64') }
  assert.equal(parse(col).name, 'hit'); assert.equal(parse(col).lang, 'Colyseus')
})

test('scan: trusts no field the player sends into the record', async () => {
  const d = await project({ 'package.json': '{"type":"module"}', 'server.js': `import { WebSocketServer } from 'ws'
const wss = new WebSocketServer({ server })
wss.on('connection', ws => { const me = { coins: 0 }
  ws.on('message', raw => { const m = JSON.parse(raw)
    if (m.type === 'move') { players.get(m.id).x = m.x }
    if (m.type === 'buy') { me.coins -= m.count }
    Object.assign(me, m) }) })` })
  const r = scan(d)
  assert.ok(has(r, 'parse'), 'unguarded JSON.parse in a message listener')
  assert.ok(has(r, 'identity'), 'player names whose record changes')
  assert.ok(has(r, 'trust'), 'unchecked numbers')
  assert.ok(has(r, 'mass'), 'whole message stored')
  assert.ok(r.found.find(f => f.rule === 'trust').rank === 0, 'coins/count count as worth')
})

test('scan: a game that only validates is clean', async () => {
  const d = await project({ 'package.json': '{"type":"module"}', 'server.js': `import { WebSocketServer } from 'ws'
const wss = new WebSocketServer({ server, maxPayload: 4096 })
wss.on('connection', ws => { const me = { x: 0 }
  ws.on('message', raw => { let m; try { m = JSON.parse(raw) } catch { return }
    if (m.type === 'move' && Number.isFinite(m.x) && m.x > -10 && m.x < 10) me.x = m.x }) })` })
  const r = scan(d)
  assert.equal(r.found.filter(f => f.rank === 0).length, 0, JSON.stringify(r.found))
})

test('scan: client-side holes and settings', async () => {
  const d = await project({ 'index.html': '<script type="module" src="game.js"></script>', 'game.js': `const ws = new WebSocket('ws://x')
ws.onmessage = e => { const m = JSON.parse(e.data); chat.innerHTML = m.text }`, 'server.mjs': `import express from 'express'
const app = express(); app.use(express.static('.'))
app.get('/file', (req, res) => res.sendFile(req.query.name))` })
  const r = scan(d)
  assert.ok(has(r, 'html'), 'innerHTML from the network')
  assert.ok(has(r, 'static'), 'whole folder served')
  assert.ok(has(r, 'path'), 'player names the file')
})

test('scan: skips a built bundle, keeps the authored source', async () => {
  const d = await project({
    'package.json': '{"type":"module"}',
    // The author's own file: a real innerHTML hole from the network.
    'src/ui.js': `const ws = new WebSocket('ws://x')\nws.onmessage = e => { chat.innerHTML = JSON.parse(e.data).text }`,
    // The built bundle: library code plus the app, minified, with a source map. Must be ignored.
    'public/bundle.js': `function lib(e){el.innerHTML=e}` + 'x'.repeat(6000) + `\n//# sourceMappingURL=bundle.js.map`,
  })
  const r = scan(d)
  assert.ok(r.found.some(f => f.rule === 'html' && f.at.includes('src/ui.js')), 'authored source still scanned')
  assert.ok(!r.found.some(f => f.at.includes('public/bundle.js')), 'nothing from the built bundle: ' + JSON.stringify(r.found.map(f => f.at)))
})

test('secrets: finds real keys, ignores placeholders and public keys', () => {
  assert.ok(secrets('const k = "sk_live_' + 'a'.repeat(28) + '"').some(s => s.sure), 'stripe')
  assert.ok(secrets('AWS=AKIA' + 'ABCDEFGHIJKLMNOP').some(s => s.sure), 'aws')
  assert.equal(secrets('key = "your-api-key-here"').length, 0, 'placeholder')
  assert.equal(secrets('const publishableKey = "pk_live_' + 'a'.repeat(28) + '"').filter(s => s.sure).length, 0, 'public key')
})

test('scan: a .env in git, and a service-role key built into the client', async () => {
  const d = await project({ '.gitignore': 'node_modules\n', '.env': 'DB_PASSWORD=hunter2hunter2\n', 'client.js': 'const k = import.meta.env.VITE_SERVICE_ROLE_KEY' }, true)
  const r = scan(d)
  assert.ok(r.found.some(f => f.rule === 'secret' && f.at.includes('.env')), 'env not ignored')
  assert.ok(r.found.some(f => f.rule === 'secret' && f.title.includes('VITE_SERVICE_ROLE')), 'public service role')
})
