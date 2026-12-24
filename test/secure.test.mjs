import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { execFile, spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findBrowser } from '../src/chrome.mjs'
import { harbor } from './games.mjs'
let browser = ''; try { browser = findBrowser() } catch {}
const cli = fileURLToPath(new URL('../dist/sentinel.mjs', import.meta.url))
const root = fileURLToPath(new URL('..', import.meta.url))
const run = (cwd, env, ...a) => new Promise(r => execFile(process.execPath, [cli, ...a], { cwd, timeout: 290000, env: { ...process.env, ...env } }, (e, out, err) => r({ code: e?.code ?? 0, out: out + err })))

async function withServer(fixed, work) {
  const w = await mkdtemp(join(tmpdir(), 'sentinel-secure-')); await harbor(join(w, 'g'), fixed ? 'all' : '')
  const port = 9000 + Math.floor(Math.random() * 500)
  const srv = spawn(process.execPath, [join(w, 'g/server.mjs')], { env: { ...process.env, ROOT: join(w, 'g/public'), PORT: port, FIXED: fixed ? '1' : '', NODE_PATH: join(root, 'node_modules') }, stdio: 'ignore' })
  await new Promise(r => setTimeout(r, 700))
  try { return await work(w, port) } finally { srv.kill() }
}

test('secure: reads the harbour code and finds the server holes', { skip: !browser, timeout: 290000 }, async () => {
  await withServer(false, async (w, port) => {
    await writeFile(join(w, 'route.json'), '{"seconds":5,"ready":"true","steps":[{"at":1,"press":"KeyT"},{"at":1.5,"press":"KeyB"},{"at":2,"press":"KeyE"},{"at":2.5,"hold":"KeyD","for":1}]}')
    const r = await run(w, {}, 'secure', `http://127.0.0.1:${port}`, '--online', `http://127.0.0.1:${port}/?online=1`, '--route', join(w, 'route.json'))
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, /whole message is copied|stored as it came/i)
    assert.match(r.out, /no JSON throws|catch/i)
    assert.match(r.out, /names whose record|says whose record/i)
    assert.match(r.out, /innerHTML|becomes part of the page as HTML/i)
    assert.match(r.out, /Played a second player/i)
    assert.match(r.out, /Confirmed live/i)
  })
})

test('secure: the repaired harbour has no holes and survives the live play', { skip: !browser, timeout: 290000 }, async () => {
  await withServer(true, async (w, port) => {
    await writeFile(join(w, 'route.json'), '{"seconds":5,"ready":"true","steps":[{"at":1,"press":"KeyT"},{"at":1.5,"press":"KeyB"},{"at":2,"press":"KeyE"},{"at":2.5,"hold":"KeyD","for":1}]}')
    const r = await run(w, {}, 'secure', `http://127.0.0.1:${port}`, '--online', `http://127.0.0.1:${port}/?online=1`, '--route', join(w, 'route.json'))
    assert.equal(r.code, 0, r.out)
    assert.doesNotMatch(r.out, /Confirmed live/i)
    assert.doesNotMatch(r.out, /\nHOLES\n/i)
    assert.match(r.out, /Played a second player/i)
  })
})
