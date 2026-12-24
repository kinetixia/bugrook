// The words of the security report.
const WHY = {
  trust: 'A player can send any value. The server must decide the numbers that matter, never the browser.',
  identity: 'The message carries the id of the record to change, so a player can name somebody else.',
  mass: 'Store only the fields you expect, by name. A player can add isAdmin, role or coins.',
  proto: 'Setting "__proto__" this way can change every object at once. Use a Map, or block that key.',
  dispatch: 'A player names the function, so "constructor" or any other can be reached. Use a fixed table of allowed names.',
  path: 'Build the path yourself from an id. A player can ask for ../../.env or /etc/passwd.',
  sql: 'Use parameters ($1, ?) instead of putting the text into the command.',
  code: 'Never run text from the network. Decide from a fixed list of actions instead.',
  html: 'Use textContent, not innerHTML, so a message cannot bring its own script or buttons.',
  parse: 'Wrap the JSON.parse in try/catch. One broken message must not end the whole server.',
  payload: 'Set maxPayload on the WebSocket server. A few kilobytes are plenty for a game.',
  static: 'Serve only the folder with the built game, never the project root.',
  secret: 'Keep secrets on the server and out of git. Give the browser only public keys.',
  rules: 'Require a signed-in user and check the owner before a write.',
  tls: 'Never turn certificate checking off. Trust the system certificates.',
  random: 'Math.random() is guessable. Use crypto.randomUUID() or crypto.getRandomValues().',
}
const liveLine = h => h.crash
  ? `Confirmed live: a changed "${h.field}" in "${h.name}" dropped the connection. A bad message from any player can take the server down.`
  : `Confirmed live: a second player set "${h.field}" of "${h.name}" to a number of its own and the server sent it on to the other player.`
export function secureReport(r, game) {
  const out = [`${game.target}: ${r.scan.files} files read, ${r.scan.server.length ? `server code in ${r.scan.server.slice(0, 4).join(', ')}${r.scan.server.length > 4 ? ` and ${r.scan.server.length - 4} more` : ''}` : 'no server code found (a game with no server of its own)'}.`]
  if (r.liveError) out.push(`The live play could not run: ${r.liveError}`)
  else if (r.live) out.push(r.live.played ? `Played a second player against ${new URL(r.live.url).host}: ${r.live.spoke} kinds of message tried.` : 'No live play: the game opened no connection on this route. Give a route that goes online with --online to confirm the server findings.')
  const hits = r.live?.hits ?? [], used = new Set()
  const noteFor = f => { const h = hits.find((h, i) => !used.has(i) && h.name && f.message && h.name === f.message); if (h) { used.add(hits.indexOf(h)); return liveLine(h) } }
  const groups = [['HOLES', 0], ['WORTH CLOSING', 1], ['SMALLER THINGS', 2]]
  for (const [head, rank] of groups) {
    const list = r.scan.found.filter(f => f.rank === rank); if (!list.length) continue
    out.push('', head); let n = 0
    for (const f of list) {
      out.push(`${++n}. ${f.title}`)
      if (f.at) out.push(`   ${f.at}${f.code ? `   ${f.code}` : ''}`)
      if (WHY[f.rule]) out.push(`   ${WHY[f.rule]}`)
      const note = noteFor(f); if (note) out.push(`   ${note}`)
    }
  }
  const extra = hits.filter((_, i) => !used.has(i))
  if (extra.length) { out.push('', 'FOUND ONLY LIVE'); let n = 0; for (const h of extra) out.push(`${++n}. ${liveLine(h).replace('Confirmed live: ', '')}`) }
  if (!r.scan.found.length && !hits.length) out.push('', r.live?.played ? 'No holes found in the code, and the server passed every trick the live play threw at it.' : 'No holes found in the code that was read.')
  else out.push('', 'A finding is a place to look. Fix the server, never the browser: every player can change the browser.')
  return out.join('\n')
}
