// The words of the reports.
const HEAD = { broken: 'BROKEN', wrong: 'WRONG', note: 'NOTES' }
const lines = (p, i) => [`${i}. ${p.title}  [${p.id}]`, ...p.detail.map(d => `   ${d}`), ...(p.at?.length ? [`   ${p.wrote ? 'Written' : 'At'}: ${p.at[0].at}${p.at[0].fn ? ` in ${p.at[0].fn}` : ''}${p.at[0].code ? `   ${p.at[0].code}` : ''}`, ...p.at.slice(1).map(a => `       called from ${a.at}${a.fn ? ` in ${a.fn}` : ''}`)] : [])]
export function playReport(r, game) {
  const out = [], f = r.facts
  out.push(`${game.target}: ${f.version ? `three.js r${f.version}, ${f.objects} objects` : f.webgl ? 'WebGL without three.js' : 'no WebGL'}. Route: ${game.route.seconds} s, ${game.route.steps.length} steps. Tried: ${r.tried.join(', ')}.`)
  if (!game.routeFile) out.push('No route was given, so sentinel saw only what happens without a player. Write .sentinel/route.json and play again.')
  else if (game.savedRoute) out.push('Route read from .sentinel/route.json.')
  if (f.iframe) out.push(`The game sits in a frame. Play ${f.iframe} directly.`)
  let n = 0
  for (const level of ['broken', 'wrong', 'note']) {
    const list = r.found.filter(p => p.level === level); if (!list.length) continue
    out.push('', HEAD[level])
    for (const p of list.slice(0, level === 'note' ? 10 : 30)) out.push(...lines(p, ++n))
    if (level === 'note' && list.length > 10) out.push(`   ... and ${list.length - 10} more in .sentinel/play.json`)
  }
  if (!r.found.some(p => p.level !== 'note')) out.push('', 'Nothing broke on this route.')
  out.push('', 'Picture at the end of the route: .sentinel/view.png')
  return out.join('\n')
}
export function whoReport(t, text, when) {
  const place = a => a?.length ? a.map((x, i) => `${i ? '    called from ' : '  '}${x.at}${x.fn ? ` in ${x.fn}` : ''}${!i && x.code ? `   ${x.code}` : ''}`).join('\n') : '  (no line of code known)'
  if (!t.seen) return `${text} could not be watched: ${t.reason || 'the object never existed on this route'}.`
  if (when) return t.hit ? `${text} fulfils "${when}" for the first time in frame ${t.hit.frame}: ${t.hit.before} -> ${t.hit.value}\n${t.hit.born ? '  It has this value from the start. Watch the place that creates the object.' : place(t.hit.at)}` : `${text} never fulfils "${when}" on this route. It went from ${t.first} to ${t.last}.${t.reason ? ` ${t.reason}.` : ''}`
  if (!t.writers.length) return `Nobody writes ${text} on this route. It stays ${t.last}.${t.reason ? ` ${t.reason}.` : ''}`
  return `${text} went from ${t.first} to ${t.last}. Written by:\n` + t.writers.slice(0, 8).map(w => `- ${w.times} times, ${w.from} -> ${w.last}, first in frame ${w.frame}\n${place(w.at)}`).join('\n')
}
