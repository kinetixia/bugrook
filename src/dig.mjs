// Plays the game online once with the page watching the socket, keeps what it sent its server,
// and hands those lines to the probe so a second player can try the same moves changed.
import { open } from './run.mjs'
import { probe } from './probe.mjs'
export async function dig(ctx, scan, say) {
  // Play the online version of the game, pressing the keys that talk to the server.
  const r = await open(ctx.browser, { url: ctx.online ?? ctx.url, route: ctx.route, view: ctx.view, config: { blind: true } })
  let talk = [], sockets = []
  try { await r.ready(); await r.play(); const news = await r.tab.run('__sentinel.news()'); sockets = news.map(s => s.url); talk = news.flatMap(s => s.log.filter(([dir]) => dir === 'out').map(([, , data]) => data)) } finally { await r.close() }
  if (!sockets.length) return { played: false }
  const url = sockets[0], origin = new URL(ctx.online ?? ctx.url).origin
  say(`Playing a second player against ${new URL(url).host} ...`)
  const { hits, spoke } = await probe({ url, origin, talk, say })
  return { played: true, url, spoke, hits }
}
