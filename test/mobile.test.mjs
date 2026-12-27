import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FramePacer } from '../web/patrol.js'
test('30 fps at either panel cadence, no catch-up on resume', () => {
  for (const hz of [60, 120]) {
    const clock = new FramePacer()
    let count = 0
    for (let i = 0; i < hz * 4; i++) count += Number(clock.accept(i * 1000 / hz))
    assert.equal(count, 120)
    assert.equal(clock.fps, 30)
    assert.equal(clock.p95, 33)
    assert.ok(clock.accept(30000))
    assert.equal(clock.samples, 0)
  }
})
test('overload requires sustained pressure and recovery is slower', () => {
  const clock = new FramePacer()
  assert.throws(() => new FramePacer(0))
  for (let i = 0; i <= 50; i++) clock.accept(i * 60)
  assert.equal(clock.level, 3)
  for (let i = 1; i < 410; i++) clock.accept(3000 + i * 1000 / 30)
  assert.equal(clock.level, 2)
})
import { checkFrame } from '../web/patrol.js'
test('frame counters separate bad measurements from missed budgets',()=>{
 assert.deepEqual(checkFrame({records:8,drawn:4,failed:0}),[])
 assert.deepEqual(checkFrame({records:8,drawn:9,bytes:40,failed:1},{bytes:30}),['limit:bytes','drawn>records','missing-pages'])
})
