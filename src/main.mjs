import { existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { session } from './session.mjs'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { readRoute } from './run.mjs'
import { play } from './play.mjs'
import { who } from './who.mjs'
import { scan } from './scan.mjs'
import { dig } from './dig.mjs'
import { playReport, whoReport } from './report.mjs'
import { secureReport } from './secure-report.mjs'
import { Sources } from './source.mjs'
import { save } from './store.mjs'

const HELP = `sentinel: finds bugs and security holes in a browser game, and proves them by playing

  play   <address or folder>        play the game as a rough player and report what breaks
  secure <address or folder>        read the code for holes, then play a cheater to confirm them
  who    <address or folder> <value> [when]   which line of code sets a value (e.g. game.player.hp)

A folder is served on this computer. An http address is used as given (for a dev server).

  --route <file.json>   what the player does; without it only the start of the game is seen
  --online <address>    the multiplayer version, if it needs its own address or ?online
  --only  a,b           for play: only these trials (${''})`

async function withGame(target, o, work) {
  // The route: --route if given, else .sentinel/route.json in the folder the game runs from.
  const saved = join('.sentinel', 'route.json'),
    routeFile = o.route ? resolve(o.route) : existsSync(saved) ? resolve(saved) : null
  const route = readRoute(routeFile)
  const local = !/^https?:/.test(target),
    site = local ? await serve(resolve(target)) : null
  return session(
    site,
    () => launch({ software: true }),
    async (browser) => {
      const url = site?.url ?? target
      // --online may be a whole address, or a tail (?online=1 or /play) that joins the game's own address, local or remote.
      const base = url.replace(/\/$/, ''),
        online = o.online
          ? /^https?:/.test(o.online)
            ? o.online
            : o.online.startsWith('?')
              ? base + o.online
              : base + '/' + o.online.replace(/^\//, '')
          : null
      const ctx = {
        browser,
        url,
        online,
        route,
        routeFile,
        view: { width: 960, height: 540 },
        sources: new Sources(local ? resolve(target) : process.cwd()),
        patience: 60000,
      }
      return await work(ctx)
    }
  )
}
export async function main(argv, say = console.log) {
  const {
    values: o,
    positionals: [cmd, target, ...rest],
  } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      route: { type: 'string' },
      online: { type: 'string' },
      only: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (o.help || !['play', 'secure', 'who'].includes(cmd) || !target) {
    say(HELP)
    return o.help ? 0 : 1
  }
  if (cmd === 'play')
    return withGame(target, o, async (ctx) => {
      const r = await play(ctx, o.json ? console.error : say, o.only?.split(','))
      await save('view.png', Buffer.from(r.png ?? '', 'base64'))
      await save('play.json', r)
      say(
        '\n' +
          (o.json
            ? JSON.stringify(r.found, null, 1)
            : playReport(r, {
                target,
                route: ctx.route,
                routeFile: ctx.routeFile,
                savedRoute: !o.route && !!ctx.routeFile,
              }))
      )
      return 0
    })
  if (cmd === 'who')
    return withGame(target, o, async (ctx) => {
      const t = await who(ctx, rest[0], rest[1])
      say(whoReport(t, rest[0], rest[1]))
      return 0
    })
  // secure: read the code first (no browser needed for that), then play a cheater if the game goes online.
  const root = /^https?:/.test(target) ? process.cwd() : resolve(target)
  const code = scan(root)
  const needsLive = code.server.length > 0 || code.found.some((f) => f.message)
  const r = { scan: code }
  if (needsLive)
    await withGame(target, o, async (ctx) => {
      say('Reading the code ...')
      r.live = await dig(ctx, code, say)
    }).catch((e) => {
      r.liveError = e.message
    })
  else say('Reading the code ...')
  // Keep the report, not the parsed syntax trees: those are tens of MB and of no use once read.
  await save('secure.json', { ...r, scan: { found: code.found, files: code.files, server: code.server } })
  say('\n' + secureReport(r, { target }))
  return 0
}
