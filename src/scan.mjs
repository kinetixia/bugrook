// Reads the code for holes that games have: what a player sends and where it ends up without a check.
import { parse } from '@babel/parser'
import { join, dirname, posix } from 'node:path'
import { files, tracked, ignored, read, kind } from './files.mjs'
import { secrets } from './secrets.mjs'
const CODE = new Set(['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue', 'svelte', 'html'])
const NET = /^(node:)?(http|https|http2|net)$|^(ws|express|fastify|koa|hono|socket\.io|uWebSockets\.js|colyseus|geckos\.io|@geckos\.io\/server|bun|@hono\/.*|@fastify\/.*|@colyseus\/(core|ws-transport|tools|playground)|cors)$/
const QUIET = new Set(['connection', 'connect', 'connect_error', 'disconnect', 'disconnecting', 'error', 'close', 'open', 'end', 'upgrade', 'listening', 'data', 'finish', 'exit', 'ready', 'reconnect', 'request', 'headers', 'ping', 'pong', 'drain', 'SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection'])
const WORTH = /^(coins?|gold|money|cash|gems?|credits?|balance|score|points|xp|exp|level|lvl|hp|health|lives|damage|dmg|price|cost|amount|reward|ammo|kills|wins|rank|admin|isAdmin|role|speed)$/i

function units(f, text) {
  if (kind(f) !== 'vue' && kind(f) !== 'svelte' && kind(f) !== 'html') return [{ text, line: 0 }]
  return [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m => m[2].trim() && !/type=["']?(application\/(ld\+)?json|importmap|x-)/i.test(m[1])).map(m => ({ text: m[2], line: text.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length - 1 }))
}
const ast = (text, f) => { const typed = /^(ts|mts|cts|tsx|vue|svelte)$/.test(kind(f)); try { return parse(text, { sourceType: 'unambiguous', errorRecovery: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, plugins: [...typed ? ['typescript'] : [], ...kind(f) === 'ts' || kind(f) === 'mts' ? [] : ['jsx'], 'decorators'] }) } catch { return null } }
const isNode = n => n && typeof n.type === 'string', isFn = n => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/.test(n?.type)
function kids(n) { const out = []; for (const k in n) { if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments' || k === 'innerComments' || k === 'extra') continue; const v = n[k]; if (Array.isArray(v)) { for (const x of v) if (isNode(x)) out.push(x) } else if (isNode(v)) out.push(v) } return out }
function walk(n, f, up = []) { if (f(n, up) === false) return; up.push(n); for (const k of kids(n)) walk(k, f, up); up.pop() }
const name = n => n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression' ? n.computed ? '' : n.property.name ?? '' : n?.type === 'StringLiteral' ? n.value : ''
const str = n => n?.type === 'StringLiteral' ? n.value : n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null
const member = n => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression', call = n => n?.type === 'CallExpression' || n?.type === 'OptionalCallExpression'

export function readProject(root) {
  const list = files(root), mods = []
  for (const f of list) {
    if (!CODE.has(kind(f)) || /\.d\.ts$/.test(f)) continue
    const text = read(root, f, 1e6); if (!text || text.length / text.split('\n').length > 400) continue
    // A built bundle (a sourceMappingURL comment, or a minified line) holds library code, not the author's own.
    // Its findings point at three.js and the like, and the authored source is read on its own, so skip it.
    if (/(^|\n)\/\/[#@]\s*sourceMappingURL=/.test(text) || /[^\n]{5000,}/.test(text)) continue
    for (const u of units(f, text)) { const tree = ast(u.text, f); if (tree) mods.push({ file: f, text: u.text, shift: u.line, tree, imports: [] }) }
  }
  for (const m of mods) walk(m.tree.program, n => {
    const s = n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration' ? n.source?.value : call(n) && (n.callee.name === 'require' || n.callee.type === 'Import') ? str(n.arguments[0]) : n.type === 'ImportExpression' ? str(n.source) : null
    if (s) m.imports.push(s)
    if (member(n) && /^(Bun|Deno)$/.test(n.object.name) && name(n) === 'serve') m.server = true
  })
  const near = (from, to) => { const p = posix.normalize(posix.join(posix.dirname(from), to)).replace(/\.(m|c)?jsx?$/, ''); return mods.filter(m => { const f = m.file.replace(/\.\w+$/, ''); return f === p || f === p + '/index' }) }
  const queue = mods.filter(m => m.server ||= m.imports.some(i => NET.test(i))); for (let m; (m = queue.pop());) for (const i of m.imports) if (i.startsWith('.')) for (const t of near(m.file, i)) if (!t.server) { t.server = true; queue.push(t) }
  return { root, list, mods }
}

// Where the server listens for a message with this name.
export function listeners(project) {
  const out = new Map(), add = (n, m, node) => { const o = { at: `${m.file}:${node.loc.start.line + m.shift}`, code: m.text.split('\n')[node.loc.start.line - 1].trim().slice(0, 160), server: !!m.server }; out.set(n, [...out.get(n) ?? [], o].sort((a, b) => b.server - a.server)) }
  for (const m of project.mods) walk(m.tree.program, n => {
    if (n.type === 'SwitchCase' && str(n.test)) add(str(n.test), m, n)
    if (n.type === 'BinaryExpression' && /^===?$/.test(n.operator)) { const s = str(n.right) ?? str(n.left); if (s && s.length < 40) add(s, m, n) }
    if (call(n) && /^(on|onMessage|addListener|post|put|patch|delete|all)$/.test(name(n.callee)) && str(n.arguments[0]) && n.arguments.length > 1) add(str(n.arguments[0]), m, n)
    if (n.type === 'ObjectMethod' || n.type === 'ObjectProperty' && isFn(n.value)) add(name(n.key), m, n)
  })
  return out
}

function flow(project, found) {
  const fns = new Map(); for (const m of project.mods) walk(m.tree.program, (n, up) => { const id = n.id?.name ?? (isFn(n) ? name(n.key) || name(up.at(-1)?.id) || (up.at(-1)?.type === 'ObjectProperty' || up.at(-1)?.type === 'ClassProperty' ? name(up.at(-1).key) : '') : ''); if (isFn(n) && id) fns.set(id, [...fns.get(id) ?? [], { n, m }]) })
  const done = new Set()
  // tags: what is known about a name inside this function. raw: as the player sent it. body: the whole message. num: turned into a number. who: a record that the message chose.
  function run(fn, m, tags, env, depth = 0) {
    const mark = `${m.file}:${m.shift}:${fn.start}:${JSON.stringify([...tags])}`; if (done.has(mark) || depth > 5) return; done.add(mark)
    const src = n => m.text.slice(n.start, n.end), line = n => n.loc.start.line + m.shift
    const checked = new Set(), schema = /\.(safeParse|parse|validate|validateSync|assert)\(/.test(src(fn).replace(/JSON\.parse\(/g, ''))
    walk(fn, n => {
      if (n.type === 'BinaryExpression' && /^([<>]=?|===?|!==?)$/.test(n.operator)) for (const [a, b] of [[n.left, n.right], [n.right, n.left]]) { if (a.type === 'UnaryExpression' && a.operator === 'typeof') continue; if (n.operator.length > 1 && /=$/.test(n.operator) && !/^[<>]/.test(n.operator) && b.type === 'NullLiteral') continue; checked.add(src(a)) }
      if (call(n) && /^(isFinite|isInteger|isSafeInteger|min|max|clamp\w*|valid\w*|is[A-Z]\w*|check\w*|sanitize\w*|escape\w*|number|has|hasOwn|includes|test|encodeURIComponent|normalize|basename)$/.test(name(n.callee))) for (const a of n.arguments) checked.add(src(a))
    })
    const tag = n => {
      if (!n) return null
      switch (n.type) {
        case 'Identifier': return tags.get(n.name) ?? null
        case 'TSAsExpression': case 'TSNonNullExpression': case 'TSTypeAssertion': case 'AwaitExpression': case 'ParenthesizedExpression': return tag(n.expression ?? n.argument)
        case 'MemberExpression': case 'OptionalMemberExpression': { const t = tag(n.object); if (t === 'req') return /^(body|query|params|headers|cookies)$/.test(name(n)) ? 'body' : null; if (t === 'who') return null; if (n.computed && (tag(n.property) === 'raw' || tag(n.property) === 'body') && !t) return 'who'; if (t === 'event') return name(n) === 'data' ? 'raw' : null; return t ? (t === 'num' ? null : 'raw') : null }
        case 'TemplateLiteral': return n.expressions.some(e => /raw|body/.test(tag(e))) ? 'raw' : null
        case 'BinaryExpression': { const a = tag(n.left), b = tag(n.right); return n.operator === '+' ? a === 'raw' || b === 'raw' || a === 'body' || b === 'body' ? 'raw' : a ?? b : a || b ? 'num' : null }
        case 'LogicalExpression': return tag(n.left) ?? tag(n.right)
        case 'ConditionalExpression': return tag(n.consequent) ?? tag(n.alternate)
        case 'UnaryExpression': return n.operator === '+' && tag(n.argument) ? 'num' : null
        case 'ObjectExpression': return n.properties.some(p => p.type === 'SpreadElement' && /body/.test(tag(p.argument))) ? 'body' : null
        case 'CallExpression': case 'OptionalCallExpression': {
          const f = name(n.callee), a = n.arguments[0]
          if (member(n.callee) && n.callee.object.name === 'JSON' && f === 'parse') return tag(a) ? 'body' : null
          if (/^(Number|parseInt|parseFloat|BigInt)$/.test(f)) return tag(a) ? 'num' : null
          if (/^(String|decode|structuredClone|unpack|decodeURIComponent)$/.test(f)) return tag(a) ? f === 'decode' || f === 'unpack' ? 'body' : 'raw' : null
          if (member(n.callee) && /^(toString|trim|slice|substring|substr|toLowerCase|toUpperCase|split|join|replace|concat|text|json)$/.test(f)) { const t = tag(n.callee.object); return t === 'req' ? 'body' : t === 'raw' || t === 'body' ? (/^(slice|substring|substr)$/.test(f) ? 'raw' : 'raw') : null }
          if (member(n.callee) && f === 'get' && /^(raw|body)$/.test(tag(a)) && !tag(n.callee.object)) return 'who'
          return null
        }
      }
      return null
    }
    const bind = (p, t) => { if (!p || !t) return; if (p.type === 'Identifier') tags.set(p.name, t); else if (p.type === 'AssignmentPattern') bind(p.left, t); else if (p.type === 'ObjectPattern') for (const q of p.properties) bind(q.value ?? q.argument, t === 'req' ? (/^(body|query|params)$/.test(name(q.key)) ? 'body' : null) : t === 'event' ? (name(q.key) === 'data' ? 'raw' : null) : q.type === 'RestElement' ? t : 'raw'); else if (p.type === 'ArrayPattern') for (const q of p.elements) bind(q, 'raw') }
    const say = (rule, n, title, more = {}) => found.push({ rule, at: `${m.file}:${line(n)}`, code: m.text.split('\n')[n.loc.start.line - 1].trim().slice(0, 160), title, message: env.name ?? '', ...more })
    const ok = n => schema || checked.has(src(n))
    walk(fn, (n, up) => {
      if (n !== fn && isFn(n) && listen(n, up, m)) return false
      if (n.type === 'SwitchCase' && str(n.test)) env = { ...env, name: str(n.test) }
      if (n.type === 'VariableDeclarator') bind(n.id, tag(n.init))
      if (n.type === 'ForOfStatement') { const t = tag(n.right); bind(n.left.declarations?.[0]?.id, t === 'req' ? 'raw' : t ? 'raw' : null) }
      if (n.type === 'AssignmentExpression') {
        const t = tag(n.right), l = n.left
        if (l.type === 'Identifier') { if (t) tags.set(l.name, t); return }
        if (!member(l)) return
        const holder = tag(l.object), field = name(l)
        if (/^(innerHTML|outerHTML|srcdoc)$/.test(field)) { if (t === 'raw' && !ok(n.right)) say('html', n, 'Text from other players becomes part of the page as HTML'); return }
        if (env.side !== 'server') return
        if (l.computed && /raw|body/.test(tag(l.property)) && member(l.object) && l.object.computed && /raw|body/.test(tag(l.object.property))) say('proto', n, 'A player names both keys that are written, "__proto__" included')
        if (holder === 'who' || l.object.type === 'Identifier' && tags.get(l.object.name) === 'who') say('identity', n, 'The message says whose record is changed', { field })
        if (t === 'body' && !ok(n.right)) return say('mass', n, 'The whole message is stored as it came')
        if ((t === 'raw' || t === 'num') && !ok(n.right) && holder !== 'raw') say('trust', n, '', { field: field || src(l) })
      }
      if (n.type === 'JSXAttribute' && n.name.name === 'dangerouslySetInnerHTML' && kids(n).some(k => { let hit = false; walk(k, x => { if (tag(x) === 'raw') hit = true }); return hit })) say('html', n, 'Text from other players becomes part of the page as HTML')
      if (n.type === 'NewExpression' && n.callee.name === 'Function' && n.arguments.some(tag)) say('code', n, 'Text from the network is run as code')
      if (call(n)) {
        const f = name(n.callee), a = n.arguments, t0 = tag(a[0]), own = member(n.callee) ? name(n.callee.object) : ''
        if (n.callee.type === 'Identifier' && f === 'eval' && t0) say('code', n, 'Text from the network is run as code')
        if (/^(insertAdjacentHTML|write|writeln|html)$/.test(f) && a.some(x => tag(x) === 'raw') && (f !== 'write' && f !== 'writeln' || own === 'document') && (f !== 'html' || env.side !== 'server')) say('html', n, 'Text from other players becomes part of the page as HTML')
        if (env.side === 'server') {
          if (own === 'Object' && f === 'assign' && a[0]?.type !== 'ObjectExpression' && a.slice(1).some(x => tag(x) === 'body') && !schema) say('mass', n, 'The whole message is copied into the record, with every field a player adds')
          if (/^(merge|defaultsDeep|extend|deepMerge)$/.test(f) && a.slice(1).some(x => tag(x) === 'body')) say('proto', n, 'A message is merged into an object, "__proto__" included')
          if (/^(exec|execSync|spawn|spawnSync)$/.test(f) && a.some(tag) && !/^(re|regex|pattern)/i.test(own) && n.callee.object?.type !== 'RegExpLiteral') say('code', n, 'Text from the network becomes a command of the computer')
          if (/^(query|execute|raw|prepare|exec|all|run|unsafe|\$queryRawUnsafe|\$executeRawUnsafe)$/.test(f) && a[0] && (a[0].type === 'TemplateLiteral' || a[0].type === 'BinaryExpression') && t0 === 'raw' && /\b(select|insert|update|delete|where|from|set)\b/i.test(src(a[0]))) say('sql', n, 'Text from the network becomes part of a database command')
          if (/^(readFile|readFileSync|createReadStream|sendFile|writeFile|writeFileSync|unlink)$/.test(f) && (t0 === 'raw' || a[0] && kids(a[0]).some(k => tag(k) === 'raw')) && !kids(a[0]).concat(a[0]).some(ok)) say('path', n, 'A player names the file that is opened')
          if (member(n.callee) && n.callee.computed && /raw|body/.test(tag(n.callee.property)) && !ok(n.callee.property)) say('dispatch', n, 'A player names the function that is called, "constructor" included')
          if (own === 'JSON' && f === 'parse' && env.crash && t0 && !up.some(u => u.type === 'TryStatement' && u.block.start <= n.start && u.block.end >= n.end)) say('parse', n, 'A message that is no JSON throws here, and nobody catches it. In a "message" listener that ends the server')
        }
        const known = fns.get(f); if (known?.length === 1 && a.some(tag)) { const t = new Map(), k = known[0]; k.n.params.forEach((p, i) => { const v = tag(a[i]); if (v) { const keep = [tags]; bindInto(t, p, v); keep.length = 0 } }); if (t.size) run(k.n, k.m, t, { ...env, crash: env.crash && !up.some(u => u.type === 'TryStatement') }, depth + 1) }
      }
    })
  }
  const bindInto = (map, p, t) => { if (p.type === 'Identifier') map.set(p.name, t); else if (p.type === 'AssignmentPattern') bindInto(map, p.left, t); else if (p.type === 'ObjectPattern') for (const q of p.properties) if (q.value) bindInto(map, q.value, 'raw') }
  // Is this function called with something from the network?
  function listen(fn, up, m) {
    const host = up.at(-1), side = m.server ? 'server' : 'client', t = new Map(), set = (i, v) => { if (fn.params[i]) bindInto2(t, fn.params[i], v) }; let env = { side }
    if (call(host) && host.arguments.includes(fn)) {
      const f = name(host.callee), first = str(host.arguments[0])
      if (/^(on|once|addListener|addEventListener|onMessage)$/.test(f) && first !== null || f === 'onMessage') {
        if (f === 'onMessage') { set(side === 'server' ? 1 : 0, 'body'); env.name = first ?? '' }
        else if (f === 'addEventListener') { if (first !== 'message') return false; set(0, 'event') }
        else if (first === 'message' && !m.imports.some(i => /^socket\.io/.test(i))) { set(0, 'raw'); env.crash = side === 'server' }
        else if (QUIET.has(first)) return false
        else if (m.imports.some(i => /socket\.io|geckos/.test(i)) || /^(socket|io|client|channel|conn|ws|room)$/i.test(name(host.callee.object))) { fn.params.forEach((_, i) => set(i, 'body')); env.name = first }
        else return false
      } else if (side === 'server' && /^(get|post|put|patch|delete|all)$/.test(f) && first?.startsWith('/')) { set(0, 'req'); env.name = first }
      else return false
    } else if (host?.type === 'AssignmentExpression' && name(host.left) === 'onmessage') set(0, 'event')
    else if (side === 'server' && fn.type === 'ObjectMethod' && name(fn.key) === 'message' && fn.params.length > 1) { set(1, 'raw') }
    else return false
    if (t.size) run(fn, m, t, env); return t.size > 0
  }
  const bindInto2 = (map, p, t) => { if (p.type === 'ObjectPattern') { for (const q of p.properties) if (q.value) bindInto2(map, q.value, t === 'event' ? (name(q.key) === 'data' ? 'raw' : null) : t === 'req' ? (/^(body|query|params)$/.test(name(q.key)) ? 'body' : null) : 'raw') } else if (t) bindInto(map, p, t) }
  for (const m of project.mods) walk(m.tree.program, (n, up) => { if (isFn(n)) listen(n, up, m) })
}

function settings(project, found) {
  const { root, list, mods } = project
  for (const m of mods) {
    const say = (rule, n, title) => found.push({ rule, at: `${m.file}:${n.loc.start.line + m.shift}`, code: m.text.split('\n')[n.loc.start.line - 1].trim().slice(0, 160), title })
    const props = o => o?.type === 'ObjectExpression' ? Object.fromEntries(o.properties.filter(p => p.key).map(p => [name(p.key), p.value ?? p])) : {}
    walk(m.tree.program, (n, up) => {
      if (n.type === 'NewExpression' && /^(WebSocketServer|Server)$/.test(name(n.callee)) && m.imports.includes('ws')) { const o = props(n.arguments[0]); if (n.arguments[0]?.type === 'ObjectExpression' && !o.maxPayload && !n.arguments[0].properties.some(p => p.type === 'SpreadElement')) say('payload', n, 'A single message may be 100 MB. Set maxPayload, a few kB are enough for a game') }
      if (call(n) && name(n.callee) === 'static' && m.server && n.arguments[0]) { const a = str(n.arguments[0]) ?? (/^(__dirname|import\.meta\.dirname|process\.cwd\(\))$/.test(m.text.slice(n.arguments[0].start, n.arguments[0].end)) ? '.' : null); if (a !== null && /^\.?\/?$/.test(a)) say('static', n, 'The whole project folder is served, with the code of the server and .env') }
      if (n.type === 'ObjectProperty' && name(n.key) === 'rejectUnauthorized' && n.value.value === false) say('tls', n, 'Certificates are not checked, so anyone on the way can read and change the connection')
      if (call(n) && name(n.callee) === 'random' && name(n.callee.object) === 'Math') { const to = [...up].reverse().find(u => u.type === 'VariableDeclarator' || u.type === 'AssignmentExpression' || u.type === 'ObjectProperty'), w = name(to?.id ?? to?.left ?? to?.key); if (/token|session|secret|password|auth|apikey/i.test(w)) say('random', n, `${w} comes from Math.random(), which can be guessed. Use crypto.randomUUID()`) }
      if (call(n) && /^(sign|verify)$/.test(name(n.callee)) && m.imports.includes('jsonwebtoken') && str(n.arguments[1])) say('secret', n, 'The key that signs players in is written in the code')
      if (member(n) && /^(VITE|NEXT_PUBLIC|REACT_APP|PUBLIC)_\w*(SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|ADMIN_KEY)/.test(name(n))) say('secret', n, `${name(n)} is built into the game, so every player can read it`)
    })
  }
  const kept = tracked(root)
  for (const f of list) {
    const k = kind(f), text = CODE.has(k) || /^(json|ya?ml|toml|txt|md|cfg|ini|sh|rules|sql)$/.test(k) || /(^|\/)\.env/.test(f) ? read(root, f, 3e6) : ''
    if (/(^|\/)\.env(\.(?!example|sample|template)[\w.]+)?$/.test(f) && kept?.has(f)) found.push({ rule: 'secret', at: f, title: 'This file is in git, so everyone with the repository has its passwords' })
    else if (/(^|\/)\.env$/.test(f) && kept && !ignored(root, f)) found.push({ rule: 'secret', at: f, title: 'git does not ignore this file yet. The next commit of everything publishes it' })
    if (/(^|\/)(test|tests|__tests__|fixtures|examples?)\//.test(f)) continue
    if (text && !/(^|\/)\.env/.test(f)) for (const s of secrets(text)) found.push({ rule: 'secret', at: `${f}:${s.line}`, title: `${s.kind[0].toUpperCase() + s.kind.slice(1)} in the code${s.sure ? '' : ', as it seems'}`, soft: !s.sure })
    if (/(^|\/)\.env/.test(f)) for (const l of text.split('\n').entries()) if (/^(VITE|NEXT_PUBLIC|REACT_APP|PUBLIC)_/.test(l[1].trim()) && secrets(l[1]).some(s => s.sure)) found.push({ rule: 'secret', at: `${f}:${l[0] + 1}`, title: `${l[1].split('=')[0].trim()} is built into the game, so every player can read this key` })
    if (/\.rules$/.test(f)) for (const [i, l] of text.split('\n').entries()) if (/allow\s+[^:;]*(write|create|update|delete)[^:;]*(:\s*if\s+true\b|;)/.test(l) || /allow\s+[^:]*write[^:]*:\s*if\s+request\.time/.test(l)) found.push({ rule: 'rules', at: `${f}:${i + 1}`, code: l.trim(), title: 'Everybody may write here, without being signed in' })
    if (/database\.rules\.json$/.test(f)) for (const [i, l] of text.split('\n').entries()) if (/"\.write"\s*:\s*("true"|true)/.test(l)) found.push({ rule: 'rules', at: `${f}:${i + 1}`, code: l.trim(), title: 'Everybody may write here, without being signed in' })
  }
  const sql = list.filter(f => /supabase\/migrations\/.*\.sql$/.test(f)).map(f => [f, read(root, f)]), whole = sql.map(s => s[1]).join('\n').toLowerCase().replace(/"/g, '')
  for (const [f, text] of sql) for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?public"?\.)?"?(\w+)"?)\s*\(/gi)) if (!/^\w+\.\w/.test(m[1].replace(/^"?public"?\./, '')) && !new RegExp(`alter\\s+table\\s+(only\\s+)?(if\\s+exists\\s+)?(public\\.)?${m[2].toLowerCase()}\\s+(force\\s+|enable\\s+)row\\s+level\\s+security`).test(whole)) found.push({ rule: 'rules', at: `${f}:${text.slice(0, m.index).split('\n').length}`, title: `Table ${m[2]} has no row level security, so every player can read and change it with the public key` })
}

const RANK = { code: 0, sql: 0, secret: 0, rules: 0, static: 0, html: 0, parse: 0, mass: 0, identity: 1, proto: 1, path: 1, dispatch: 1, trust: 1, tls: 1, random: 1, payload: 2 }
export function scan(root) {
  const project = readProject(root), raw = []
  flow(project, raw); settings(project, raw)
  // All unchecked fields of one message are one finding.
  const out = []
  for (const f of raw) {
    if (out.some(o => o.at === f.at && o.rule === f.rule)) continue
    if (f.rule === 'trust' || f.rule === 'identity') { const old = out.find(o => o.rule === f.rule && o.message === f.message && o.at.split(':')[0] === f.at.split(':')[0]); if (old) { if (!old.fields.includes(f.field)) old.fields.push(f.field); continue } f.fields = [f.field] }
    out.push(f)
  }
  for (const f of out) {
    if (f.rule === 'trust') { const w = f.fields.filter(x => WORTH.test(x)); f.rank = w.length ? 0 : 1; f.title = w.length ? `The player decides about ${w.join(', ')}${f.message ? ` in "${f.message}"` : ''}` : `${f.fields.slice(0, 6).join(', ')} ${f.fields.length > 1 ? 'are' : 'is'} taken from the player without a check${f.message ? ` in "${f.message}"` : ''}` }
    else { f.rank = f.soft ? 1 : RANK[f.rule]; if (f.message) f.title += ` ("${f.message}")` }
  }
  return { found: out.sort((a, b) => a.rank - b.rank || (a.at < b.at ? -1 : 1)), files: project.mods.length, server: [...new Set(project.mods.filter(m => m.server).map(m => m.file))], project }
}
