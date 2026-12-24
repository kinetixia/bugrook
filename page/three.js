// three.js announces its scenes and renderers to developer tools, so nothing has to be added to the game.
import { clock } from './clock.js'
export const three = { version: '', scenes: new Set(), renderers: new Set(), camera: null }
export function install() {
  const hub = globalThis.__THREE_DEVTOOLS__ ??= new EventTarget()
  hub.addEventListener('register', e => { three.version = e.detail.revision })
  hub.addEventListener('observe', e => {
    const o = e.detail
    if (o.isScene) three.scenes.add(o)
    else if (typeof o.render === 'function') {
      three.renderers.add(o)
      const render = o.render
      o.render = function (scene, camera, ...a) { if (scene?.isScene && camera && (!camera.isOrthographicCamera || !three.camera)) { three.camera = camera; three.scenes.add(scene) } return render.call(this, scene, camera, ...a) }
    }
  })
}
export const label = o => {
  if (o === three.camera && !o.name) return 'the camera'
  let n = o; for (let i = 0; n && i < 5; i++, n = n.parent) if (n.name) return n === o ? n.name : `${o.type} in ${n.name}`
  return `${o.type}${o.geometry?.type ? ` (${o.geometry.type})` : ''}`
}
export function each(f) {
  const done = new Set()
  for (const s of three.scenes) s.traverse(o => { if (!done.has(o)) { done.add(o); f(o) } })
  if (three.camera && !done.has(three.camera)) f(three.camera)
}
export function object(name) { let hit = null; each(o => { hit ??= o.name === name || o.uuid === name ? o : null }); return hit }

// Bad numbers: the first frame in which an object gets a position, a turn or a size that is no number.
export const bad = { first: [], frame: -1, count: 0 }
const checked = new WeakMap()
const PARTS = { position: ['x', 'y', 'z'], quaternion: ['_x', '_y', '_z', '_w'], scale: ['x', 'y', 'z'] }
export function findBad() {
  if (bad.frame >= 0 && bad.frame !== clock.frame) return
  each(o => {
    let hit = null
    for (const part in PARTS) for (const k of PARTS[part]) if (!hit && !Number.isFinite(o[part][k])) hit = { part, key: k, value: String(o[part][k]) }
    if (!hit && !o.matrixAutoUpdate && !Number.isFinite(o.matrix.elements[12] + o.matrix.elements[0])) hit = { part: 'matrix', key: 'elements', value: 'NaN' }
    const a = o.geometry?.attributes?.position
    if (!hit && a?.array && checked.get(a) !== a.version && a.count < 200000) { checked.set(a, a.version); const i = a.array.findIndex(v => !Number.isFinite(v)); if (i >= 0) hit = { part: 'geometry', key: `point ${Math.floor(i / (a.itemSize || 3))}`, value: String(a.array[i]) } }
    if (hit) { bad.frame = clock.frame; bad.count++; if (bad.first.length < 5) bad.first.push({ uuid: o.uuid, label: label(o), ...hit }) }
  })
}

// How far every object travelled and turned.
const trips = new Map()
export function measure() {
  if (trips.size > 6000) return
  each(o => {
    const e = o.matrixWorld.elements, q = o.quaternion; let t = trips.get(o)
    const x = o.parent ? e[12] : o.position.x, y = o.parent ? e[13] : o.position.y, z = o.parent ? e[14] : o.position.z
    if (!t) return trips.set(o, { x, y, z, q: [q._x, q._y, q._z, q._w], way: 0, turn: 0 })
    t.way += Math.hypot(x - t.x, y - t.y, z - t.z); t.x = x; t.y = y; t.z = z
    const d = Math.min(1, Math.abs(q._x * t.q[0] + q._y * t.q[1] + q._z * t.q[2] + q._w * t.q[3])); if (d < 1) t.turn += 2 * Math.acos(d); t.q = [q._x, q._y, q._z, q._w]
  })
}
export const forget = () => trips.clear()
export function travels() {
  const all = [...trips].map(([o, t]) => ({ uuid: o.uuid, label: label(o), way: t.way, turn: t.turn, at: [t.x, t.y, t.z], parent: o.parent?.uuid ?? "" }))
  return all.filter(t => t.way > 0.01 || t.turn > 0.01).sort((a, b) => b.way - a.way).slice(0, 1500)
}
export function size() { let r = 1; each(o => { if (o.isMesh) { const e = o.matrixWorld.elements, d = Math.hypot(e[12], e[13], e[14]); if (Number.isFinite(d)) r = Math.max(r, d) } }); return r }
// Is the picture stretched?
export function shape(canvas) {
  const c = three.camera; if (!c?.isPerspectiveCamera || !canvas?.clientHeight) return null
  return { camera: c.aspect, canvas: canvas.clientWidth / canvas.clientHeight, w: canvas.clientWidth, h: canvas.clientHeight, window: [innerWidth, innerHeight] }
}
