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
