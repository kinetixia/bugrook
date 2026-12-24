// Lists the project's own files. Knows what git ignores and leaves packages, builds and the folders of other tools out.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
const SKIP = /(^|\/)(node_modules|bower_components|dist|build|out|coverage|vendor|\.git|\.next|\.svelte-kit|\.nuxt|\.cache|\.vite)(\/|$)|\.min\.(js|mjs|css)$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/
const git = (dir, ...a) => { try { return execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64e6 }) } catch { return null } }
export function files(root) {
  const listed = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')
  let all
  if (listed !== null) all = [...new Set(listed.split('\0').filter(Boolean))]
  else {
    all = []
    const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name), r = relative(root, p).split(sep).join('/'); if (SKIP.test(r + (e.isDirectory() ? '/' : ''))) continue; if (e.isDirectory()) { let own = ''; try { own = readFileSync(join(p, '.gitignore'), 'utf8').trim() } catch {} if (own !== '*') walk(p) } else if (e.isFile()) all.push(r) } }
    walk(root)
  }
  return all.filter(f => !SKIP.test(f) && existsSync(join(root, f))).sort()
}
// null: no git here.
export const tracked = root => { const l = git(root, 'ls-files', '-z'); return l === null ? null : new Set(l.split('\0').filter(Boolean)) }
export const ignored = (root, f) => { try { execFileSync('git', ['-C', root, 'check-ignore', '-q', f], { stdio: 'ignore' }); return true } catch { return false } }
export const read = (root, f, limit = 2e6) => { try { const p = join(root, f); return statSync(p).size > limit ? '' : readFileSync(p, 'utf8') } catch { return '' } }
export const kind = f => extname(f).slice(1).toLowerCase()
