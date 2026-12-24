// The game's clock. In step mode every frame lasts exactly as long as sentinel says, however long it really took.
// So the same route gives the same run twice, and a run at 30 frames per second can be compared with one at 120.
import { note } from './errors.js'
const W = globalThis
export const real = {
  now: performance.now.bind(performance), raf: W.requestAnimationFrame.bind(W),
  setTimeout: W.setTimeout.bind(W), clearTimeout: W.clearTimeout.bind(W),
}
export const clock = { step: 1000 / 60, now: 0, frame: 0, ran: 0, twice: null }
let seed = 0x2f6e2b1, ids = 1e6
const timers = new Map(), waiting = new Map(), twice = { frames: 0, site: '' }

const random = () => { let t = seed += 0x6d2b79f5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const attempt = (f, ...a) => { try { typeof f === 'function' ? f.apply(W, a) : f?.handleEvent?.(...a) } catch (e) { note(e) } }

// Lets promises and queued messages run between two frames.
const door = new MessageChannel(), through = []
door.port1.onmessage = () => through.shift()?.()
export const breathe = () => new Promise(r => { through.push(r); door.port2.postMessage(0) })
export const pause = ms => new Promise(r => real.setTimeout(r, ms))

export function install({ epoch }) {
  const RealDate = W.Date
  RealDate.now = () => Math.floor(epoch + clock.now)
  W.Date = new Proxy(RealDate, { construct: (D, a, to) => Reflect.construct(D, a.length ? a : [epoch + clock.now], to), apply: () => new RealDate(epoch + clock.now).toString() })
  performance.now = () => clock.now
  Math.random = random
  W.requestAnimationFrame = f => {
    // The same function asked for twice before the next frame: the game loop was started twice.
    if (twice.watch && !twice.site) for (const g of waiting.values()) if (g === f) { twice.seen = true; twice.stack ??= new Error().stack }
    waiting.set(++ids, f); return ids
  }
  W.cancelAnimationFrame = id => { waiting.delete(id) }
  const timer = every => (f, ms = 0, ...a) => {
    if (typeof f !== 'function') return real.setTimeout(f, ms)
    const wait = Math.max(1, +ms || 0); timers.set(++ids, { at: clock.now + wait, every: every ? Math.max(wait, 4) : 0, f, a }); return ids
  }
  const clear = id => { timers.delete(Number(id)) || real.clearTimeout(id) }
  W.setTimeout = timer(false); W.setInterval = timer(true); W.clearTimeout = clear; W.clearInterval = clear
  W.requestIdleCallback = f => W.setTimeout(() => f({ didTimeout: false, timeRemaining: () => 8 }), 1)
  W.cancelIdleCallback = clear
}
export function watchLoops() { twice.watch = true }

function runTimers(until) {
  for (let guard = 0; guard < 5000; guard++) {
    let id, next = null
    for (const [k, t] of timers) if (t.at <= until && (!next || t.at < next.at)) { next = t; id = k }
    if (!next) break
    clock.now = Math.max(clock.now, next.at)
    if (next.every) next.at = clock.now + next.every; else timers.delete(id)
    attempt(next.f, ...next.a)
  }
  clock.now = until
}
// The player looks at another window: no frames, and timers run once a second at most, as in a real browser.
export async function away(ms) {
  for (const end = clock.now + ms; clock.now < end;) {
    clock.now = Math.min(end, clock.now + 1000)
    for (const [id, t] of [...timers]) if (t.at <= clock.now) { if (t.every) t.at = clock.now + t.every; else timers.delete(id); attempt(t.f, ...t.a) }
    if (clock.now % 5000 < 1000) await breathe()
  }
}
export async function tick(after) {
  runTimers(clock.now + clock.step)
  const callbacks = [...waiting.values()]; waiting.clear()
  twice.seen = false
  for (const f of callbacks) attempt(f, clock.now)
  if (twice.watch) { twice.frames = twice.seen ? twice.frames + 1 : 0; if (twice.frames > 10) clock.twice = twice.stack }
  after?.()
  clock.frame++; if (callbacks.length) clock.ran++
  await breathe()
  return callbacks.length
}
export const asleep = () => waiting.size === 0
