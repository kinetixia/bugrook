// Builds the small test games into a temporary folder.
import { build } from 'esbuild'
import { copyFile, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = fileURLToPath(new URL('games/', import.meta.url)), packages = fileURLToPath(new URL('../node_modules', import.meta.url))
export async function harbor(to, fixed = '') {
  const whole = fixed === 'all'
  await mkdir(join(to, 'src'), { recursive: true })
  let client = await readFile(here + 'harbor/main.js', 'utf8')
  if (whole) client = client.replace(/if \(fixed\('html'\)\) (line\.textContent = `[^`]*`); else line\.innerHTML = `[^`]*`/, '$1')
  await writeFile(join(to, 'src/main.js'), client)
  await copyFile(here + (whole ? 'harbor/server-safe.mjs' : 'harbor/server.mjs'), join(to, 'server.mjs'))
  await symlink(packages, join(to, 'node_modules')).catch(() => {})
  await build({ entryPoints: [join(to, 'src/main.js')], bundle: true, format: 'esm', outfile: join(to, 'public/main.js'), sourcemap: true, minify: true, logLevel: 'error' })
  await writeFile(join(to, 'public/settings.json'), '{"speed":6}'); await writeFile(join(to, 'public/.env'), 'ADMIN=not-a-real-secret\n')
  await writeFile(join(to, 'public/index.html'), `<!doctype html><meta charset="utf-8"><title>harbor</title><style>body{margin:0;overflow:hidden}</style><body><script>globalThis.fixed=${JSON.stringify(fixed)}</script><script type="module" src="main.js"></script>`)
}
