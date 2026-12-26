import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

test('play --json writes one JSON value even when there is progress', async (t) => {
  const stubs = {
    chrome: 'export const launch=()=>({stop(){}})',
    server: 'export const serve=()=>({url:"http://localhost/",stop(){}})',
    run: 'export const readRoute=()=>({})',
    play: 'export async function play(ctx,say){say("loading");return {found:[{title:"test"}]}}',
    store: 'export async function save(){}',
    who: 'export function who(){}',
    scan: 'export function scan(){}',
    dig: 'export function dig(){}',
    source: 'export class Sources{}',
    report: 'export function playReport(){};export function whoReport(){}',
    'secure-report': 'export function secureReport(){}',
  }
  const code = await build({
    entryPoints: [fileURLToPath(new URL('../src/main.mjs', import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    plugins: [
      {
        name: 'fixture',
        setup(b) {
          b.onResolve({ filter: /^\.\/.*\.mjs$/ }, (args) => {
            const key = args.path.slice(2, -4)
            if (Object.hasOwn(stubs, key)) return { path: key, namespace: 'fixture' }
          })
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: stubs[path] }))
        },
      },
    ],
  })
  const { main } = await import(
    'data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64')
  )
  const log = [],
    progress = t.mock.method(console, 'error', () => {})
  assert.equal(await main(['play', 'fixture', '--json'], (line) => log.push(line)), 0)
  assert.deepEqual(JSON.parse(log.join('\n')), [{ title: 'test' }])
  assert.equal(progress.mock.callCount(), 1)
})
