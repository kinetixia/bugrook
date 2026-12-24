// "Which line set this value?" Plays the route and watches one property.
import { parseExpression } from '@babel/parser'
import { open } from './run.mjs'
export async function who(ctx, text, when) {
  let e; try { e = parseExpression(text) } catch (x) { throw new Error(`Cannot read ${text}: ${x.message}`) }
  if (!e.type.endsWith('MemberExpression') ) throw new Error('Give a value that belongs to an object, like game.player.hp or object("Car").position.y')
  const src = n => text.slice(n.start, n.end), find = src(e.object), key = e.computed ? src(e.property) : JSON.stringify(e.property.name)
  if (when) try { parseExpression(when) } catch (x) { throw new Error(`Cannot read ${when}: ${x.message}`) }
  const r = await open(ctx.browser, { url: ctx.url, route: ctx.route, view: ctx.view, config: { blind: true, checks: false }, patience: ctx.patience })
  try {
    // object("name"), camera and scene are there for games that keep everything inside their modules.
    const start = `(() => { const { object } = __sentinel; const find = () => { const camera = __sentinel.camera, scene = __sentinel.scene; return (${find}) }; __sentinel.who(find, ${key}, ${when ? `v => (${when})` : 'null'}) })()`
    for (let i = 0; i < 200 && !await r.tab.run('!!globalThis.__sentinel').catch(() => false); i++) await new Promise(d => setTimeout(d, 50))
    await r.tab.run(start); await r.ready(); await r.play()
    const t = (await r.facts()).trap
    if (t.hit) t.hit.at = await ctx.sources.mine(t.hit.stack, 6)
    for (const w of t.writers.slice(0, 8)) w.at = await ctx.sources.mine(w.stack, 3)
    return t
  } finally { await r.close() }
}
