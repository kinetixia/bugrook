// Knows the canvases of the game and can leave the drawing out, which makes runs fast that are not about the picture.
export const gl = { blind: false, draws: 0, contexts: new Set() }
const canvases = new Set()
export function install() {
  for (const C of [globalThis.HTMLCanvasElement, globalThis.OffscreenCanvas]) {
    if (!C) continue
    const get = C.prototype.getContext
    C.prototype.getContext = function (kind, ...a) { const c = get.call(this, kind, ...a); if (c) { canvases.add(this); if (/webgl/.test(kind)) gl.contexts.add(c) } return c }
  }
  for (const P of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) for (const n of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
    const f = P?.prototype[n]
    if (f) P.prototype[n] = function (...a) { gl.draws++; if (!gl.blind) return f.apply(this, a) }
  }
}
export const main = () => [...canvases].filter(c => c.isConnected && c.width * c.height > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0]
// A tiny copy of the picture. Must be taken in the same task that drew it.
export function thumb() {
  const c = main(); if (!c) return null
  const s = document.createElement('canvas'); s.width = 32; s.height = 18
  const x = s.getContext('2d', { willReadFrequently: true }); canvases.delete(s)
  try { x.drawImage(c, 0, 0, 32, 18); const d = x.getImageData(0, 0, 32, 18).data; let low = 255, high = 0; for (let i = 0; i < d.length; i += 4) { const v = d[i + 3] ? (d[i] + d[i + 1] + d[i + 2]) / 3 : 0; low = Math.min(low, v); high = Math.max(high, v) } return { low, high, flat: high - low < 3 } } catch { return null }
}
