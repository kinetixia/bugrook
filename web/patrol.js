// Traverse actual walkable cells between entrances, including intermediate samples.
export function patrol(
  town,
  origin,
  probe = () => null,
  { spacing = 0.5, maxNodes = 60000, mode = 'walk', include = () => true, maxSamples = Infinity } = {}
) {
  if (
    !Number.isFinite(spacing) ||
    spacing <= 0 ||
    !Number.isSafeInteger(maxNodes) ||
    maxNodes < 1 ||
    !(maxSamples === Infinity || (Number.isSafeInteger(maxSamples) && maxSamples >= 0))
  )
    throw RangeError('Invalid patrol budget')
  const report = { visited: [], unreachable: [], issues: [], samples: 0 }
  let from = origin
  for (const p of town.places) {
    if (p.squares || !include(p)) continue
    if (report.samples >= maxSamples) return { ...report, truncated: true, next: p.id }
    const path = town.grid.path(from, p, mode, maxNodes)
    if (!path?.length) {
      report.unreachable.push(p.id)
      continue
    }
    let last = from,
      ok = true
    for (const point of path) {
      const n = Math.max(1, Math.ceil(Math.hypot(point.x - last.x, point.z - last.z) / spacing))
      if (!Number.isSafeInteger(n)) {
        report.issues.push({ id: p.id, issue: 'invalid segment', x: point.x, z: point.z })
        ok = false
        break
      }
      for (let i = 1; i <= n; i++) {
        if (report.samples >= maxSamples) return { ...report, truncated: true, next: p.id }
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

// Feed one RAF timestamp per display callback. Consumers share this instance
// and read level (1 = headroom, 2 = normal, 3 = sustained overload).
export class FramePacer {
  constructor(fps = 30) {
    if (!Number.isFinite(fps) || fps < 1 || fps > 240) throw new RangeError('fps')
    this.target = fps
    this.period = 1000 / fps
    this.level = 2
    this.bins = new Uint16Array(251)
    this.reset()
  }
  reset() {
    this.bins.fill(0)
    this.last = this.next = null
    this.fps = this.p95 = this.samples = this.elapsed = this.slow = this.fast = 0
    this.updated = false
  }
  accept(now) {
    this.updated = false
    if (!Number.isFinite(now)) return false
    if (this.last !== null && (now < this.last || now - this.last > 2000)) this.reset()
    if (this.next !== null && now + 0.8 < this.next) return false
    this.next = this.next !== null && now - this.next < this.period * 0.75 ? this.next + this.period : now + this.period
    const dt = this.last === null ? 0 : now - this.last
    this.last = now
    if (dt <= 0) return true
    this.bins[Math.min(250, Math.round(dt))]++
    this.elapsed += dt
    this.samples++
    if (this.elapsed < 900) return true
    this.fps = Math.round((1000 * this.samples) / this.elapsed)
    let left = Math.ceil(0.95 * this.samples)
    for (let i = 0; i < this.bins.length; i++) {
      left -= this.bins[i]
      if (left <= 0) {
        this.p95 = i
        break
      }
    }
    this.slow = this.fps < this.target * 0.87 || this.p95 > this.period * 1.55 ? this.slow + 1 : 0
    this.fast = this.fps >= this.target * 0.97 && this.p95 < this.period * 1.16 ? this.fast + 1 : 0
    if (this.slow >= 2) {
      this.level = Math.min(3, this.level + 1)
      this.slow = 0
    }
    if (this.fast >= 12) {
      this.level = Math.max(1, this.level - 1)
      this.fast = 0
    }
    this.samples = this.elapsed = 0
    this.bins.fill(0)
    this.updated = true
    return true
  }
}

// Inspect the renderer counters, without reading or retaining map geometry.
export function checkFrame(s, limits = {}) {
  const issues = []
  for (const key of [
    'records',
    'drawn',
    'facades',
    'rejected',
    'triangles',
    'pages',
    'bytes',
    'vegetation',
    'failed',
  ]) {
    if (s[key] != null && (!Number.isSafeInteger(s[key]) || s[key] < 0)) issues.push('invalid:' + key)
    if (limits[key] != null && s[key] > limits[key]) issues.push('limit:' + key)
  }
  if (s.drawn > s.records) issues.push('drawn>records')
  if (s.failed > 0) issues.push('missing-pages')
  return issues
}
