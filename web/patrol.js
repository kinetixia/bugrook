// Traverse actual walkable cells between entrances, including intermediate samples.
export function patrol(town, origin, probe = () => null) {
  const report = { visited: [], unreachable: [], issues: [], samples: 0 }
  let from = origin
  for (const p of town.places) {
    if (p.squares) continue
    const path = town.grid.path(from, p, 'walk', 60000)
    if (!path?.length) {
      report.unreachable.push(p.id)
      continue
    }
    let last = from,
      ok = true
    for (const point of path) {
      const n = Math.max(1, Math.ceil(Math.hypot(point.x - last.x, point.z - last.z) * 2))
      for (let i = 1; i <= n; i++) {
        const at = { x: last.x + ((point.x - last.x) * i) / n, z: last.z + ((point.z - last.z) * i) / n }
        const issue = probe(at, last)
        report.samples++
        if (issue) {
          report.issues.push({ id: p.id, issue, ...at })
          ok = false
          break
        }
      }
      if (!ok) break
      last = point
    }
    if (ok) {
      report.visited.push(p.id)
      from = last
    }
  }
  return report
}
export class Monitor {
  constructor() {
    this.frames = []
    this.history = []
    this.issues = []
    this.anchor = null
    this.idle = 0
    this.time = 0
    this.heap = []
  }
  sample(dt, p, { floor = null, moving = false, bytes = 0, keys = [] } = {}) {
    this.time += dt
    const issue = (kind) => {
      if (this.issues.some((e) => e.kind === kind && this.time - e.time < 10)) return
      this.issues.push({ kind, time: this.time, x: p.x, y: p.y, z: p.z, replay: this.history.slice() })
      if (this.issues.length > 12) this.issues.shift()
    }
    this.frames.push(dt * 1000)
    if (this.frames.length > 600) this.frames.shift()
    if (!this.history.length || this.time - this.history.at(-1).time >= 0.1) {
      this.history.push({ time: this.time, x: p.x, z: p.z, keys: [...keys] })
      if (this.history.length > 100) this.history.shift()
    }
    if (![p.x, p.y, p.z].every(Number.isFinite)) issue('invalid pose')
    if (floor != null && p.y < floor - 2) issue('below ground')
    if (!moving || !this.anchor || Math.hypot(p.x - this.anchor.x, p.z - this.anchor.z) > 0.5) {
      this.anchor = { x: p.x, z: p.z }
      this.idle = 0
    } else if ((this.idle += dt) > 4) issue('no progress')
    if (bytes && (!this.heap.length || this.time - this.heap.at(-1).time >= 10)) {
      this.heap.push({ time: this.time, bytes })
      if (this.heap.length > 7) this.heap.shift()
      if (this.heap.length === 7 && this.heap.every((s, i, a) => !i || s.bytes > a[i - 1].bytes + 1e6))
        issue('sustained growth')
    }
  }
  report() {
    const a = [...this.frames].sort((a, b) => a - b)
    return { p95: a[Math.max(0, Math.ceil(a.length * 0.95) - 1)] ?? 0, issues: this.issues }
  }
}
