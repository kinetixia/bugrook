import { test } from 'node:test'
import assert from 'node:assert/strict'
import { patrol, Monitor } from '../web/patrol.js'
test('checks intermediate ground, unreachable entrances and fall replay', () => {
  const town = {
    places: [1, 2, 3].map((id) => ({ id, x: id, z: 0 })),
    grid: { path: (_, p) => (p.id === 3 ? null : [p]) },
  }
  const report = patrol(town, { x: 0, z: 0 }, (p) => (p.x === 1.5 ? 'hole' : null))
  assert.deepEqual(report.visited, [1])
  assert.deepEqual(report.unreachable, [3])
  assert.equal(report.issues[0].issue, 'hole')
  const m = new Monitor()
  for (let i = 0; i < 80; i++)
    m.sample(0.1, { x: 1, y: i === 70 ? -3 : 0, z: 2 }, { moving: true, floor: 0, keys: ['W'] })
  assert.deepEqual(
    m.issues.map((i) => i.kind),
    ['no progress', 'below ground']
  )
  assert.equal(m.report().p95, 100)
  assert.ok(m.issues[1].replay.length)
})
test('select routes, set scale and cap work without claiming the rest was checked', () => {
  const origin = { x: 0, z: 0 }
  const town = {
    places: [{ id: 'skip' }, { id: 'a', x: 10, z: 0 }],
    grid: {
      path: (_, p, mode, n) => {
        assert.equal(mode, 'drive')
        assert.equal(n, 128)
        return [p]
      },
    },
  }
  const settings = { mode: 'drive', maxNodes: 128, spacing: 2, include: (p) => p.id === 'a' }
  const r = patrol(town, origin, undefined, { ...settings, maxSamples: 3 })
  assert.equal(r.truncated, true)
  assert.equal(r.samples, 3)
  assert.equal(r.next, 'a')
  assert.deepEqual(r.visited, [])
  assert.equal(patrol(town, origin, undefined, settings).samples, 5)
  town.places[1].x = Infinity
  assert.equal(patrol(town, origin, undefined, settings).issues[0].issue, 'invalid segment')
})
