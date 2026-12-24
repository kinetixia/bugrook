// Sees what the game and its server say to each other, and can say something else in the player's name.
import { real } from './clock.js'
export const net = { sockets: [], requests: [], hits: [] }
const pack = d => typeof d === 'string' ? d : { b64: btoa(Array.from(new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)), c => String.fromCharCode(c)).join('')) }
const unpack = d => typeof d === 'string' ? d : Uint8Array.from(atob(d.b64), c => c.charCodeAt(0))
const sends = new WeakMap(), tools = /vite-hmr|vite-ping/
export function install() {
  const Real = globalThis.WebSocket
  if (Real) globalThis.WebSocket = new Proxy(Real, {
    construct(T, a, to) {
      const ws = Reflect.construct(T, a, to)
      if (tools.test(String(a[1] ?? ''))) return ws
      const s = { ws, url: ws.url, protocol: String(a[1] ?? ''), log: [], opened: 0, closed: null, born: real.now() }
      net.sockets.push(s)
      const send = ws.send, push = (dir, data) => { if (s.log.length < 20000) s.log.push([dir, Math.round(real.now()), data]) }
      sends.set(ws, d => send.call(ws, d))
      ws.send = function (d) { try { if (d instanceof Blob) d.arrayBuffer().then(b => push('out', pack(b))); else push('out', pack(d)) } catch {} return send.call(this, d) }
      ws.addEventListener('open', () => { s.opened = real.now() })
      ws.addEventListener('close', e => { s.closed = { at: real.now(), code: e.code, reason: e.reason } })
      ws.addEventListener('message', e => { if (e.data instanceof Blob) e.data.arrayBuffer().then(b => push('in', pack(b))); else push('in', pack(e.data)) })
      return ws
    },
  })
  const fetch = globalThis.fetch
  net.fetch = fetch.bind(globalThis)
  const keep = (method, url, headers, body, status) => { if (net.requests.length < 2000 && typeof body !== 'object') net.requests.push({ method, url: new URL(url, location.href).href, headers, body: body ?? null, status, at: Math.round(real.now()) }) }
  globalThis.fetch = async function (input, init) {
    const r = input instanceof Request ? input : null, method = (init?.method ?? r?.method ?? 'GET').toUpperCase()
    const headers = Object.fromEntries(new Headers(init?.headers ?? r?.headers ?? {})); let body = init?.body
    if (body === undefined && r && method !== 'GET' && method !== 'HEAD') body = await r.clone().text().catch(() => null)
    if (body instanceof URLSearchParams) { body = String(body); headers['content-type'] ??= 'application/x-www-form-urlencoded' }
    const a = await fetch.apply(this ?? globalThis, arguments)
    try { keep(method, r?.url ?? String(input), headers, body, a.status) } catch {}
    return a
  }
  const { open, send, setRequestHeader } = XMLHttpRequest.prototype, info = new WeakMap()
  XMLHttpRequest.prototype.open = function (m, u, ...a) { info.set(this, { m: String(m).toUpperCase(), u, h: {} }); return open.call(this, m, u, ...a.length ? a : [true]) }
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { const i = info.get(this); if (i) i.h[k.toLowerCase()] = v; return setRequestHeader.call(this, k, v) }
  XMLHttpRequest.prototype.send = function (b) { const i = info.get(this); if (i) this.addEventListener('loadend', () => { try { keep(i.m, i.u, i.h, b, this.status) } catch {} }); return send.call(this, b) }
  Object.defineProperty(globalThis, '__sentinelHit', { value: id => { net.hits.push(String(id)) } })
}
export const say = (i, data) => { const s = net.sockets[i]; if (!s || s.ws.readyState !== 1) return false; sends.get(s.ws)(unpack(data)); return true }
export const drop = () => { for (const s of net.sockets) if (s.ws.readyState < 2) s.ws.close() }
// New lines of the conversation since the last call.
export function news() { return net.sockets.map((s, i) => ({ i, url: s.url, protocol: s.protocol, open: s.ws.readyState === 1, closed: s.closed, log: s.log.splice(0) })) }
export async function request({ method, url, headers = {}, body, bare }) {
  try { const r = await net.fetch(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body, credentials: bare ? 'omit' : 'same-origin', cache: 'no-store' }); return { status: r.status, text: (await r.text()).slice(0, 200000) } } catch (e) { return { status: 0, text: String(e) } }
}
