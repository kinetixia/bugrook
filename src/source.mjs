// Turns "main.js:1:88213" of a packed game into the file and line somebody wrote.
import { SourceMap } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { files } from './files.mjs'
const LIB = /node_modules|\/\.vite\/deps\/|three(\.\w+)*\.(m|c)?js|three\/(src|build|examples)|^sentinel:|^node:/
const FRAME = /^\s*(?:at\s+)?(?:(.*?)\s*[(@])?((?:https?|file|sentinel|node|webpack|blob):[^\s)]*?|\/[^\s):]+|[A-Za-z]:\\[^):]+):(\d+)(?::(\d+))?\)?\s*$/
export class Sources {
  constructor(root = process.cwd()) { this.root = root; this.scripts = new Map(); this.list = null }
  async script(url) {
    if (this.scripts.has(url)) return this.scripts.get(url)
    const job = (async () => {
      let text = '', map = null
      try { text = /^https?:/.test(url) ? await (await fetch(url, { signal: AbortSignal.timeout(10000) })).text() : readFileSync(url.startsWith('file:') ? fileURLToPath(url) : url, 'utf8') } catch { return { text, map } }
      const at = [...text.matchAll(/[#@]\s*sourceMappingURL=(\S+)/g)].at(-1)?.[1]
      try { if (at?.startsWith('data:')) { const [head, body] = at.split(/,(.*)/s); map = JSON.parse(/base64/.test(head) ? Buffer.from(body, 'base64').toString() : decodeURIComponent(body)) } else if (at && /^https?:/.test(url)) map = await (await fetch(new URL(at, url), { signal: AbortSignal.timeout(10000) })).json() } catch {}
      return { text, map: map ? new SourceMap(map) : null, raw: map, base: at && !at.startsWith('data:') && /^https?:/.test(url) ? new URL(at, url).href : url }
    })()
    this.scripts.set(url, job); return job
  }
  // The file of the project that this path means: the one with the longest matching end.
  local(path) {
    this.list ??= files(this.root)
    const clean = decodeURIComponent(path.replace(/[?#].*$/, '')).replace(/^[a-z-]+:\/\/[^/]*/, '').replace(/^\/@fs/, ''), parts = clean.split('/').filter(p => p && p !== '..' && p !== '.')
    for (let i = 0; i < parts.length; i++) { const end = parts.slice(i).join('/'), hit = this.list.filter(f => f === end || f.endsWith('/' + end)); if (hit.length) return hit.sort((a, b) => a.length - b.length)[0] }
    return parts.join('/')
  }
  async place(url, line, column = 1) {
    const s = await this.script(url), e = s.map?.findEntry(line - 1, column - 1)
    if (e?.originalSource !== undefined) {
      const i = s.raw.sources?.findIndex(x => x === e.originalSource || ((s.raw.sourceRoot ?? '') + x) === e.originalSource), text = s.raw.sourcesContent?.[i]
      return { path: e.originalSource, file: this.local(new URL(e.originalSource, s.base).href), line: e.originalLine + 1, code: text?.split('\n')[e.originalLine]?.trim().slice(0, 160) ?? '', name: e.name }
    }
    return { path: url, file: /^https?:/.test(url) ? this.local(new URL(url).pathname === '/' ? '/index.html' : url) : this.local(url), line, column, code: (s.text.split('\n')[line - 1] ?? '').slice(0, 1000).length > 300 ? '' : (s.text.split('\n')[line - 1] ?? '').trim().slice(0, 160) }
  }
  async stack(text) {
    const out = []
    for (const l of String(text ?? '').split('\n')) {
      const m = l.match(FRAME); if (!m || m[2].startsWith('sentinel:') || m[2].startsWith('node:')) continue
      const p = await this.place(m[2], +m[3], +(m[4] ?? 1)), fn = (m[1] ?? '').replace(/^(async|new|Object\.|Module\.)\s*/, '').trim()
      out.push({ ...p, fn: p.code && !p.column && fn.length < 3 ? '' : fn, lib: LIB.test(p.path) || LIB.test(m[2]) && !/^https?:\/\/[^/]+\/(src|main|game)/.test(m[2]) })
      if (out.length >= 14) break
    }
    return out
  }
  // The game's own lines, nearest first.
  async mine(text, most = 4) { const all = await this.stack(text), own = all.filter(f => !f.lib); return (own.length ? own : all).slice(0, most).map(f => ({ at: `${f.file}:${f.line}`, fn: f.fn, code: f.code })) }
}
