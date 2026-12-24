import * as clock from './clock.js'
import * as errors from './errors.js'
import * as gl from './gl.js'
import * as net from './net.js'
import * as three from './three.js'
import * as trap from './trap.js'
import * as wait from './wait.js'

const config = globalThis.__sentinelConfig
if (config && globalThis.top === globalThis) {
  const step = config.mode === 'step'
  errors.install(); net.install()
  if (step) { clock.install(config); wait.install() }
  lockPointer(); gl.install(); three.install()
  if (config.fps) clock.clock.step = 1000 / config.fps
  gl.gl.blind = !!config.blind
  for (const [k, v] of Object.entries(config.storage ?? {})) try { localStorage.setItem(k, v) } catch {}
  let watching = config.trap ? { find: () => { const o = three.object(config.trap.uuid) ?? three.object(config.trap.label) ?? (config.trap.label === 'the camera' ? three.three.camera : null); return o?.[config.trap.part] ?? null }, keys: config.trap.keys, test: config.trap.any ? null : v => !Number.isFinite(v), frame: () => clock.clock.frame } : null
  let playing = false, picture = null
  const api = {
    async play(n) {
      let ran = 0
      for (let i = 0; i < n; i++) {
        await wait.settled(); if (watching) trap.watch(watching)
        const last = i === n - 1
        ran += await clock.tick(() => { if (last) picture = gl.thumb() }) ? 1 : 0
        if (config.checks !== false) three.findBad()
        if (playing) three.measure()
      }
      return { ran, draws: gl.gl.draws, frame: clock.clock.frame, asleep: clock.asleep() }
    },
    start() { playing = true; clock.watchLoops(); three.forget() },
    forget: three.forget,
    who(find, key, test) { watching = { find, keys: [key], test, frame: () => clock.clock.frame }; trap.watch(watching) },
    object: three.object, get camera() { return three.three.camera }, get scene() { return [...three.three.scenes][0] },
    look: (x, y) => { const to = document.pointerLockElement ?? document.querySelector('canvas') ?? document.body; to.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: x, movementY: y, view: window })) },
    async away(ms) { hide(true); await clock.away(ms); hide(false) },
    blur() { hide(true); hide(false) },
    lose() { let n = 0; for (const c of gl.gl.contexts) { const x = c.getExtension('WEBGL_lose_context'); if (x && !c.isContextLost()) { x.loseContext(); lost.push(x); n++ } } return n },
    restore() { for (const x of lost.splice(0)) x.restoreContext() },
    blind(on) { gl.gl.blind = on },
    async settle() { await new Promise(r => clock.real.raf(() => clock.real.raf(r))) },
    say: net.say, drop: net.drop, news: net.news, request: net.request,
    talk: () => ({ requests: net.net.requests, hits: net.net.hits.splice(0) }),
    places: () => { const out = []; three.each(o => { if (o.children.length < 200) out.push(o.position.x, o.position.y, o.position.z) }); return out.slice(0, 30000) },
    sockets: () => net.net.sockets.map(s => ({ url: s.url, open: s.ws.readyState === 1, code: s.closed?.code })),
    storage() { const out = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out[k] = localStorage.getItem(k) } } catch {} return out },
    facts: () => ({ errors: errors.errors, logs: [...errors.logs.values()], bad: three.bad, twice: clock.clock.twice, frame: clock.clock.frame, asleep: step && clock.asleep(), travels: three.travels(), size: three.size(), shape: three.shape(gl.main()), picture, webgl: gl.gl.contexts.size, version: three.three.version, objects: (() => { let n = 0; three.each(() => n++); return n })(), trap: { ...trap.caught, first: String(trap.caught.first), last: String(trap.caught.last), writers: [...trap.caught.writers.values()].sort((a, b) => b.times - a.times) }, iframe: !gl.main() && document.querySelector('iframe')?.src || '' }),
  }
  const lost = []
  Object.defineProperty(globalThis, '__sentinel', { value: api, enumerable: false })
}

function hide(on) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => on ? 'hidden' : 'visible' })
  if (on) { globalThis.dispatchEvent(new FocusEvent('blur')); document.dispatchEvent(new Event('visibilitychange', { bubbles: true })) } else { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); globalThis.dispatchEvent(new FocusEvent('focus')) }
}
// Games that hold the mouse get a stand-in, so that the same mouse moves work in every run.
function lockPointer() {
  let held = null
  const tell = () => document.dispatchEvent(new Event('pointerlockchange'))
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => held })
  Element.prototype.requestPointerLock = function () { held = this; tell(); return Promise.resolve() }
  Document.prototype.exitPointerLock = function () { held = null; tell() }
}
