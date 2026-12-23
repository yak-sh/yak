// SQL text as tokens, and a cursor that takes them the ways a grammar does:
// what ./definition.ts reads a schema object's definition through.

// A token: a word as written, a quoted name, a string, a number, a blob, or a
// mark. `v` is what it means, unquoted.
type Token = {
  k: 'word' | 'name' | 'text' | 'num' | 'blob' | 'mark'
  v: string
}

let TOKEN =
  /\s+|--[^\n]*|\/\*[^]*?\*\/|(x'[0-9a-f]*')|('(?:[^']|'')*')|("(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\])|((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?![\w$]))|([\p{L}_][\p{L}\p{N}_$]*)|(->>|->|\|\||<>|<=|>=|!=|==|[-+*/%<>=(),.;])/giuy

let unquoted = (s: string): string =>
  s[0] == '[' ? s.slice(1, -1) : s.slice(1, -1).replaceAll(s[0] + s[0], s[0])

let tokens = (sql: string): Token[] => {
  let out: Token[] = [], at = 0
  while (at < sql.length) {
    TOKEN.lastIndex = at
    let m = TOKEN.exec(sql)
    if (!m) throw unread(sql.slice(at, at + 20), sql)
    at = TOKEN.lastIndex
    let [, blob, text, name, num, word, mark] = m
    if (blob) out.push({ k: 'blob', v: blob.slice(2, -1) })
    else if (text) out.push({ k: 'text', v: unquoted(text) })
    else if (name) out.push({ k: 'name', v: unquoted(name) })
    else if (num) out.push({ k: 'num', v: num })
    else if (word) out.push({ k: 'word', v: word })
    else if (mark) out.push({ k: 'mark', v: mark })
  }
  return out
}

let unread = (what: string, sql: string) =>
  new Error(
    `cannot read ${JSON.stringify(what)} in the definition: ${
      sql.slice(0, 200)
    }`,
  )

// Words that end a name's place, so one is never taken for an alias.
export let RESERVED = new Set(
  ('select from where and or not is null in on join left cross inner outer ' +
    'natural right full group having order limit offset union intersect ' +
    'except as when then else end set values begin returning indexed using ' +
    'case like glob match between collate escape default check unique ' +
    'primary references constraint foreign isnull notnull over filter')
    .split(' '),
)

// The tokens under a cursor, and the few ways a grammar takes them.
export let cursor = (sql: string) => {
  let all = tokens(sql), at = 0
  let peek = (n = 0): Token | undefined => all[at + n]
  let fail = () => unread(peek()?.v ?? 'its end', sql)
  let is = (w: string, n = 0) => {
    let t = peek(n)
    return !!t && (t.k == 'word' || t.k == 'mark') && t.v.toLowerCase() == w
  }
  // Every word of `ws` in a row, or none of them.
  let take = (ws: string): boolean => {
    let words = ws.split(' ')
    if (!words.every((w, i) => is(w, i))) return false
    at += words.length
    return true
  }
  let need = (ws: string) => {
    if (!take(ws)) throw fail()
  }
  let of = (...kinds: Token['k'][]): string => {
    let t = peek()
    if (!t || !kinds.includes(t.k)) throw fail()
    at++
    return t.v
  }
  let name = () => of('word', 'name')
  let list = <T>(one: () => T): T[] => {
    let out = [one()]
    while (take(',')) out.push(one())
    return out
  }
  let paren = <T>(inside: () => T): T => {
    need('(')
    let out = inside()
    need(')')
    return out
  }
  let pick = <T extends string>(...words: T[]): T | undefined =>
    words.find((w) => take(w))
  let must = <T extends string>(...words: T[]): T => {
    let w = pick(...words)
    if (!w) throw fail()
    return w
  }
  // A name an `as` gives, or one standing bare.
  let alias = (): string | undefined => {
    if (take('as')) return name()
    let t = peek()
    return t?.k == 'name' || t?.k == 'word' && !RESERVED.has(t.v.toLowerCase())
      ? name()
      : undefined
  }
  let done = () => {
    take(';')
    if (peek()) throw fail()
  }
  return {
    peek,
    fail,
    is,
    take,
    need,
    of,
    name,
    list,
    paren,
    pick,
    must,
    alias,
    done,
  }
}
export type Cursor = ReturnType<typeof cursor>
