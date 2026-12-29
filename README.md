<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/banner-still.webp">
  <img src="docs/images/banner.webp" width="100%" alt="The word bugrook in steel letters on a brick wall at night. The beam of a torch slides along the letters and finds a green beetle, a security camera turns to look, and the beetle runs away with the light on its back">
</picture>

<h1 align="center">bugrook</h1>

<p align="center"><strong>Finds the bugs and the holes in your game, and proves them by playing</strong></p>

> bugrook used to be called sentinel. The plugin still installs as `sentinel`, and its files keep that name too.

<p align="center">
  bugrook is a Claude Code plugin for browser games and ordinary web games. It plays your game like a rough player to find what breaks, reads your server for the holes games have, and then plays a cheater against your own server to show which holes are real.
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> &nbsp;·&nbsp;
  <a href="#new">New</a> &nbsp;·&nbsp;
  <a href="#what-it-does">What it does</a> &nbsp;·&nbsp;
  <a href="#example">Example</a> &nbsp;·&nbsp;
  <a href="#what-it-works-with">Engines</a> &nbsp;·&nbsp;
  <a href="#limits">Limits</a> &nbsp;·&nbsp;
  <a href="PRIVACY.md">Privacy</a> &nbsp;·&nbsp;
  <a href="docs/START-PL.md" lang="pl">Po&nbsp;polsku</a>
</p>

## Install

```text
/plugin install sentinel --marketplace kinetixia/bugrook
```

Restart Claude Code and ask the way you always do, for example "my game has a bug, find it" or "check my game for cheats". You need Node 20 and Chrome, Edge, Brave or Chromium.

<details>
<summary>Claude Code older than 2.1.275</summary>

```text
/plugin marketplace add kinetixia/bugrook
```

```text
/plugin install sentinel@sentinel
```

</details>

## New

| What | In short |
| --- | --- |
| Walks to the doors | A patrol goes from entrance to entrance and names those it cannot reach |
| Watches the movement | Falling through the ground, getting stuck and growing memory |
| Phone pacing | Frame timing on a phone, kept apart from loading errors |

## What it does

Three jobs. You do not need the commands, Claude runs them for you.

| `node dist/sentinel.mjs …` | |
| --- | --- |
| `play <game>` | play the game as a rough player, report every bug with its line of code |
| `secure <game>` | read the server for holes, then play a cheater to prove them |
| `who <game> "game.player.hp"` | name the line of code that sets a value |

`<game>` is a folder with `index.html`, or the address of a dev server. First Claude writes a short route, `.sentinel/route.json`, that says what the player does, so bugrook plays the part that matters.

### Bugs it plays for

| | |
| --- | --- |
| Crashes | errors, the game loop stopping or running twice (double speed) |
| Bad numbers | a position or turn that becomes NaN, with the line that wrote it |
| Frame rate | things that move faster on a fast screen (the route at 30, 60 and 120 FPS) |
| Lost focus | a minute in another window, a key stuck down when the player leaves |
| Window | a stretched or wrong-sized picture after a resize |
| Graphics | a black screen that never comes back after the card was gone a moment |
| Loading | a file that does not arrive, damaged or old saved data |
| Rough play | wild keys and clicks, then the shortest input that still breaks it |

### Holes it checks

| | |
| --- | --- |
| Cheating | a player deciding their own score, coins, health, position or speed |
| Other players | a message that names whose record changes, or stores the whole message |
| Injection | player text that becomes HTML, a shell command, a database command or a file path |
| Crash | a `JSON.parse` with no `try`/`catch`, a WebSocket with no size limit |
| Secrets | keys in the code or a committed `.env`, keys built into the browser |
| Rules | database rules that let anyone write, `Math.random()` for tokens |

Where the game goes online, bugrook plays a second player against the server and confirms a hole only when the server really passes a changed value to the other player, or a message drops the connection. It speaks JSON, socket.io, MessagePack and Colyseus.

## Example

A small harbour game with mistakes put in on purpose. bugrook was not told which. Part of `play`:

```text
BROKEN
1. Drone: position.x becomes NaN  [13a9e4]
   First bad number in the scene during normal play, frame 47. Whatever has such a position disappears.
   Written: src/main.js:32 in follow   what.position.x += away.x / length * step
2. Player is thrown out of the world  [77fa49]
   After a minute in another window it is at 9, -37720, 0 instead of around 9, 0.5, 0.
   The game takes the whole pause as one step. Limit the time of a frame, for example to 0.1 s.

WRONG
6. Boat moves per frame, not per second  [35a7f2]
   The same route: 50% of the way at 30 FPS, 100% at 60, 200% at 120.
   Written: src/main.js:47 in frame   boat.position.x += 0.05
```

And part of `secure`, with one hole confirmed live:

```text
HOLES
3. The whole message is copied into the record, with every field a player adds ("join")
   server.mjs:31   case 'join': Object.assign(me, m); break
   Store only the fields you expect, by name. A player can add isAdmin, role or coins.
   Confirmed live: a second player set "x" of "move" to a number of its own and the server sent it on.
```

## What it works with

| Game | What you get |
| --- | --- |
| three.js | everything, including the line of code for a bad number |
| Babylon, Phaser, Pixi, plain WebGL, canvas | bugs, crashes, lost focus, saves; scene checks need three.js |
| Servers on ws, socket.io, Colyseus | the code read and the holes played live |
| Express, Fastify, Koa, Hono, Bun, Deno | the server code read |
| Firebase, Supabase | rules and keys read |

## Limits

- bugrook judges on the route it plays. What the route does not reach, it cannot see. A finding from the code alone is a place to look, not proof.
- It fixes nothing by itself. It shows the hole and the line; you and Claude decide the fix.
- Frame rate and draw calls are [fpsfit](https://github.com/kinetixia/fpsfit)'s job. Roblox is [playermind](https://github.com/kinetixia/playermind)'s. bugrook reports frame-rate *bugs*, not how fast the game runs.

Not tested yet: a real graphics card, macOS and Windows, WebGPU drawing to the screen, Unreal and native (not web) builds.

[Changes](CHANGELOG.md) · [Security](SECURITY.md) · [Sources and licences](NOTICE.md) · [MIT](LICENSE)

## More from Kinetixia

| Project | What it does |
| --- | --- |
| [cobblecat](https://github.com/kinetixia/cobblecat) | Real streets for your game |
| [kimpact](https://github.com/kinetixia/kimpact) | Physics of cars, people and things |
| [fpsfit](https://github.com/kinetixia/fpsfit) | Makes games run faster |
| [getaway](https://github.com/kinetixia/getaway) | Robberies, police and traffic |
| [npcbit](https://github.com/kinetixia/npcbit) | Residents who talk and remember |
| [playermind](https://github.com/kinetixia/playermind) | Where Roblox players get stuck |
| [looplynx](https://github.com/kinetixia/looplynx) | Why a Roblox game stutters |
| [backtrack](https://github.com/kinetixia/backtrack) | Undoes one thing Claude did |
| [stunttux](https://github.com/kinetixia/stunttux) | Tries Linux changes on a copy first |
| [tungral](https://github.com/kinetixia/tungral) | Hardening for Debian |

<details>
<summary><strong>Technical notes</strong></summary>

### Local checks

With Node.js 24, run `npm ci`, then `npm run lint`, `npm run types` and `npm test`. Run `npm run format` to apply Prettier to source and test files. The checks workflow is manual only.

The CLI entry point is declared in `src/main.d.mts`. With `play --json`, read the result from stdout and progress from stderr.

### Local gameplay checks

The optional web/patrol.js module exposes patrol and Monitor. The patrol walks grid paths between entrances and samples the supplied ground probe every half metre. It reports unreachable entrances separately from probe failures. Monitor records a bounded input history and flags invalid positions, falls below a known surface, stalls and sustained heap growth. These are heuristics. The integrated street example calls them without external telemetry.

### Mobile frame pacing

Import `FramePacer` from `web/patrol.js`. Create one `const frame = new FramePacer(30)` and pass the same object as the `frame` option to fpsfit Sectors and Kimpact. Import CrowdBudget from npcbit with a fixed maxNear and omit its frame option to keep the same graphics on phones and computers. Call `frame.accept(now)` once per animation callback. When true, use the elapsed seconds since the previous accepted frame to simulate and draw. Reset the clock and the simulation timestamp when resuming.

The clock reports `fps`, `p95` in milliseconds (capped at 250), and a workload `level` from 1 through 3. Level 2 is normal. Two slow windows reduce the workload and twelve comfortable windows allow more detail. These are frame intervals, not GPU timings.

### Streaming checks

Call `checkFrame(counts)` with the visibility counters after selection. Pair it with `FramePacer` to report frame timing separately from geometry and loading errors. Frame scheduling should never overwrite player graphics settings.

Use `patrol(town, start, probe, { spacing: 0.5, maxNodes: 60000, mode: 'walk', include: place => true, maxSamples: 5000 })` to limit exploration. A capped run returns `truncated: true` and the ID of the unfinished place in `next`. Omit maxSamples for full coverage. Invalid segments are flagged before sampling.

</details>
