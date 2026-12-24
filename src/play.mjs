// Plays the game once in peace, then once with every kind of trouble a real player brings, and tells what broke.
import { createHash } from 'node:crypto'
import { open, act, NeverReady, sleep } from './run.mjs'

const plain = m => m.replace(/https?:\/\/[^\s"')]+/g, 'URL').replace(/-?\d+(\.\d+)?/g, '#').slice(0, 160)
const idOf = (...p) => createHash('sha256').update(p.join('|')).digest('hex').slice(0, 6)
const round = v => Math.abs(v) >= 100 ? Math.round(v) : +v.toFixed(2)
const LEVEL = { broken: 0, wrong: 1, note: 2 }

// Plays and gives the page's own report. Never fails on a game that does not start, that is a result too.
async function session(ctx, config = {}, more = {}, work = r => r.play()) {
  const r = await open(ctx.browser, { url: ctx.url, route: more.route ?? ctx.route, view: ctx.view, config: { blind: true, ...config }, gone: more.gone, patience: ctx.patience })
  try {
    let never = ''; try { await r.ready(); const extra = await work(r); return { ...await r.facts(), extra, never, sent: r.net } } catch (e) { if (!(e instanceof NeverReady)) throw e; never = e.message }
    return { ...await r.facts().catch(() => ({ errors: [], logs: [], bad: { first: [], count: 0 }, travels: [] })), never, sent: r.net }
  } finally { await r.close() }
}

// Problems that any run can show.
function common(ctx, f, trial, when) {
  const out = [], known = ctx.known ?? new Set(), alive = !f.never
  const frozen = alive && f.asleep && !ctx.calmAsleep
  for (const e of f.errors) {
    const sig = `error ${plain(e.message)}`; if (known.has(sig)) continue
    const minor = e.kind === 'promise' && alive && !frozen
    out.push({ sig, level: minor ? 'wrong' : 'broken', title: e.message, stack: e.stack, detail: [`${e.kind === 'promise' ? 'A promise failed and nobody handled it' : 'Error'} ${when}, frame ${e.frame}${e.times > 1 ? `, ${e.times} times` : ''}.`, ...(frozen ? ['The game loop stopped. The player sees a frozen picture.'] : [])] })
  }
  if (frozen && !f.errors.length && !known.has('frozen')) out.push({ sig: 'frozen', level: 'broken', title: 'The game loop stops', detail: [`No new frame is asked for ${when}. No error was thrown.`] })
  for (const b of f.bad.first.slice(0, 1)) { const sig = `bad ${b.label} ${b.part}`; if (!known.has(sig)) out.push({ sig, level: 'broken', title: `${b.label}: ${b.part}${b.part === 'geometry' ? ` (${b.key})` : '.' + b.key.replace('_', '')} becomes ${b.value}`, bad: b, detail: [`First bad number in the scene ${when}, frame ${f.bad.frame}${f.bad.count > 1 ? `, together with ${f.bad.count - 1} more objects` : ''}. Whatever has such a ${b.part} disappears.`] }) }
  if (f.twice && !known.has('twice')) out.push({ sig: 'twice', level: 'wrong', title: 'The game loop runs more than once per frame', stack: f.twice, detail: ['It was started again without stopping the first one, so everything moves at a multiple of its speed.'] })
  for (const p of out) p.trial = trial
  return out
}

export const TRIALS = {
  // Nothing special. Errors here meet every player.
  calm: {
    say: 'a calm run',
    go: (ctx, a, c) => session(ctx, { ...c, blind: !!c.trap }, {}, async r => { await r.play(); return { png: (await r.picture()).toString('base64') } }),
    judge(ctx, a, f) {
      if (f.never) return [{ sig: 'never', level: 'broken', title: 'The game does not start', detail: [f.never], trial: { name: 'calm' } }, ...common(ctx, f, { name: 'calm' }, 'while loading')]
      const out = common(ctx, f, { name: 'calm' }, 'during normal play')
      for (const r of f.sent.values()) if ((r.status >= 400 || r.failed) && !/favicon|\.map(\?|$)|apple-touch/.test(r.url)) out.push({ sig: `lost ${new URL(r.url).pathname}`, level: 'wrong', title: `${new URL(r.url).pathname} does not load`, detail: [`${r.method} ${r.url.slice(0, 200)}: ${r.status ?? r.failed}`], trial: { name: 'calm' } })
      const s = f.shape; if (s && Math.abs(s.camera / s.canvas - 1) > 0.03) out.push(stretched(s, 'from the start', { name: 'calm' }))
      if (f.picture?.flat && f.webgl) out.push({ sig: 'flat', level: 'note', title: 'The picture has one single colour at the end of the route', detail: ['Look at .sentinel/view.png. The route may not reach the game, or nothing is drawn.'], trial: { name: 'calm' } })
      for (const l of f.logs) if (!/^\[vite\]|download the react devtools/i.test(l.message)) out.push({ sig: `log ${plain(l.message)}`, level: 'note', title: `console.${l.level}: ${l.message.slice(0, 200)}`, detail: l.times > 1 ? [`${l.times} times.`] : [], stack: l.stack, trial: { name: 'calm' } })
      return out
    },
  },
  // The same route on a slow and on a fast screen. Things must cover the same way.
  speed: {
    say: 'screens with 30 and 120 frames per second',
    async go(ctx, a, c) { const slow = await session(ctx, { ...c, fps: 30 }), fast = await session(ctx, { ...c, fps: 120 }); return { ...fast, slow, errors: [...slow.errors, ...fast.errors], bad: slow.bad.count ? slow.bad : fast.bad, never: slow.never || fast.never } },
    judge(ctx, a, f) {
      const trial = { name: 'speed' }, out = common(ctx, f, trial, 'at another frame rate'), hits = new Map()
      const by = l => new Map(l.map(t => [t.uuid, t])), slow = by(f.slow.travels), fast = by(f.travels), again = by(ctx.again.travels)
      for (const t of ctx.calm.travels) {
        const s = slow.get(t.uuid), q = fast.get(t.uuid), n = again.get(t.uuid)
        for (const what of ['way', 'turn']) {
          const base = t[what]; if (!(base > (what === 'way' ? 0.5 : 0.3)) || !n || Math.abs(n[what] / base - 1) > 0.02) continue
          const lo = (s?.[what] ?? 0) / base, hi = (q?.[what] ?? 0) / base
          const full = lo > 0.4 && lo < 0.6 && hi > 1.7 && hi < 2.3, part = lo < 0.85 && hi > 1.15 || lo > 1.15 && hi < 0.85
          if (full || part) hits.set(`${t.uuid} ${what}`, { t, what, lo, hi, full })
        }
      }
      for (const h of hits.values()) {
        if (hits.has(`${h.t.parent} ${h.what}`)) continue
        const old = out.find(o => o.group === `${h.what} ${h.full}`); if (old) { old.names.push(h.t.label); continue }
        out.push({ sig: `speed ${h.t.label} ${h.what}`, group: `${h.what} ${h.full}`, names: [h.t.label], level: h.full ? 'wrong' : 'note', trial, watch: { uuid: h.t.uuid, label: h.t.label, part: h.what === 'way' ? 'position' : 'quaternion' },
          title: h.full ? `${h.t.label} ${h.what === 'way' ? 'moves' : 'turns'} per frame, not per second` : `${h.t.label} ${h.what === 'way' ? 'moves' : 'turns'} differently on fast and slow screens`,
          detail: [`The same route: ${Math.round(h.lo * 100)}% of the ${h.what === 'way' ? 'way' : 'turn'} at 30 FPS, 100% at 60, ${Math.round(h.hi * 100)}% at 120.`] })
      }
      for (const o of out) if (o.names?.length > 1) o.detail.push(`Also: ${[...new Set(o.names.slice(1))].slice(0, 6).join(', ')}${o.names.length > 7 ? ` and ${o.names.length - 7} more` : ''}.`)
      return out
    },
  },
  // The player answers a message and comes back a minute later.
  away: {
    say: 'a minute in another window',
    go: (ctx, a, c) => session(ctx, c, {}, async r => { await r.play(Math.floor(r.length / 2)); await r.tab.run('__sentinel.away(60000)'); await r.play(); await r.more(60) }),
    judge(ctx, a, f) {
      const trial = { name: 'away' }, out = common(ctx, f, trial, 'after a minute in another window'); if (f.never) return out
      const calm = new Map(ctx.calm.travels.map(t => [t.uuid, t])), far = 3 * ctx.calm.size + 50
      const lost = f.travels.filter(t => { const c = calm.get(t.uuid); return c && Math.hypot(...t.at.map((v, i) => v - c.at[i])) > far })
      if (lost.length) { const t = lost.find(x => !lost.some(y => y.uuid === x.parent)) ?? lost[0], c = calm.get(t.uuid); out.push({ sig: 'thrown', level: 'broken', title: `${t.label} is thrown out of the world`, watch: { uuid: t.uuid, label: t.label, part: 'position' }, trial, detail: [`After a minute in another window it is at ${t.at.map(round).join(', ')} instead of around ${c.at.map(round).join(', ')}${lost.length > 1 ? `, with ${lost.length - 1} more objects` : ''}. The game takes the whole pause as one step. Limit the time of a frame, for example to 0.1 s.`] }) }
      return out
    },
  },
  // Windows never tell the game about a key that is let go in another window.
  stuck: {
    say: 'leaving the window with a key held down',
    when: ctx => ctx.route.steps.some(s => s.down),
    async go(ctx, a, c) {
      const first = ctx.route.steps.find(s => s.down), route = { ...ctx.route, steps: ctx.route.steps.filter(s => s.at <= first.at && !s.up) }
      const go = up => session(ctx, c, { route }, async r => {
        await r.play(Math.min(r.length, Math.round((first.at + 0.5) * 60))); if (up) for (const s of route.steps) if (s.down) await act(r.tab, { up: s.down })
        await r.tab.run('__sentinel.blur()'); await r.more(120); await r.tab.run('__sentinel.forget()'); await r.more(60)
      })
      const free = await go(true); return { ...await go(false), free, key: first.down }
    },
    judge(ctx, a, f) {
      const trial = { name: 'stuck' }, out = common(ctx, f, trial, 'after leaving the window with a key held down'); if (f.never) return out
      const free = new Map(f.free.travels.map(t => [t.uuid, t.way]))
      const hit = f.travels.filter(t => t.way > 0.2 && (free.get(t.uuid) ?? 0) < t.way * 0.2)
      if (hit.length) { const t = hit.find(x => !hit.some(y => y.uuid === x.parent)) ?? hit[0]; out.push({ sig: 'stuck', level: 'wrong', title: `A held key stays down when the player leaves the window`, trial, detail: [`${f.key} was held, the window lost focus, the key was let go elsewhere. ${t.label} keeps moving on its own. Forget all held keys on "blur".`] }) }
      return out
    },
  },
  // A phone turned around, or a window made smaller.
  resize: {
    say: 'a window that changes its size',
    go: (ctx, a, c) => session(ctx, c, {}, async r => { await r.play(Math.floor(r.length / 3)); const before = (await r.facts()).shape; await r.size(420, 860); await sleep(150); await r.more(30); const after = (await r.facts()).shape; await r.size(ctx.view?.width ?? 960, ctx.view?.height ?? 540); await sleep(150); await r.play(); return { before, after } }),
    judge(ctx, a, f) {
      const trial = { name: 'resize' }, out = common(ctx, f, trial, 'after the window changed its size'), { before, after } = f.extra ?? {}; if (!before || !after) return out
      const fills = s => s.w >= s.window[0] * 0.98 && s.h >= s.window[1] * 0.98
      if (fills(before) && (!fills(after) || after.w > after.window[0] * 1.02 || after.h > after.window[1] * 1.02)) out.push({ sig: 'size', level: 'wrong', title: 'The picture does not follow the window', trial, detail: [`The window changed to ${after.window.join(' x ')}, the canvas stayed at ${after.w} x ${after.h}.`] })
      else if (Math.abs(before.camera / before.canvas - 1) < 0.03 && Math.abs(after.camera / after.canvas - 1) > 0.03) out.push(stretched(after, 'after the window changed its size', trial))
      return out
    },
  },
  // The graphics card is taken away for a moment. Phones do that whenever the game was in the background.
  graphics: {
    say: 'a graphics card that is gone for a moment',
    when: ctx => ctx.calm.webgl > 0 && !ctx.calm.picture?.flat,
    go: (ctx, a, c) => session(ctx, { ...c, blind: false }, {}, async r => { await r.play(Math.min(r.length, 60)); await r.tab.run('__sentinel.lose()'); await sleep(100); await r.more(20); await r.tab.run('__sentinel.restore()'); await sleep(200); await r.more(40) }),
    judge(ctx, a, f) {
      const trial = { name: 'graphics' }, out = common(ctx, f, trial, 'after the graphics card was gone for a moment')
      if (!f.never && !f.errors.length && f.picture?.flat) out.push({ sig: 'black', level: 'broken', title: 'The picture never comes back after the graphics card was gone', trial, detail: ['Phones take it away when the game is in the background. Listen to "webglcontextrestored" and build the picture again, or reload.'] })
      return out
    },
  },
  // One file does not arrive.
  missing: {
    say: 'files that do not arrive',
    each(ctx) {
      const kinds = {}, own = [...ctx.calm.sent.values()].filter(r => r.method === 'GET' && r.status === 200 && !/^(Document|Script|Stylesheet|WebSocket|Manifest)$/.test(r.type) && !/\.(m?js|ts|css|map)(\?|$)|favicon|\/@/.test(r.url))
      return own.filter(r => { const e = new URL(r.url).pathname.split('.').pop(); return (kinds[e] = (kinds[e] ?? 0) + 1) <= 2 }).slice(0, 6).map(r => ({ url: r.url.replace(ctx.url, '') }))
    },
    go: (ctx, a, c) => session({ ...ctx, patience: Math.min(ctx.patience, 15000) }, c, { gone: [new URL(a.url, ctx.url).href] }),
    judge(ctx, a, f) {
      const name = a.url.split('?')[0].split('/').pop(), trial = { name: 'missing', args: a }
      if (f.never) return [{ sig: `never ${name}`, level: 'broken', title: `Without ${name} the game never starts`, trial, detail: ['One lost file on a weak connection is enough. The player sees no explanation. Handle the failure: try again, use a stand-in or say what happened.'], stack: f.errors[0]?.stack }]
      return common(ctx, f, trial, `when ${name} does not arrive`).map(p => ({ ...p, title: `${name} missing: ${p.title}`, sig: `${name} ${p.sig}` }))
    },
  },
  // A save from an older version, or one that was cut off.
  save: {
    say: 'damaged saved data',
    each: ctx => Object.entries(ctx.storage ?? {}).slice(0, 5).flatMap(([key, v]) => { let json = false; try { json = typeof JSON.parse(v) === 'object' } catch {} return (json ? [v.slice(0, Math.ceil(v.length / 2)), 'null', '{}'] : ['', 'undefined']).map((bad, i) => ({ key, bad: json ? ['cut in half', 'null', '{}'][i] : ['empty', 'undefined'][i], half: json && !i })) }),
    go: (ctx, a, c) => session({ ...ctx, patience: Math.min(ctx.patience, 15000) }, { ...c, storage: { [a.key]: a.half ? cut(ctx.storage[a.key]) : a.bad === 'empty' ? '' : a.bad } }),
    judge(ctx, a, f) {
      const trial = { name: 'save', args: a }, found = common(ctx, f, trial, `with "${a.key}" ${a.bad === 'cut in half' || a.bad === 'empty' ? a.bad : `set to ${a.bad}`}`)
      if (!f.never && !found.length) return []
      const top = found[0]
      return [{ sig: `save ${a.key} ${a.bad}`, group: `save ${a.key}`, level: f.never || f.asleep ? 'broken' : top.level, trial, stack: top?.stack, bad: top?.bad, title: f.never || f.asleep ? `With damaged saved data in "${a.key}" the game never starts again` : `Damaged saved data in "${a.key}" breaks the game`, detail: [`Saved value ${a.bad}: ${top?.title ?? f.never}`, 'It stays broken on every visit until the player clears the browser data.'] }]
    },
  },
  // The connection to the server breaks off.
  offline: {
    say: 'a connection that breaks off',
    when: ctx => ctx.sockets?.length > 0,
    go: (ctx, a, c) => session(ctx, c, {}, async r => { await r.play(Math.floor(r.length / 2)); const n = (await r.tab.run('__sentinel.sockets()')).length; await r.tab.run('__sentinel.drop()'); await sleep(100); for (let i = 0; i < 12; i++) { await r.more(60); await sleep(60) } const s = await r.tab.run('__sentinel.sockets()'); return { back: s.length > n && s.slice(n).some(x => x.open) } }),
    judge(ctx, a, f) {
      const trial = { name: 'offline' }, out = common(ctx, f, trial, 'after the connection broke off')
      if (!f.never && !f.extra?.back) out.push({ sig: 'offline', level: 'wrong', title: 'After a broken connection the game never connects again', trial, detail: ['12 seconds of game time passed without a new connection. The player walks around alone and nothing counts.'] })
      return out
    },
  },
  // Somebody hits every key and clicks everywhere.
  mash: {
    say: 'wild keys and clicks',
    each: () => [1, 2, 3].map(seed => ({ seed })),
    go: (ctx, a, c) => session(ctx, c, { route: a.steps ? { ...ctx.route, steps: a.steps, seconds: a.seconds } : wild(ctx, a.seed) }),
    judge: (ctx, a, f) => common(ctx, f, { name: 'mash', args: a }, 'while keys were hit wildly'),
  },
}
const cut = v => v.slice(0, Math.ceil(v.length / 2))
const stretched = (s, when, trial) => ({ sig: 'stretched', level: 'wrong', title: `The picture is stretched ${when}`, trial, detail: [`The camera thinks the picture is ${s.camera.toFixed(2)} times as wide as high, the canvas is ${s.canvas.toFixed(2)}. Set camera.aspect and call updateProjectionMatrix() when the size changes.`] })

function wild(ctx, seed) {
  let s = seed * 7919; const rnd = () => ((s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296, pick = l => l[Math.floor(rnd() * l.length)]
  const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'KeyE', 'KeyF', 'KeyR', 'KeyQ', 'KeyC', 'Escape', 'Enter', 'Tab', 'Digit1', 'Digit2', 'ArrowUp', 'ArrowLeft', ...ctx.route.steps.flatMap(x => x.down ?? x.press ?? [])], w = ctx.view?.width ?? 960, h = ctx.view?.height ?? 540
  // The start of the route stays, it may press the start button.
  const lead = ctx.route.steps.filter(x => x.at < 0.5 && !x.down && !x.up), steps = [...lead]
  for (let t = 0.6; t < 9; t += 0.05 + rnd() * 0.25) { const k = pick(keys); if (rnd() < 0.2) steps.push({ at: t, click: [Math.round(rnd() * w), Math.round(rnd() * h)] }); else if (rnd() < 0.5) steps.push({ at: t, press: k }); else steps.push({ at: t, down: k }, { at: t + 0.1 + rnd(), up: k }) }
  return { ...ctx.route, steps: steps.map(x => ({ ...x, at: +x.at.toFixed(3) })).sort((a, b) => a.at - b.at), seconds: 11 }
}
// Finds the shortest list of keys that still breaks the game the same way.
async function shrink(ctx, p, say) {
  let steps = wild(ctx, p.trial.args.seed).steps, seconds = 11, tries = 0; const lead = steps.filter(x => x.at < 0.5)
  const still = async (list, secs) => { tries++; const a = { seed: p.trial.args.seed, steps: list, seconds: secs }, f = await TRIALS.mash.go(ctx, a, {}); return TRIALS.mash.judge(ctx, a, f).some(q => q.sig === p.sig) }
  let list = steps.slice(lead.length)
  for (let size = Math.ceil(list.length / 2); size >= 1 && tries < 24;) {
    let cutAny = false
    for (let i = list.length - size; i > -size && tries < 24; i -= size) { const rest = [...list.slice(0, Math.max(0, i)), ...list.slice(Math.max(0, i) + (i < 0 ? size + i : size))]; if (rest.length < list.length && await still([...lead, ...rest], seconds)) { list = rest; cutAny = true } }
    if (size === 1 && !cutAny) break
    size = size === 1 ? 1 : Math.ceil(size / 2)
  }
  steps = [...lead, ...list]; p.trial = { name: 'mash', args: { seed: p.trial.args.seed, steps, seconds } }
  p.detail.push(`Shortest way there: ${list.map(s => s.click ? `click at ${s.click.join(', ')}` : s.press ? `press ${s.press}` : s.down ? `${s.down} down` : `${s.up} up`).join(', ') || 'just wait'}.`)
}

// Names the line of code. Bad numbers and wrong movement need one more run with that one value watched.
export async function explain(ctx, p) {
  const target = p.bad && ['position', 'quaternion', 'scale'].includes(p.bad.part) ? { uuid: p.bad.uuid, label: p.bad.label, part: p.bad.part, keys: { position: ['x', 'y', 'z'], quaternion: ['_x', '_y', '_z', '_w'], scale: ['x', 'y', 'z'] }[p.bad.part] } : p.watch ? { ...p.watch, any: true, keys: p.watch.part === 'position' ? ['x', 'y', 'z'] : ['_x', '_y', '_z', '_w'] } : null
  if (target) {
    const f = await (target.any ? session(ctx, { trap: target }) : TRIALS[p.trial.name].go(ctx, p.trial.args ?? {}, { trap: target }))
    const t = f.trap; p.stack = target.any ? t?.writers[0]?.stack : t?.hit?.stack ?? p.stack
    if (t?.hit?.born) p.detail.push('It is wrong from the moment the object is made.')
    if (p.stack) p.wrote = true
  }
  p.at = p.stack ? await ctx.sources.mine(p.stack, 4) : []
}

export async function play(ctx, say, only) {
  const found = [], add = list => { for (const p of list) { p.id = idOf(p.sig, p.trial.name); const old = found.find(q => q.sig === p.sig || p.group && q.group === p.group); if (!old) found.push(p); else if (LEVEL[p.level] < LEVEL[old.level]) Object.assign(old, p) } }
  say('Playing the route in peace ...')
  const calm = await TRIALS.calm.go(ctx, {}, {}); ctx.calm = calm; ctx.calmAsleep = calm.asleep; ctx.known = new Set()
  add(TRIALS.calm.judge(ctx, {}, calm))
  if (!calm.never) {
    ctx.known = new Set(found.map(p => p.sig))
    ctx.again = await session(ctx, {}, {}, async r => { await r.play(); return { storage: await r.tab.run('__sentinel.storage()'), sockets: await r.tab.run('__sentinel.sockets()') } })
    ctx.storage = ctx.again.extra?.storage; ctx.sockets = ctx.again.extra?.sockets
    for (const [name, t] of Object.entries(TRIALS)) {
      if (name === 'calm' || only && !only.includes(name) || t.when && !t.when(ctx)) continue
      const list = t.each ? t.each(ctx) : [{}]; if (!list.length) continue
      say(`Trying ${t.say} ...`)
      for (const a of list) { const f = await t.go(ctx, a, {}); add(t.judge(ctx, a, f)) }
    }
  }
  const order = found.sort((a, b) => LEVEL[a.level] - LEVEL[b.level]); let n = 0
  for (const p of order) { if (p.level !== 'note' && n++ < 12 || p.stack) { if (p.trial.name === 'mash' && p.level === 'broken') { say('Looking for the shortest way to that error ...'); await shrink(ctx, p, say) } await explain(ctx, p) } }
  return { found: order.map(({ stack, watch, names, bad, ...p }) => p), png: calm.extra?.png, facts: { version: calm.version, objects: calm.objects, webgl: calm.webgl, iframe: calm.iframe, travels: calm.travels.length, sockets: ctx.sockets?.map(s => s.url) ?? [] }, tried: Object.keys(TRIALS).filter(n => (!only || only.includes(n) || n === 'calm') && !(TRIALS[n].when && !calm.never && !TRIALS[n].when(ctx))) }
}

// After a fix: the same runs again, for these findings only.
export async function again(ctx, old, say) {
  const calm = await TRIALS.calm.go(ctx, {}, {}); ctx.calm = calm; ctx.calmAsleep = calm.asleep; ctx.known = new Set()
  const now = TRIALS.calm.judge(ctx, {}, calm), out = []
  if (calm.never) return { broke: now, results: [] }
  const quiet = new Set(now.map(p => p.sig)), before = new Set(old.map(p => p.sig))
  for (const p of old.filter(p => p.trial.name === 'calm')) out.push({ p, fixed: !quiet.has(p.sig) })
  const fresh = now.filter(p => !before.has(p.sig) && p.level !== 'note')
  ctx.known = quiet
  const rest = old.filter(p => p.trial.name !== 'calm')
  if (rest.length) {
    ctx.again = await session(ctx, {}, {}, async r => { await r.play(); return { storage: await r.tab.run('__sentinel.storage()'), sockets: await r.tab.run('__sentinel.sockets()') } }); ctx.storage = ctx.again.extra?.storage ?? {}; ctx.sockets = ctx.again.extra?.sockets
    const runs = new Map()
    for (const p of rest) {
      const t = TRIALS[p.trial.name], a = p.trial.args ?? {}, k = JSON.stringify(p.trial)
      if (p.trial.name === 'save' && !(a.key in ctx.storage)) { out.push({ p, fixed: null, why: `the game no longer saves "${a.key}"` }); continue }
      if (!runs.has(k)) { say(`Trying ${t.say} again ...`); runs.set(k, t.judge(ctx, a, await t.go(ctx, a, {}))) }
      const list = runs.get(k); out.push({ p, fixed: !list.some(q => q.sig === p.sig) })
      for (const q of list) if (!before.has(q.sig) && q.level !== 'note' && !fresh.some(x => x.sig === q.sig)) fresh.push(q)
    }
  }
  for (const p of fresh) { p.id = idOf(p.sig, p.trial.name); await explain(ctx, p) }
  return { results: out, fresh }
}
