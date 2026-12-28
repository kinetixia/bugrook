---
name: guard
description: "Find and fix bugs and security holes in a browser game or an ordinary web game. Plays the game as a rough player (frame-rate bugs, NaN, lost focus, broken saves, dropped connection, wild input), reads the server for holes (a player deciding their own score or coins, mass assignment, unvalidated input, prototype pollution, path and command and SQL injection, XSS from other players, secrets in the code, open database rules), then plays a cheater against the running server to confirm them. Use for debugowanie gry, szukanie błędów, bezpieczeństwo gry, oszustwa, czity, cheating, exploit, luka, podatność in three.js, Babylon, Phaser, Pixi, plain WebGL or canvas games, with servers on ws, socket.io, Colyseus, Express, Fastify, Supabase or Firebase. Not for Roblox (use playermind) and not for frame rate (use ferret)."
---

# Find and fix bugs and holes in a browser game

Command: `node "${CLAUDE_PLUGIN_ROOT}/dist/sentinel.mjs"`, run in the game's project folder. It needs Node 20 and Chrome, Edge, Brave or Chromium. Only ever point it at a game the creator owns or is allowed to test.

`play` and `secure` open the game many times, so a full run takes a few minutes, longer on a computer without a graphics card. Give the command a long timeout (ten minutes or more), or Claude Code cuts it off at two.

sentinel judges on the route it plays, so the route must reach the part that matters. Never say a hole is real on the code alone: play it and show that it goes through, or say plainly that it is only a suspicion from the code.

## 1. Write the route

Write what the player does into `.sentinel/route.json` (sentinel reads it by itself; or pass `--route <file>`), or sentinel only sees the start screen. Read the game's code for its keys, menus and the keys that talk to the server (chat, buy, move).

```json
{ "seconds": 10, "ready": "window.game?.started",
  "steps": [ { "at": 0, "click": [480, 300] }, { "at": 1, "hold": ["KeyW", "ShiftLeft"], "for": 4 }, { "at": 2, "look": [250, 0] }, { "at": 5, "press": "KeyT" }, { "at": 5.2, "type": "hello" }, { "at": 6, "run": "game.spawnEnemies(50)" } ] }
```

`at` is seconds. `ready` is a condition in the page that says loading is over. Keys are browser codes (KeyW, Digit1, ArrowUp, Space). `type` types text. `run` runs a line in the page. If the game needs a click to start, put the click in the route and leave `ready` out.

## 2. Play for bugs

`play <address or folder>`. A folder is served locally; a dev server is used by its address (prefer a production build, dev servers add their own errors). It plays the route in peace, then with the trouble a real player brings, and reports BROKEN, WRONG and NOTES, each with the line of code where it can tell:

- Errors and unhandled promise failures, the game loop stopping, the loop running twice (double speed).
- A number (position, rotation) that becomes NaN, with the line that wrote it.
- Movement tied to the frame rate (the same route run at 30, 60 and 120 FPS).
- A minute in another window (one giant time step throwing things away), a held key stuck on blur, the window resized (a stretched or wrong-sized picture), the graphics card lost and restored (a black screen that never returns), a file that does not arrive, damaged or old saved data, and wild keys and clicks (it then finds the shortest input that still breaks it).

Look at `.sentinel/view.png` once: if it is one flat colour, the route does not reach the game, so fix the route and play again.

## 3. Check security

`secure <address or folder>`. It reads the code first (no browser needed for that part), then, if the game opens a connection, plays a second player against the server to confirm what it suspects. Give `--online <address>` (or `--online ?online=1`) if the multiplayer part needs its own address.

It reads for, and where it can confirms live:

- A player deciding a value that should be the server's: their own score, coins, health, position, speed, damage.
- The message naming whose record changes (one player moving or robbing another).
- The whole message stored as it came (a player adding `isAdmin`, `role`, `coins`), and merges that let `__proto__` through.
- A player naming the file that is opened, the function that is called, or text that becomes a shell command, a database command or `innerHTML` (a script from another player's chat).
- A `JSON.parse` in a message listener with no `try`/`catch` (one bad message ends the server), and a WebSocket server with no `maxPayload`.
- Secrets in the code or in a committed `.env`, keys built into the browser, `Math.random()` for tokens, certificate checks turned off, and database rules (`.rules`, Firebase, Supabase row-level security) that let anyone write.

The live play speaks JSON, socket.io, MessagePack and Colyseus. It only confirms a hole when the server really passes a changed value on to the other player, or a message drops the connection. It never prints the value of a secret, only its kind and place.

## 4. Find where a value comes from

`who <address or folder> "game.player.hp" ["hp < 0"]`. It plays the route watching one value and names every line that wrote it, or the first line that made the condition true. Use it to track down a bug from `play` or any wrong number. Reach objects by name with `object("Boat").position.y`, and `camera` and `scene` are there too.

## 5. Fix, then check again

Fix the server for a security hole, never the browser: every player can change the browser. Fix one thing, then run `secure` or `play` again. A finding that `play` reported is rechecked, and sentinel says what is resolved, what is new and what stays.

Working data lives in `.sentinel/`, which git ignores. It can hold what the game's server sent, so do not commit it or quote its files.

Roblox is another job (use playermind for its security, rocore for its performance). Frame rate and draw calls are ferret's job; sentinel only reports frame-rate *bugs*, not how fast the game runs.

For large maps, split patrols by stable region and pass include, spacing, mode, maxNodes and maxSamples as the fourth argument to patrol. Match the grid's modes and world units. A truncated report only covers the visited portion. Record the next place ID and retest that route with enough budget. Report missing routes and invalid segments independently.
