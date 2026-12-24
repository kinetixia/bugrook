// A tiny harbour with mistakes put in on purpose. globalThis.fixed names the ones that are repaired.
import * as THREE from 'three'
const fixed = n => (globalThis.fixed ?? '').split(' ').includes(n) || globalThis.fixed === 'all'
const renderer = new THREE.WebGLRenderer({ antialias: false }); renderer.setSize(innerWidth, innerHeight); document.body.append(renderer.domElement)
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 500); camera.position.set(0, 6, 14)
scene.background = new THREE.Color(0x88aacc); scene.add(new THREE.HemisphereLight(0xffffff, 0x555544, 3))
const box = (name, color, x, y, z, s = 1) => { const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshLambertMaterial({ color })); m.name = name; m.position.set(x, y, z); scene.add(m); return m }
const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshLambertMaterial({ color: 0x557755 })); ground.rotation.x = -Math.PI / 2; ground.name = 'Ground'; scene.add(ground)
const player = box('Player', 0xff5533, 0, 0.5, 0), boat = box('Boat', 0x3355ff, -10, 1, -12, 2), coin = box('Coin', 0xffdd00, 6, 1, 0), drone = box('Drone', 0x222222, 3, 4, 0, 0.5), buoy = box('Buoy', 0xff0000, 0, 1, -8)

const save = (() => { const raw = localStorage.getItem('harbor-save'); if (!fixed('save')) return raw ? JSON.parse(raw) : { visits: 0, best: { time: 0 } }; try { const s = JSON.parse(raw); return s?.best ? s : { visits: 0, best: { time: 0 } } } catch { return { visits: 0, best: { time: 0 } } } })()
document.title = `best ${save.best.time}`; save.visits++; localStorage.setItem('harbor-save', JSON.stringify(save))
let settings = { speed: 6 }
try { const r = await fetch('settings.json'); settings = await r.json() } catch (e) { if (!fixed('missing')) throw e }

const keys = new Set(), radio = { on: null }
addEventListener('keydown', e => {
  keys.add(e.code)
  if (e.code === 'KeyF') { if (fixed('radio')) radio.on?.play(); else radio.on.play() }
  if (e.code === 'KeyR') restart()
})
addEventListener('keyup', e => keys.delete(e.code))
if (fixed('stuck')) addEventListener('blur', () => keys.clear())
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); if (fixed('resize')) { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix() } })

let asked = 0
function restart() { player.position.set(0, 0.5, 0); if (fixed('loop')) cancelAnimationFrame(asked); asked = requestAnimationFrame(frame) }
function follow(what, target, speed, dt) {
  const away = target.clone().sub(what.position), length = away.length()
  if (fixed('nan') && length < 1e-6) return
  const step = Math.min(length, speed * dt)
  what.position.x += away.x / length * step
  what.position.y += away.y / length * step
  what.position.z += away.z / length * step
}
let before = performance.now(), fall = 0
function frame(now) {
  let dt = (now - before) / 1000; before = now
  if (fixed('away')) dt = Math.min(dt, 0.1)
  const go = settings.speed * dt
  if (keys.has('KeyW')) player.position.z -= go
  if (keys.has('KeyS')) player.position.z += go
  if (keys.has('KeyD')) player.position.x += go
  if (keys.has('KeyA')) player.position.x -= go
  fall += 9.8 * dt; player.position.y -= fall * dt
  if (player.position.y < 0.5 && player.position.y > -3) { player.position.y = 0.5; fall = 0 }
  boat.position.x += fixed('speed') ? 3 * dt : 0.05
  buoy.position.y = 1 + Math.sin(now / 400) * 0.3
  coin.rotation.y += fixed('speed') ? 1.2 * dt : 0.02
  follow(drone, new THREE.Vector3(3, 4, -3), 4, dt)
  renderer.render(scene, camera)
  asked = requestAnimationFrame(frame)
}
asked = requestAnimationFrame(frame)
globalThis.game = { player: { body: player }, get ready() { return true } }

// Other players.
if (new URLSearchParams(location.search).has('online')) {
  const others = new Map(), chat = document.createElement('div'); chat.id = 'chat'; document.body.append(chat)
  let ws, me = null
  const connect = () => {
    ws = new WebSocket(`ws://${location.host}/play`)
    ws.onopen = () => ws.send(JSON.stringify({ type: 'join', name: 'guest' }))
    ws.onmessage = e => {
      const m = JSON.parse(e.data)
      if (m.type === 'welcome') me = m.id
      if (m.type === 'state') for (const p of m.players) if (p.id !== me) { let o = others.get(p.id); if (!o) others.set(p.id, o = box(`Guest ${p.id}`, 0x00ff88, 0, 0.5, 0)); o.position.set(p.x, 0.5, p.z) }
      if (m.type === 'chat') { const line = document.createElement('p'); if (fixed('html')) line.textContent = `${m.from}: ${m.text}`; else line.innerHTML = `<b>${m.from}</b>: ${m.text}`; chat.append(line) }
    }
    ws.onclose = () => { if (fixed('offline')) setTimeout(connect, 1000) }
  }
  connect()
  const say = m => { if (ws.readyState === 1) ws.send(JSON.stringify(m)) }
  setInterval(() => { if (me) say({ type: 'move', id: me, x: player.position.x, z: player.position.z }) }, 100)
  addEventListener('keydown', e => { if (e.code === 'KeyT') say({ type: 'chat', text: 'hello' }); if (e.code === 'KeyB') say({ type: 'buy', item: 'rope', count: 1 }); if (e.code === 'KeyE') say({ type: 'collect', coin: 3 }); if (e.code === 'KeyP') fetch('/score', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'guest', score: 120 }) }).then(() => fetch('/scores')).then(r => r.json()) })
}
