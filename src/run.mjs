// Opens the game in a clean tab, waits until it has loaded, and plays the route.
import { readFileSync } from 'node:fs'
import PAGE from 'sentinel-page'
export const sleep = ms => new Promise(r => setTimeout(r, ms))
const KEYS = { Space: [' ', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], Tab: ['Tab', 9], ShiftLeft: ['Shift', 16], ControlLeft: ['Control', 17], AltLeft: ['Alt', 18], ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40] }
const key = code => { const k = KEYS[code] ?? (/^Key[A-Z]$/.test(code) ? [code[3].toLowerCase(), code.charCodeAt(3)] : /^Digit\d$/.test(code) ? [code[5], code.charCodeAt(5)] : null); if (!k) throw new Error(`Unknown key ${code} in the route. Use names like KeyW, Digit1, ArrowUp, Space, Enter.`); return { code, key: k[0], windowsVirtualKeyCode: k[1], ...(k[0].length === 1 ? { text: k[0] } : {}) } }

export function readRoute(file) {
  if (!file) return { seconds: 8, steps: [], ready: '' }
  let r; try { r = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { throw new Error(`${file}: ${e.message}`) }
  const steps = []
  for (const s of r.steps ?? []) {
    if (!(s.at >= 0)) throw new Error(`${file}: every step needs "at" in seconds: ${JSON.stringify(s)}`)
    if (s.hold) { for (const k of [].concat(s.hold)) { key(k); steps.push({ at: s.at, down: k }, { at: s.at + (s.for ?? 0.1), up: k }) } }
    else if (s.click || s.move || s.look || s.run || s.press || s.type !== undefined) { if (s.press) key(s.press); steps.push(s) }
    else throw new Error(`${file}: a step is one of hold, press, type, click, move, look, run: ${JSON.stringify(s)}`)
  }
  steps.sort((a, b) => a.at - b.at)
  const seconds = r.seconds ?? Math.max(8, (steps.at(-1)?.at ?? 0) + 2)
  if (!(seconds > 0 && seconds <= 120)) throw new Error(`${file}: "seconds" must be between 1 and 120`)
  return { seconds, steps, ready: r.ready ?? '' }
}
export async function act(tab, s) {
  const mouse = (type, [x, y], o = {}) => tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...o })
  if (s.down) await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key(s.down) })
  if (s.up) await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key(s.up), text: undefined })
  if (s.press) { await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key(s.press) }); await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key(s.press), text: undefined }) }
  if (s.type !== undefined) await tab.send('Input.insertText', { text: String(s.type) })
  if (s.move) await mouse('mouseMoved', s.move, { button: 'none' })
  if (s.click) { await mouse('mouseMoved', s.click, { button: 'none' }); await mouse('mousePressed', s.click, { clickCount: 1 }); await mouse('mouseReleased', s.click, { clickCount: 1 }) }
  if (s.look) await tab.run(`__sentinel.look(${+s.look[0]}, ${+s.look[1]})`)
  if (s.run) await tab.run(`(async () => { ${s.run} })()`)
}
export class NeverReady extends Error {}

// view: window size. config: what the page part does (see page/index.js). gone: addresses that answer 404.
export async function open(browser, { url, route, view = {}, config = {}, gone = null, patience = 60000, keepText = false }) {
  const tab = await browser.tab(), net = new Map(); let lastNet = Date.now(), started = 0
  const mode = config.mode ?? 'step', fps = config.fps ?? 60
  tab.on('Network.requestWillBeSent', p => { if (/^(data|blob):/.test(p.request.url) || p.type === 'EventSource' || p.type === 'Ping') return; started++; lastNet = Date.now(); net.set(p.requestId, { id: p.requestId, method: p.request.method, url: p.request.url, type: p.type, since: Date.now() }) })
  tab.on('Network.responseReceived', p => { const r = net.get(p.requestId); if (r) Object.assign(r, { status: p.response.status, mime: p.response.mimeType, cookie: Object.keys(p.response.headers).some(k => /^set-cookie$/i.test(k)) }) })
  const over = failed => p => { const r = net.get(p.requestId); if (r) { r.done = true; if (failed && !p.canceled) r.failed = p.errorText; lastNet = Date.now() } }
  tab.on('Network.loadingFinished', over(false)); tab.on('Network.loadingFailed', over(true))
  tab.on('Page.javascriptDialogOpening', () => tab.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}))
  tab.on('Fetch.requestPaused', (p, session) => tab.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 404, body: '' }, session).catch(() => {}))
  tab.on('Target.attachedToTarget', p => { tab.adopt(p.sessionId); tab.send('Runtime.runIfWaitingForDebugger', {}, p.sessionId).catch(() => {}) })
  const v = { width: 960, height: 540, ...view }
  const size = (w, h) => tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
  await Promise.all([
    tab.send('Page.enable'), tab.send('Runtime.enable'), tab.send('Network.enable', keepText ? {} : { maxTotalBufferSize: 1e6, maxResourceBufferSize: 5e5 }), tab.send('Network.setBypassServiceWorker', { bypass: true }), tab.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }),
    size(v.width, v.height), tab.send('Emulation.setFocusEmulationEnabled', { enabled: true }),
    gone && tab.send('Fetch.enable', { patterns: gone.map(g => ({ urlPattern: g.replace(/[\\*?]/g, '\\$&') })) }),
    tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `globalThis.__sentinelConfig=${JSON.stringify({ mode, epoch: 1.75e12, ...config })};\n${PAGE}\ndelete globalThis.__sentinelConfig;\n//# sourceURL=sentinel://page` }),
  ])
  const t0 = Date.now(), nav = await tab.send('Page.navigate', { url }); if (nav.errorText) throw new Error(`Could not open ${url}: ${nav.errorText}`)
  const quiet = () => Date.now() - lastNet > 40 && ![...net.values()].some(r => !r.done && Date.now() - r.since < 15000)
  const run = { tab, net, size, loadFrames: 0, url }
  const alive = async () => { for (let i = 0; i < 400; i++) { if (await tab.run('!!globalThis.__sentinel && document.readyState !== "loading"').catch(() => false)) return; await sleep(50) } throw new NeverReady('The page never finished opening') }

  // Loading: frames only move on while no file is on its way, so every run loads in the same order.
  run.ready = async () => {
    await alive()
    let good = 0, seen = started, told = !route.ready
    for (const end = Date.now() + patience; ;) {
      if (Date.now() > end || run.loadFrames > 3600) throw new NeverReady(route.ready && !told ? `The "ready" condition of the route never came true: ${route.ready}` : 'The game never drew a frame. If it needs a click to start, put the click into the route and a "ready" condition that is true before it.')
      if (!told) told = await tab.run(`!!(${route.ready})`).catch(() => false)
      if (mode === 'live') { if (told && Date.now() - lastNet > 300 && await tab.run('document.readyState === "complete"')) return; await sleep(50); continue }
      if (!quiet()) { await sleep(10); continue }
      const f = await tab.run('__sentinel.play(1)'); run.loadFrames++
      if (started !== seen) { good = 0; seen = started } else if (told && f.ran) good++
      if (good >= 20) break
    }
    await tab.run('__sentinel.start()')
  }
  const total = Math.round(route.seconds * fps); let at = 0, step = 0
  run.length = total; run.at = () => at; run.took = () => Date.now() - t0
  run.play = async (to = total) => {
    while (at < to) {
      while (step < route.steps.length && Math.round(route.steps[step].at * fps) <= at) await act(tab, route.steps[step++])
      const n = Math.min(step < route.steps.length ? Math.round(route.steps[step].at * fps) : Infinity, to, at + 60) - at
      await tab.run(`__sentinel.play(${n})`); at += n
    }
  }
  run.more = async n => { for (let i = 0; i < n; i += 60) await tab.run(`__sentinel.play(${Math.min(60, n - i)})`) }
  run.playLive = async () => { const t = Date.now(); for (const s of route.steps) { const w = s.at * 1000 - (Date.now() - t); if (w > 0) await sleep(w); await act(tab, s) } await sleep(Math.max(0, route.seconds * 1000 - (Date.now() - t))) }
  run.picture = async () => { await tab.run('__sentinel.settle()'); return Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64') }
  run.facts = () => tab.run('__sentinel.facts()')
  run.close = () => tab.close()
  return run
}
