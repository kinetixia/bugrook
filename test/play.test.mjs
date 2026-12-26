import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findBrowser } from '../src/chrome.mjs'
import { harbor } from './games.mjs'
let browser = ''; try { browser = findBrowser() } catch {}
const cli = fileURLToPath(new URL('../dist/sentinel.mjs', import.meta.url))
const run = (cwd, ...a) => new Promise(r => execFile(process.execPath, [cli, ...a], { cwd, timeout: 290000 }, (e, out, err) => r({ code: e?.code ?? 0, out: out + err, stdout: out })))
const play = async (fixed, ...extra) => { const w = await mkdtemp(join(tmpdir(), 'sentinel-play-')); await harbor(join(w, 'g'), fixed); await writeFile(join(w, 'route.json'), '{"seconds":5,"ready":"true","steps":[{"at":0.5,"hold":"KeyD","for":2}]}'); const r = await run(w, 'play', 'g/public', '--route', 'route.json', '--json'); return { w, r, found: r.code === 0 ? JSON.parse(await readFile(join(w, '.sentinel/play.json'), 'utf8')).found : [] } }

test('play: finds the planted bugs in the harbour', { skip: !browser, timeout: 290000 }, async () => {
  const { r, found } = await play('')
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(JSON.parse(r.stdout),found)
  const by = rule => found.filter(f => f.title.toLowerCase().includes(rule))
  assert.ok(found.some(f => /NaN|not a number|becomes NaN/i.test(f.title) && f.at?.some(a => /main\.js:\d/.test(a.at))), 'NaN with a line of code')
  assert.ok(found.some(f => /thrown out of the world/i.test(f.title)), 'the big-timestep throw after a pause')
  assert.ok(by('per frame, not per second').length >= 1, 'frame-rate dependence')
  assert.ok(found.some(f => /held key stays down/i.test(f.title)), 'stuck key on blur')
  assert.ok(found.some(f => /stretched/i.test(f.title)), 'stretched after resize')
  assert.ok(found.some(f => /never starts/i.test(f.title) && /settings/i.test(f.title)), 'missing file stops the game')
  assert.ok(found.some(f => /damaged saved data/i.test(f.title)), 'broken save')
})

test('play: the repaired harbour is quiet', { skip: !browser, timeout: 290000 }, async () => {
  const { r, found } = await play('all')
  assert.equal(r.code, 0, r.out)
  const serious = found.filter(f => f.level !== 'note')
  assert.ok(serious.length <= 1, 'repaired game has no real findings: ' + JSON.stringify(serious.map(f => f.title)))
})

test('who: names the line that sets a value', { skip: !browser, timeout: 290000 }, async () => {
  const w = await mkdtemp(join(tmpdir(), 'sentinel-who-')); await harbor(join(w, 'g'), '')
  await writeFile(join(w, 'route.json'), '{"seconds":3,"ready":"true","steps":[]}')
  const r = await run(w, 'who', 'g/public', 'object("Drone").position.x', '!isFinite(v)', '--route', 'route.json')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /main\.js:\d+/)
})
