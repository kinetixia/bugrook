// Packs the command into dist/. The part that runs inside the game's page travels as text.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const page = await build({ entryPoints: [root + 'page/index.js'], bundle: true, format: 'iife', target: 'chrome110', minify: true, write: false, legalComments: 'none', logLevel: 'error' })
await build({
  entryPoints: [root + 'src/cli.mjs'], bundle: true, platform: 'node', format: 'esm', target: 'node20', minifySyntax: true, outfile: root + 'dist/sentinel.mjs', legalComments: 'none', logLevel: 'error',
  plugins: [{ name: 'page', setup(b) { b.onResolve({ filter: /^sentinel-page$/ }, a => ({ path: a.path, namespace: 'text' })); b.onLoad({ filter: /.*/, namespace: 'text' }, () => ({ contents: `export default ${JSON.stringify(page.outputFiles[0].text)}`, loader: 'js' })) } }],
})
