// Collects everything that goes wrong, with the frame it happened in and the stack.
import { clock } from './clock.js'
export const errors = [], logs = new Map()
const seen = new Map()
const text = v => { try { return v instanceof Error ? `${v.name}: ${v.message}` : typeof v === 'object' && v ? JSON.stringify(v)?.slice(0, 300) : String(v) } catch { return Object.prototype.toString.call(v) } }
export function add(kind, message, stack = '') {
  const key = `${kind}|${message}|${stack.split('\n').slice(1, 3).join()}`, old = seen.get(key)
  if (old) { old.times++; return }
  const e = { kind, message: String(message).slice(0, 500), stack: stack.slice(0, 4000), frame: clock.frame, times: 1 }
  seen.set(key, e); if (errors.length < 60) errors.push(e)
}
// An error in the game loop reaches the game's own error handlers too, as it does without sentinel.
export const note = e => { globalThis.reportError(e) }
export function install() {
  Error.stackTraceLimit = 30
  addEventListener('error', e => {
    if (e.target && e.target !== globalThis && (e.target.src || e.target.href)) return
    add('error', e.error !== undefined && e.error !== null ? text(e.error) : e.message, e.error?.stack ?? `\n    at ${e.filename}:${e.lineno}:${e.colno}`)
  }, true)
  addEventListener('unhandledrejection', e => add('promise', text(e.reason), e.reason?.stack ?? ''))
  for (const level of ['error', 'warn']) {
    const native = console[level]
    console[level] = function (...a) {
      const message = a.map(text).join(' ').slice(0, 600), key = `${level}|${message.replace(/\d+/g, '#')}`
      const old = logs.get(key)
      if (old) old.times++; else if (logs.size < 80) logs.set(key, { level, message, times: 1, frame: clock.frame, stack: new Error().stack ?? '' })
      return native.apply(this, a)
    }
  }
}
