// The parser: a yaks query string to the AST. It knows the format — the prefix
// characters on a component name, the operators, the bracket a path may carry,
// the list and range forms of a value, the reserved directives, and how `&`,
// whitespace and quotes separate tokens — and nothing about any schema. Where a
// meaning needs the vocabulary (whether `.task.status` names a declared
// property, whether a scalar is a time phrase or a plain word, whether
// `.comments` names a reverse association), the parser keeps the raw tokens
// and leaves the reading to a compiler that has a schema. See README for the full division.
//
// A token is one of three things by how it is written, so nothing is ever
// parsed by trying one reading and falling back to another: a clause on a
// component (it starts with a prefix character, or it contains an operator), a
// quoted text term, or a bare word, which is a text term. A malformed clause —
// a directive with the wrong operand, two presence filters run together, a
// qualifier the clause does not take — throws where it is read; it never falls
// back to text. It throws a `SyntaxError`, which is the caller's to fix: a door
// answers it 400 (@yaks/api) rather than taking it for its own fault.
//
// A clause is `path [qualifiers]? operator value`. The bracket binds to the
// PATH and is read before any operator, so `.requires[<=3]->T-42` is the path
// `requires` with a depth cap, then the walk operator; a bracket after the
// operator is part of the value.
//
// The mirror of the builders in ast.ts: `parse('.a=1 .b=2')` deep-equals
// `and(eq('a', '1'), eq('b', '2'))`.

import {
  And,
  and,
  Clause,
  Dir,
  directive,
  eq,
  every,
  Op,
  or,
  Qual,
  scalar,
  text,
  Value,
  WALK_DEPTH,
} from './ast.ts'
import { BACKLINKS } from './teach.ts'
import { frozen } from '@yaks/fp'
import { parse as parseId } from '@yaks/id'
import { handleEid, NAME, SEG, WORD } from './name.ts'

// ---- values ----

// Quotes are double or single, and a backslash inside escapes the next char.
// A value is quoted only when its opening quote closes at its last character:
// `'a b',c,'d e'` opens and ends with a quote but is three members, not one.
let closes = (v: string): number => {
  for (let i = 1; i < v.length; i++) {
    if (v[i] == '\\') i++
    else if (v[i] == v[0]) return i
  }
  return -1
}
let isQuoted = (v: string): boolean =>
  (v[0] == '"' || v[0] == "'") && closes(v) == v.length - 1
let stripQuotes = (v: string): string =>
  isQuoted(v) ? v.slice(1, -1).replace(/\\(.)/gs, '$1') : v

// A split on `sep` that leaves quoted runs whole — and, when asked, leaves a
// path's bracket whole too, since its commas separate its own arguments.
let splitOutside = (s: string, sep: string, brackets = false): string[] => {
  let out: string[] = []
  let cur = ''
  let quote = ''
  let bracket = false
  for (let i = 0; i < s.length; i++) {
    let c = s[i]
    if (quote) {
      cur += c
      if (c == '\\' && i + 1 < s.length) cur += s[++i]
      else if (c == quote) quote = ''
    } else if (bracket) {
      cur += c
      if (c == ']') bracket = false
    } else if (c == '"' || c == "'") {
      quote = c
      cur += c
    } else if (brackets && c == '[' && PATH.test(cur)) {
      bracket = true
      cur += c
    } else if (c == sep) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

let LIST =
  'a list has no spaces and no empty member (.task.status=open,wip); ' +
  'quote a value with spaces (.doc.title="open wip")'

// Where a range's `..` sits outside quotes, or -1: `"a..b"..c` splits at 6.
let rangeAt = (raw: string): number => {
  for (let i = 0, quote = ''; i < raw.length; i++) {
    let c = raw[i]
    if (quote) {
      if (c == '\\') i++
      else if (c == quote) quote = ''
    } else if (c == '"' || c == "'") quote = c
    else if (raw.startsWith('..', i)) return i
  }
  return -1
}

// One atom: a range (`x..y`, or `x...y` for an exclusive end) or a scalar.
// Each end is one literal when quoted, so `"30s ago"...now` and `"a b".."c d"`
// are ranges. Recognizing a range needs no type, because the current matcher
// applies `..` to every property.
let atom = (raw: string): Value => {
  let at = rangeAt(raw)
  if (at < 0) return scalar(raw)
  let excl = raw[at + 2] == '.'
  let lo = raw.slice(0, at), hi = raw.slice(at + (excl ? 3 : 2))
  return {
    kind: 'range',
    lo: scalar(stripQuotes(lo)),
    hi: scalar(stripQuotes(hi)),
    exclusiveEnd: excl,
  }
}

// One member as its author typed it: quoted, it is one literal scalar, commas,
// `..` and all; bare, it is an atom.
let member = (raw: string): Value =>
  isQuoted(raw) ? scalar(stripQuotes(raw)) : atom(raw)

// A whole value: a comma-separated list means any-of; a single part is its
// member. A member is never empty — `open,,wip` and a trailing comma are
// refused rather than repaired. A list of quoted members quotes each one:
// `"a, b","c"` is two members, `"a, b"` one.
let value = (raw: string): Value => {
  let items = splitOutside(raw, ',')
  if (items.length == 1) return member(raw)
  if (items.some((s) => !s)) throw new SyntaxIssue(LIST)
  return { kind: 'list', items: items.map(member) }
}

// ---- component names ----

// The shape of a path in a component clause: dotted names, each a bare label,
// a full label or an identity (./name.ts). A token not of this shape is a
// value or a text term, never a path.
// A bare path so far — where a `[` opens a bracket rather than joining a value.
let PATH = new RegExp(`^\\.?${WORD}$`)
// A prefix character and the component name it marks, with nothing between
// them: `!created`, never `!.created`. `?comp` is the prefix mirror of `!comp`:
// optional (selected when present, never filtered on) against absent. `-comp`
// is the opposite of `+comp`: `+` means a component is added, `-` means one was
// removed — which is why a leading minus marks a component name here, and a
// bare `-word` is no longer a text term.
let SIGIL = new RegExp(`^(\\+!|[-!+*#$?])(${WORD})$`)
// A prefix with a dot after it (`!.p`), read as the prefix alone.
let DOTTED = new RegExp(`^(\\+!|[-!+*#$?])\\.(?=${NAME})(.*)$`, 's')
// An absence with a value, `!entry.session=x`: a `!` marks a component or a
// property alone, so the value is said by the operator, `.entry.session!=x`.
let NEGATED = new RegExp(`^!(${WORD})(!=|~=|<=|>=|<|>|==|=~|=)(.*)$`, 's')
// The operator saying the opposite of each, where one does.
let OPPOSITE: Record<string, string> = {
  '=': '!=',
  '!=': '=',
  '<': '>=',
  '>': '<=',
  '<=': '>',
  '>=': '<',
}
// A component name alone, with the leading dot: present. The dot is what tells
// `.env` (this entity has the component `env`) from `env` (a word to search
// for).
let PLAIN = new RegExp(`^\\.(${WORD})$`)
// The head of a clause: its path and the bracket it may carry.
let HEAD = new RegExp(`^\\.?(${WORD})(?:\\[([^\\]]*)\\])?`)
let BOUND = new RegExp(`^\\$(${SEG})=(.*)$`, 's')
// The operators, longest first so `<=` is not read as `<`, `<-` not as `<`.
let OPS = /^(!=|~=|<=|>=|->|<-|<|>|==|=~|=)/
// The spellings the writer meant: `==` is `=`, and `=~` is the contains
// operator `~=`, the match the grammar already has.
let WRITTEN_AS: Record<string, string> = { '==': '=', '=~': '~=' }

// The spine every entity carries, and the id it holds there.
let SPINE = 'entity'
let EID = 'eid'

// A clause in a spelling the grammar does not have. One that can mean only one
// thing (`!.p`, `.p~v`, `.fields:p`) is read as it; `.p!=` and `.p=` with no
// value could mean something else, and are refused by the nearest form.
// The summary is fixed grammar guidance. Details may quote caller input.
class SyntaxIssue extends SyntaxError {
  constructor(message: string, readonly summary = message) {
    super(message)
  }

  placed(from: number, to: number): SyntaxEdit {
    return new SyntaxEdit(this.message, from, to, undefined, from, this.summary)
  }
}

class SyntaxEdit extends SyntaxIssue {
  constructor(
    message: string,
    readonly from: number,
    readonly to: number,
    readonly replacement?: string,
    readonly at = from,
    summary?: string,
  ) {
    super(message, summary)
  }

  shifted(offset: number): SyntaxEdit {
    return new SyntaxEdit(
      this.message,
      this.from + offset,
      this.to + offset,
      this.replacement,
      this.at + offset,
      this.summary,
    )
  }
}

// The summary is all a refusal report keeps, so each spelling has its own.
let spelled = (
  token: string,
  one: string,
  summary: string,
  why = '',
) => {
  let at = [...token].findIndex((c, i) => c != one[i])
  return new SyntaxEdit(
    `${token} is written ${one}${why}`,
    0,
    token.length,
    one,
    at < 0 ? token.length : at,
    summary,
  )
}

let needsText = (path: string): SyntaxIssue =>
  new SyntaxIssue(
    `${path} uses ~=, which needs text after it. For example, ${path}~=cake`,
    '~= needs text after it',
  )

let quotedText = (token: string): string =>
  `"${token.replace(/["\\]/g, '\\$&')}"`

// Keep the path and operand of a malformed comparison. When the token has
// no recognizable comparison, show how to search for it literally.
let unknown = (
  token: string,
  head: string,
  rest: string,
  compares: boolean,
) => {
  // `!~cake`, `!~=cake`: the grammar has no opposite of `~=`, and `=cake`
  // would ask something else.
  let part = compares && rest.match(/^(!~=?|[*^$]=)(.+)$/s)
  if (part) {
    let near = `${head}~=${part[2]}`
    let why = part[1].startsWith('!')
      ? `No operator leaves out a substring. ${near} finds the rows that ` +
        'contain it, to leave out of the rest'
      : `${
        part[1]
      } is no operator here. ${near} finds the text anywhere in the value`
    return new SyntaxEdit(
      why,
      0,
      token.length,
      near,
      head.length,
      part[1].startsWith('!')
        ? 'No operator leaves out a substring'
        : 'A match on part of a value is written ~=',
    )
  }
  let operand = rest.replace(/^[^\w\s.'"-]+/, '')
  if (compares && operand && operand != rest) {
    return spelled(
      token,
      `${head}=${operand}`,
      'Unknown operator after a property',
    )
  }
  return new SyntaxEdit(
    `Expected an operator after ${head}. To search for ${token}, quote it.`,
    0,
    token.length,
    quotedText(token),
    head.length,
    'Expected an operator after the path',
  )
}

// A component written as prose and bundles write it. One property given one
// value, `.space{slug="chata"}` or `.app{name:"menu"}`, says one thing, and
// reads as the clause it means (`.space.slug="chata"`); anything else
// (`.doc{title}`, a property of a property) is refused with the clause the
// property is queried by. A comma splits the line before a token reaches
// here, so it holds one.
let BRACES = 'A property is written after a dot, not in braces'
let braced = (token: string, comp: string, rest: string): string => {
  let contains = rest.match(/^\{\s*([\w$]+)\s*~=?\s*(.*?)\s*\}$/s)
  if (contains) {
    throw spelled(token, `.${comp}.${contains[1]}~=${contains[2]}`, BRACES)
  }
  let [, prop, value] =
    rest.match(/^\{\s*([\w$]+)(?:\s*[:=]\s*(.+?))?\s*\}$/s) ??
      rest.match(/^\{\s*([\w$]+)\s*$/) ??
      []
  if (!prop) {
    throw new SyntaxIssue(
      `not a clause: ${token}; a property is queried as .${comp}.<prop>=<value>`,
      'Expected a property as .component.property=value',
    )
  }
  let said = `.${comp}.${prop}${value == null ? '' : `=${value}`}`
  if (value == null || comp.includes('.')) throw spelled(token, said, BRACES)
  return said
}

// ---- qualifiers ----

// One argument of a bracket: `<=3` (an operator and a value), `key=v`, or a
// bare word. Which of these it accepts is up to the clause.
let QUAL = new RegExp(`^(${WORD})?(!=|<=|>=|<|>|=)(.*)$`, 's')
let qualifiers = (inside: string): Qual[] =>
  splitOutside(inside, ',').map((raw) => {
    let s = raw.trim()
    if (!s) {
      throw new SyntaxIssue(
        `an empty qualifier: [${inside}]`,
        'Expected a qualifier',
      )
    }
    let m = s.match(QUAL)
    if (!m) return { value: stripQuotes(s) }
    let [, key, op, v] = m
    return { ...(key ? { key } : {}), op, value: stripQuotes(v.trim()) }
  })

// A clause that takes no qualifier refuses one by name — a bracket it does not
// read is never dropped, because the caller meant something by it.
let refuse = (word: string, quals: Qual[], raw: string | undefined) => {
  if (quals.length) {
    throw new SyntaxIssue(
      `.${word} takes no qualifier: [${raw}]`,
      'This clause takes no qualifier',
    )
  }
}

// The walk's one qualifier: its depth cap, `<=N`, of at least one hop, or the
// word `cut`, read before this. With no bracket this helper is not called: only
// an explicit cap sets a depth.
let cap = (word: string, quals: Qual[]): number => {
  if (!quals.length) return WALK_DEPTH
  let [q, ...more] = quals
  if (more.length || q.key || q.op != '<=' || !/^\d+$/.test(q.value)) {
    throw new SyntaxIssue(
      `a walk takes one depth cap: .${word}[<=3]->T-42`,
      'A walk takes one depth cap',
    )
  }
  let n = Number(q.value)
  if (n < 1) {
    throw new SyntaxIssue(
      `a walk needs at least one hop: <=${q.value}`,
      'A walk needs at least one hop',
    )
  }
  return n
}

// ---- directive helpers ----

let path = (raw: string): string[] => raw.split('.')

let STRAY_NAMES: Record<string, string> = {
  "'": 'apostrophe',
  '"': 'double quote',
  '\\': 'backslash',
}

let strayName = (name: string, offset = 0) => {
  let stray = /['"\\]/g
  let first = stray.exec(name)
  if (!first) return
  let clean = name.replace(stray, '')
  if (!PATH.test(clean)) return
  let start = offset + first.index
  let character = STRAY_NAMES[first[0]]
  throw new SyntaxEdit(
    `Unexpected ${character} ${
      JSON.stringify(first[0])
    } in ${name}. Use ${clean}.`,
    start,
    start + 1,
    '',
    start,
    `Unexpected ${character} in a query name`,
  )
}

// A property path written as a directive's value names each step: a stray dot
// (`.order=.num`, `.tally=filed.`) leaves an empty one, which no vocabulary
// can read, so the directive refuses it with what it takes.
let whole = (raw: string): boolean => path(raw).every(Boolean)
let ORDER = '.order takes a property as comp.prop with no leading dot, ' +
  '- first for descending (.order=-created.at, .order=entity.num), ' +
  'or a ranking (hot; search with words; similar with .near)'
let oneField = (directive: string, value: string, offset: number) => {
  if (!value.includes(',')) return
  let fields = value.replace(/^-/, '')
  let at = value.indexOf(',')
  throw new SyntaxEdit(
    `Unexpected comma "," after ${value.slice(0, at)}. ` +
      `.${directive} takes one property. To return several, write ` +
      `.fields=${fields}. Every projected row already includes entity.eid.`,
    offset + at,
    offset + value.length,
    '',
    offset + at,
    `Unexpected comma in .${directive}, which takes one property`,
  )
}
let ORDER_SUFFIX = /^(.*):(asc|desc)$/i
let ordered = (field: string): string | undefined => {
  let suffix = ORDER_SUFFIX.exec(field)
  if (!suffix || !PATH.test(suffix[1])) return
  let path = suffix[1].replace(/^\./, '')
  return `${suffix[2].toLowerCase() == 'desc' ? '-' : ''}${path}`
}
let orderSpelling = (token: string) => {
  let order = ordered(token)
  if (!order) return
  throw spelled(token, `.order=${order}`, 'An order is written with .order=')
}

// The order's one qualifier, `[last]`: an entity with no value for the
// property comes after every one with a value, either way. A ranking leaves no
// entity without a value, so it takes none.
let LAST = '.order[last]=doc.title puts the entities with no title last'
let last = (token: string, val: string, quals: Qual[]): { last?: true } => {
  if (!quals.length) return {}
  let [q, ...more] = quals
  if (more.length || q.key || q.op || q.value != 'last') {
    throw new SyntaxIssue(
      `${token}: the one qualifier .order takes is last: ${LAST}`,
      LAST,
    )
  }
  if (!val.includes('.')) {
    throw new SyntaxIssue(
      `${token}: a ranking has no empty values; ${LAST}`,
      'A ranking takes no qualifier',
    )
  }
  return { last: true }
}

// The reserved names whose whole meaning is presence: `.count` counts, `.refs`
// references anything.
let PRESENCE: Record<string, Clause> = {
  count: { kind: 'count' },
  refs: { kind: 'refs', op: '!', value: '' },
}
// And the one whose absence means something of its own: `!refs` references
// nothing.
let ABSENCE: Record<string, Clause> = {
  refs: { kind: 'refs', op: '=', value: '' },
}

// The entity a cursor names, read from its number or its human id (the same
// number with a display prefix); `undefined` for anything else, so a caller
// refuses a cursor it cannot read rather than silently restarting from the
// front. `.after=` and an HTTP endpoint's own `after=` parameter are read by
// this one function. A full SHA is an eid, even one whose digits are all
// decimal.
export let cursor = (val: string): number | undefined =>
  SHA.test(val) ? undefined : parseId(val)?.num
let SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

// A component name with a prefix character, or null when the token has none.
// `!comp` and `.comp` are ordinary predicates — absence and presence are
// questions any evaluator answers from stored data — and the rest mean
// something only a write or a rule engine can act on. `-comp` is the newest of
// them: absence is a question about a row, a removal is a question about the
// write that took it away, and no amount of reading the stored rows tells them
// apart.
let sigil = (token: string, opts: ParseOpts): Clause[] | null => {
  let plain = token.match(PLAIN)
  if (plain) {
    let word = plain[1]
    // A colon also fits a package label, so `.created.at:desc` lands here.
    if (word.includes('.') && word.includes(':')) orderSpelling(token)
    return [PRESENCE[word] ?? pres(word)]
  }
  if (token.startsWith('.')) return null
  let dot = token.match(DOTTED)
  if (dot) return parseDot(dot[1] + dot[2], opts)
  // Read as words, it searched every text for them and found nothing: the
  // box's transcripts took 12 s to rank `entry session` and an id (T-5564).
  let negated = token.match(NEGATED)
  if (negated) {
    let [, path, written, value] = negated
    let op = WRITTEN_AS[written] ?? written
    if (OPPOSITE[op]) {
      throw spelled(
        token,
        `.${path}${OPPOSITE[op]}${value}`,
        'A ! marks a name alone; a value is left out with !=',
      )
    }
    throw new SyntaxIssue(
      `${token}: a ! marks a name alone, as in !${path}, and ${op} has no opposite`,
      'A ! marks a component or property alone',
    )
  }
  // Reads take a hash-prefixed id as an identity predicate. Rules and stored
  // query rewrites keep the resource spelling.
  let eid = handleEid(token)
  if (eid) {
    return opts.hashResources || opts.text === false
      ? [{ kind: 'resource', comp: token.slice(1) }]
      : [eq('entity.eid', eid)]
  }
  let m = token.match(SIGIL)
  if (!m) return null
  let [, mark, word] = m
  if (mark == '!') {
    return [
      ABSENCE[word] ??
        { kind: 'pred', path: path(word), op: '=', value: scalar('') },
    ]
  }
  if (mark == '?') {
    return [{ kind: 'pred', path: path(word), op: '?', value: null }]
  }
  if (mark == '+') return [{ kind: 'ensure', comp: word }]
  if (mark == '+!') return [{ kind: 'gate', comp: word }]
  if (mark == '*') return [{ kind: 'mutable', comp: word }]
  if (mark == '#') return [{ kind: 'resource', comp: word }]
  if (mark == '-') return [{ kind: 'gone', comp: word }]
  return [{ kind: 'var', name: word }]
}

let pres = (word: string): Clause => ({
  kind: 'pred',
  path: path(word),
  op: '!',
  value: null,
})

// A reverse filter's head and the child predicate after its `!`
// (`.comments!.doc.title=x`); a prefix character written before a path with a
// value (`+doc.title=$x`); a prefix character before a bracket, which no
// prefixed name takes (`?doc[x]`); a second clause run onto the first with no
// `&` (`.meeting?doc`).
let REVERSE = new RegExp(`^\\.?(${WORD})!\\.(.+)$`, 's')
let WRITTEN = new RegExp(`^([+*])((?=${NAME}).*)$`, 's')
let BRACKETED = new RegExp(`^(\\+!|[!+*#$?])(?=${NAME})[^\\s]*\\[`)
let WANTED = new RegExp(`^\\?(?=${NAME})`)

// The `.edges` rider in each of its spellings (`.edges`, `.edges[cites,via]`,
// `.edges.peers=doc.title`, `.edges.limit=200`) asked a server to carry each
// row's edges back, and no server has fetched them since the subscription
// server went. Kept releases still send it, so it reads as no clause at all:
// an edge is an entity, and `.cites&.edge.from=T-1` reads one as a row.
let RIDER = /^(?:\.edges!?|\.?edges(?:\[.*\]!?|\.(?:peers|limit)=.*))$/s

// A directive whose value follows a colon or sits in parentheses. A colon also
// joins a package to its component (`.order:line`), so after `order` it is read
// this way only before a space, a `-`, or a value that ends in its direction.
let TOLD =
  /^\.(?=fields[:(]|limit[:(]\s*\d|order(?::[\s-]|:.+:(?:asc|desc)$|\())(fields|limit|order)(?::(.*\S)|\(([^()]*\S)\s*\))$/s
// The same, still open: the space after it belongs to its value.
let TELLING = /^\.(?:fields|limit|order):\s*$/
let CALLED = /^\.(?:fields|limit|order)$/

// One token to the clauses it contributes, or null when it is not a clause at
// all (a bare word) — which the caller reads as a text term. A directive is one
// clause; an ordinary predicate is one clause too.
export let parseDot = (
  token: string,
  opts: ParseOpts = {},
  aliases = true,
): Clause[] | null => {
  // A `!` before a child path negates the reverse existential, not its leaf.
  // Whether the leading name is an association is still for the binder to say.
  let reverse = token.match(REVERSE)
  if (reverse) {
    let childToken = `.${reverse[2]}`
    let inner
    try {
      inner = parseDot(childToken, opts, false)
    } catch (error) {
      if (error instanceof SyntaxEdit) {
        throw error.shifted(token.length - childToken.length)
      }
      throw error
    }
    if (inner?.length == 1 && inner[0].kind == 'pred') {
      let names = reverse[1].split('.')
      let child = inner[0]
      let c: Clause = child.not || child.where
        ? {
          kind: 'pred',
          path: [names.pop()!],
          op: '!',
          value: null,
          where: child,
          not: true,
        }
        : { ...child, path: [names.pop()!, ...child.path], not: true }
      for (let name of names.reverse()) {
        c = { kind: 'pred', path: [name], op: '!', value: null, where: c }
      }
      return [c]
    }
    throw new SyntaxIssue(
      `a reverse filter needs a child predicate: ${token}`,
      'A reverse filter needs a child predicate',
    )
  }
  if (RIDER.test(token)) return []
  // A directive written as a label or a call: `.fields:doc.title`,
  // `.order:-created.at`, `.limit(5)`.
  let told = aliases && token.match(TOLD)
  if (told) {
    let [, name, labelled, called] = told
    let said = (labelled ?? called).trim()
      .replace(/\s*,\s*/g, ',')
      .replace(/\s+(asc|desc)$/i, ':$1')
    return parseDot(`.${name}=${said}`, opts)
  }
  let marked = sigil(token, opts)
  if (marked) return marked
  // `$x=5` — a variable and the value bound to it. A query consisting of
  // nothing but these is a set of bindings, which is what the arguments to a
  // template invocation are (`+foo.bar=$x` merged with `$x=5`).
  let bound = token.match(BOUND)
  if (bound) {
    return [{ kind: 'var', name: bound[1], value: value(bound[2]) }]
  }
  // A prefix character marks a whole component name (`+doc`), and it marks a
  // PATH carrying an operator just the same (`+doc.title=$x`): the prefix means
  // the component is written, and the property beside it names which part of
  // it. The gate is left out — an absence has no value to write.
  let written = token.match(WRITTEN)
  if (written) {
    let [, mark, rest] = written
    let inner = parseDot(`.${rest}`, opts)
    let c = inner?.length == 1 ? inner[0] : undefined
    if (!c || c.kind != 'pred' || c.op != '=' || !c.value) {
      throw new SyntaxIssue(
        `a written word takes a value: ${mark}doc.title=Dune`,
        'A written word takes a value',
      )
    }
    if (c.path.length != 2) {
      throw new SyntaxIssue(
        `a written word names a component and a property: ${token}`,
        'A written word names a component and a property',
      )
    }
    // A property holds one value, so a list or a range here would write
    // nothing; the author meant a literal and is told how to say one.
    if (c.value.kind == 'list' || c.value.kind == 'range') {
      throw new SyntaxIssue(
        `a written word takes one value, and ${token} is a ${c.value.kind}; ` +
          `quote a value with a comma or .. in it: ${mark}doc.body="Hi, there."`,
        'A written word takes one value',
      )
    }
    let [comp, prop] = c.path
    return [
      mark == '+'
        ? { kind: 'ensure', comp, prop, value: c.value }
        : { kind: 'mutable', comp, prop, value: c.value },
    ]
  }
  // A bracket belongs to a path, and a prefix character marks a whole component
  // name: `?doc[x]` is a broken clause, never a search term.
  if (BRACKETED.test(token)) {
    throw new SyntaxEdit(
      `not a clause: ${token}. A prefix takes a whole component, with no bracket`,
      0,
      token.length,
      token.slice(0, token.indexOf('[')),
      token.indexOf('['),
      'A prefixed component takes no bracket',
    )
  }
  // The `.` prefix is accepted everywhere and required nowhere: it keeps a URL
  // query string's filters apart from its `page` and `per` parameters, and a
  // rule that never appears in a URL can leave it off.
  let h = token.match(HEAD)
  if (token.startsWith('.') || h) {
    let name = token.match(/^[^=<>!~?\[{}]+/)?.[0]
    if (name && (token.startsWith('.') || name.length < token.length)) {
      strayName(name.replace(/-$/, ''))
    }
  }
  if (!h) return null
  let [head, pathStr, bracket] = h
  let rest = token.slice(head.length)
  let dotted = token.startsWith('.')
  let quals = bracket == null ? [] : qualifiers(bracket)
  let segs = pathStr.split('.')

  if (!dotted && (rest == '!' || rest == '?')) {
    throw spelled(
      token,
      `${rest == '!' ? '.' : '?'}${pathStr}`,
      'Presence is written .component, and an optional component ?component',
    )
  }

  if (!rest || rest == '!') {
    // A leading dot and no operator: presence.
    // Kept releases speak suffix presence (T-122930). Read it here so every
    // query door, subscriptions and strict matches share its answer.
    if (!dotted && bracket == null) return null
    refuse(pathStr, quals, bracket)
    return [PRESENCE[pathStr] ?? pres(pathStr)]
  }
  if (rest == '?') {
    refuse(pathStr, quals, bracket)
    return [{ kind: 'pred', path: segs, op: '?', value: null }]
  }
  let o = rest.match(OPS)
  if (!o) {
    if (bracket == null && rest == '{}') return parseDot(`.${pathStr}`, opts)
    if (dotted && rest.startsWith(';')) {
      throw new SyntaxIssue(
        'A semicolon separates the bundles of a batch: write a space after ' +
          'it and open each bundle with a clause, as in ' +
          '$t .task; .comment.target=$t. A query answers a ' +
          'batch; a subscription or a saved query is one bundle.',
      )
    }
    // `doc.title~copy` is a clause short of its `~=`, not a word: searched,
    // it matched the words doc, title and copy, and nothing it meant.
    if (!dotted && bracket == null && !rest.startsWith('~')) return null
    if (rest.startsWith('{')) {
      let said = braced(token, pathStr, rest)
      if (bracket != null) throw spelled(token, said, BRACES)
      return parseDot(said, opts)
    }
    // `.meeting?doc`: a second clause, `?doc`, with no `&` before it.
    if (WANTED.test(rest)) {
      return [head, rest].flatMap((one) => parseDot(one, opts) ?? [])
    }
    // `.web.url~cloudflare`: a match on part of a value, short of its `=`.
    // With nothing after it, what it was to match is somewhere else.
    if (rest.startsWith('~')) {
      let meant = `${dotted ? '' : '.'}${head}~=${rest.slice(1)}`
      if (rest.length > 1) return parseDot(meant, opts)
      throw spelled(token, meant, '~= needs text after it')
    }
    if (dotted && bracket == null) orderSpelling(token)
    throw unknown(token, head, rest, segs.length > 1 || pathStr == 'fields')
  }
  let op: string = WRITTEN_AS[o[1]] ?? o[1]
  if (aliases && dotted && op == '=') {
    if (pathStr == 'sort') pathStr = 'order'
    if (pathStr == 'take') pathStr = 'limit'
    if (pathStr == 'with' || pathStr == 'select') pathStr = 'fields'
    if (pathStr == 'group') {
      throw new SyntaxIssue(
        'Use .tally=component.property for counts grouped by a property. ' +
          'Leave out .group= and .count. For example .attachment.group .tally=attachment.group.',
      )
    }
    if (pathStr == 'where') {
      throw new SyntaxIssue(
        'Drop .where= and write the filter directly, for example .task.status=open.',
      )
    }
  }
  let rawValue = rest.slice(o[1].length)
  // `.p<-1` is less-than a negative number, not a walk to the entity `1`.
  if (op == '<-' && /^\d+(\.\d+)?$/.test(rawValue)) {
    op = '<'
    rawValue = `-${rawValue}`
  }
  let val = stripQuotes(rawValue)
  let start = head.length + o[1].length + Number(isQuoted(rawValue))

  // The walk: `.requires[<=3]->T-42` selects what reaches T-42 through at most
  // three `requires`; `<-` walks the other way. One entity, by any id.
  if (op == '->' || op == '<-') {
    if (!val || val.includes(',')) {
      throw new SyntaxIssue(
        `a walk names one entity: .${pathStr}[<=3]->T-42`,
        'A walk names one entity',
      )
    }
    let [only] = quals
    let cut = quals.length == 1 && !only.op && only.value == 'cut' &&
      true as const
    return [{
      kind: 'walk',
      path: segs,
      dir: op as Dir,
      depth: quals.length && !cut ? cap(pathStr, quals) : undefined,
      ...cut ? { cut } : {},
      target: val,
    }]
  }
  // Rankings and the reverse-union: a value or presence, never a filter.
  if (pathStr == 'order' && op == '=') {
    oneField(pathStr, val, start)
    strayName(val.replace(/^-/, ''), start + Number(val.startsWith('-')))
    // `.order=created.at:desc`: the direction in words.
    val = ordered(val) ?? val
    if (!whole(val.replace(/^-/, ''))) {
      throw new SyntaxIssue(`${token}: ${ORDER}`, ORDER)
    }
    return [{ kind: 'order', value: val, ...last(token, val, quals) }]
  }
  // Nothing else takes a qualifier yet.
  refuse(pathStr, quals, bracket)

  if (pathStr == 'near' && op == '=') return [{ kind: 'near', value: val }]
  if (pathStr == 'refs') {
    if (op == '=' && !val.trim()) {
      throw new SyntaxIssue(
        `${token} is written !refs for absence. ` +
          `Stores require a target for .refs. ${BACKLINKS}`,
        '.refs= needs a target. Use !refs for absence',
      )
    }
    if (op == '=') return [{ kind: 'refs', op: '=', value: val }]
    throw new SyntaxIssue(BACKLINKS)
  }
  // `.distinct=prop` / `.tally=prop` — an aggregate over one property. The
  // property stays raw segments; whether it is a single property or an invalid
  // path is schema.
  if (pathStr == 'distinct' || pathStr == 'tally') {
    if (op == '=') {
      oneField(pathStr, val, start)
      strayName(val, start)
    }
    if (op != '=' || !whole(val)) {
      throw new SyntaxIssue(
        `.${pathStr} names a property as comp.prop, with no leading dot: ` +
          `.${pathStr}=filed.project`,
        'Expected a property as comp.prop with no leading dot',
      )
    }
    return [{ kind: pathStr, path: path(val) }]
  }
  // `.fields=pin.x,pin.z~` — the projection; a trailing `~` keeps a property
  // from waking a subscription. Each property stays raw segments.
  if (pathStr == 'fields') {
    // `.fields=*` asks for every component, as `*` alone does.
    if (op == '=' && val.split(',').includes('*')) return [{ kind: 'every' }]
    let fields = val.split(',').map((seg) => {
      let wake = !seg.endsWith('~')
      let name = wake ? seg : seg.slice(0, -1)
      strayName(name, start)
      // The list already projects fields without filtering, so the `?`
      // used for a standalone clause does not belong on a list entry.
      if (name.startsWith('?') && PATH.test(name.slice(1))) {
        throw new SyntaxEdit(
          '.fields already selects what to return without filtering. ' +
            `Use ${seg.slice(1)} without the leading ?.`,
          start,
          start + 1,
          '',
          start,
          'A .fields entry does not take a leading ?',
        )
      }
      start += seg.length + 1
      return { path: path(name.replace(/^\./, '')), wake }
    })
    if (fields.some((f) => !f.path.every(Boolean))) {
      throw new SyntaxIssue(
        '.fields takes a comma-separated list of components or properties, ' +
          'for example .fields=pin.x,pin.y',
      )
    }
    if (op != '=') {
      throw spelled(token, `.fields=${rawValue}`, '.fields is written with =')
    }
    return [{ kind: 'fields', fields }]
  }
  // `.limit=200` — how many rows at most. A bound that was guessed is worse
  // than none, so a non-integer is refused rather than dropped.
  if (pathStr == 'limit') {
    if (op != '=' || !/^\d+$/.test(val)) {
      // `.limit={5}`, `.limit="5"`, `.limit>5`: one whole number, misspelled.
      let n = val.match(/^\W*(\d+)\W*$/)?.[1]
      let why = ': .limit takes a whole number'
      if (n) {
        throw spelled(token, `.limit=${n}`, '.limit takes a whole number', why)
      }
      throw new SyntaxIssue('.limit takes a whole number: .limit=200')
    }
    return [{ kind: 'limit', n: Number(val) }]
  }
  // `.after=13882` / `.after=T-13882` / `.after=<eid>` name the anchor
  // entity, including one with no human number. Evaluation locates its place
  // in the requested order.
  if (pathStr == 'after') {
    if (op != '=' || !val.trim()) {
      throw new SyntaxIssue(
        '.after takes an entity number or eid. Use .after=T-13882 or .after=<full eid>.',
      )
    }
    let n = cursor(val)
    return [n == null ? { kind: 'after', eid: val } : { kind: 'after', n }]
  }
  if (op == '=' || op == '!=') {
    if ((pathStr == EID || pathStr == `${SPINE}.${EID}`) && !val.trim()) {
      throw new SyntaxIssue(
        `${token} needs an entity id, for example .entity.eid${op}#3b5bc70420. ` +
          'Copy entity.eid from a result, or use bare search words or ' +
          '.doc.title~="part of the title" to find the entity first.',
        'Expected an entity id',
      )
    }
    if (!rawValue) {
      // An empty `.in=` (the platform's app rider) asks for its app; it is
      // not a presence test.
      if (op == '=' && pathStr == 'in') {
        throw new SyntaxIssue(
          '.in= needs an app after it, for example .doc&.in=recipes to read the recipes app',
          '.in= needs an app',
        )
      }
      if (op == '=') {
        throw spelled(
          token,
          `!${pathStr}`,
          'Absence is written !component.property',
        )
      }
      throw spelled(
        token,
        `.${pathStr}`,
        '!= needs a value',
        ' for presence. != needs a value.',
      )
    }
  }

  // An ordinary predicate. Contains (`~=`) is deliberately literal, so its
  // value is one raw scalar; every other form parses list and range structure
  // outside quotes.
  // Every entity has one eid, on its spine, so `.eid=T-7` can mean only
  // `.entity.eid=T-7`.
  if (pathStr == EID) segs = [SPINE, EID]
  if (op == '~=') {
    if (opts.requireContainsValue && !rawValue) throw needsText(`.${pathStr}`)
    return [{ kind: 'pred', path: segs, op, value: scalar(val) }]
  }
  return [{ kind: 'pred', path: segs, op: op as Op, value: value(rawValue) }]
}

// ---- tokenizing a whole query ----

let QUERY_STRING = new RegExp(`^\\?(?!${NAME})`)

/** A line without the `?` a query string opens with, and any `&` after it. A
 * `?` before a word is the grammar's own (`?doc` asks for a component), so it
 * stays, whichever way the name is written (`?@yaks/model:cost`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(bareLine('?&.doc'), '.doc')
 * assertEquals(bareLine('?doc'), '?doc')
 * assertEquals(bareLine('?@yaks/model:cost'), '?@yaks/model:cost')
 * ```
 */
export let bareLine = (line: string): string =>
  line.replace(QUERY_STRING, '').replace(/^&+/, '')

// Keep the quoted value of a misspelled contains predicate together so the
// parser can show the corrected clause.
let SHORT_CONTAINS = new RegExp(
  `(?:^|[(&|\\s])\\.?${WORD}(?:\\{[\\w$]+)?!?~$`,
)

// The token split: whitespace and `&` both end a token; a quoted run is one
// token even across them, and so is a bracket on a path. A quote opens only at
// a token's start or immediately after an operator, so an apostrophe inside a
// word (`jeff's`) stays a letter; a bracket opens only after a bare path, so
// one inside a value is just a character of the value. An unclosed quote or
// bracket is refused: the rest of the query was not what the caller meant.
// A `(` opening a token starts a group: everything to its matching `)` is one
// token, parsed on its own (parse below), so `|` and `&` inside it bind there.
// A `|` outside quotes, brackets and groups is its own token, the OR separator.
type Token = { text: string; at: number }

let lexed = (q: string, commas = false): Token[] => {
  let out: Token[] = []
  let cur = ''
  let quote = ''
  let bracket = false
  let depth = 0
  let emit = (end: number) => {
    if (cur) out.push({ text: cur, at: end - cur.length })
    cur = ''
  }
  for (let i = 0; i < q.length; i++) {
    let c = q[i]
    if (commas && !quote && !bracket && c == '，') c = ','
    if (quote) {
      cur += c
      if (c == '\\' && i + 1 < q.length) cur += q[++i]
      else if (c == quote) quote = ''
    } else if (depth) {
      if (
        (c == '"' || c == "'") &&
        (/[=<>,(\s&|]$|\.\.$|=~$/.test(cur) || SHORT_CONTAINS.test(cur))
      ) quote = c
      else if (c == '(') depth++
      else if (c == ')') depth--
      cur += c
    } else if (bracket) {
      cur += c
      if (c == ']') bracket = false
    } else if (
      (c == '"' || c == "'") &&
      (/^$|[=<>,]$|\.\.$|=~$/.test(cur) || SHORT_CONTAINS.test(cur))
    ) {
      quote = c
      cur += c
    } else if (c == '(' && (!cur || CALLED.test(cur))) {
      depth = 1
      cur += c
    } else if (c == '[' && PATH.test(cur)) {
      bracket = true
      cur += c
    } else if (c == '|') {
      emit(i)
      out.push({ text: c, at: i })
    } else if (/\s/.test(c) && TELLING.test(cur)) {
      cur += c
    } else if (c == '&' || /\s/.test(c)) {
      emit(i)
    } else cur += c
  }
  if (quote || bracket || depth) {
    let what = quote ? 'quote' : bracket ? 'bracket' : 'group'
    throw new SyntaxEdit(
      `unclosed ${what}`,
      q.length,
      q.length,
      quote || (bracket ? ']' : ')'.repeat(depth)),
    )
  }
  emit(q.length)
  return out
}

/** A query’s tokens, with quoted values, path brackets and groups kept whole.
 * `|` is its own token; whitespace and `&` separate tokens. */
export let lex = (q: string): string[] => lexed(q).map((part) => part.text)

export let tokens = (q: string): string[] => {
  try {
    return lex(q)
  } catch (error) {
    if (error instanceof SyntaxEdit) throw described(q, {}, error)
    throw error
  }
}

/**
 * Query lines joined so that each narrows the whole of the others. `&` binds
 * tighter than `|`, so a line joined bare onto `.a|.b` would narrow `.b` alone;
 * a line holding a top-level `|` is grouped first. Blank lines are dropped.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { conjoin } from '@yaks/query'
 *
 * assertEquals(conjoin('.a|.b', '.c', ''), '(.a|.b)&.c')
 * assertEquals(conjoin('.a|.b'), '.a|.b')
 * ```
 */
export let conjoin = (...lines: string[]): string => {
  let ls = lines.map((l) => l.trim()).filter(Boolean)
  return ls
    .map((l) => ls.length > 1 && tokens(l).includes('|') ? `(${l})` : l)
    .join('&')
}

/** A line's tokens ({@link tokens}) written back as one line: `&` between
 * clauses, nothing around the `|` that separates two arms. */
/// untokens(['.doc', '.task', '|', '.recipe']) -> '.doc&.task|.recipe'
/// untokens(tokens('.a .b|.c')) -> '.a&.b|.c'
export let untokens = (segs: string[]): string =>
  segs.reduce(
    (line, seg, i, all) =>
      line + (i && seg != '|' && all[i - 1] != '|' ? '&' : '') + seg,
    '',
  )

/** How `parse` should read the query it is given. */
export type ParseOpts = {
  /** Whether a bare word is a full-text term (default true). Strict matches
   * pass `false`, which also keeps hash-prefixed identities as rule resources. */
  text?: boolean
  /** Preserve hash-prefixed IDs as resource clauses when rewriting a stored
   * query, which may also contain full-text terms. */
  hashResources?: boolean
  /** Require an operand after `~=`. An explicit empty string tests presence,
   * and app reads and stored queries can omit the operand for the same test. */
  requireContainsValue?: boolean
}

// A token that has already taken an operator, so every comma after it is part
// of its value rather than a separator: a predicate, a written word
// (`+doc.body=`, `*doc.body=`), a bound variable (`$x=`) or an absence
// misspelled with one (`!doc.title=`), refused whole.
let VALUED = new RegExp(
  `^[.+*$!]?${WORD}(?:\\[[^\\]]*\\])?(?:!=|~=?|<=|>=|->|<-|<|>|=)|^\\.fields[:(]`,
)

/**
 * Whether a token has taken an operator, so a comma after it is part of its
 * value rather than a separator between clauses.
 *
 * ```ts
 * import { valued } from '@yaks/query'
 * valued('.task.status=open') // true
 * valued('.entity') // false
 * ```
 */
export let valued = (tok: string): boolean => VALUED.test(tok)

// The clause parts of one token. A `,` between clauses is an optional
// separator; a `,` inside a value means any-of, and position is what tells them
// apart: commas separate until a clause takes an operator, and from there the
// rest of the token is that clause's value (`.entity,+!created` is two clauses,
// `.p=a,b` is one). A comma inside a path's bracket belongs to the bracket. A
// comma at the edge of a value with a bare word on the other side (`.p=a, b`,
// `.p=a ,b`) or nothing (`.p=a,`) is neither: it is a list broken by a space,
// and is refused. With a clause on the other side (`.p=a, .q=b`,
// `.p=a, #Actor`) it is the optional separator it looks like.
// The widest projection is `*`, and `?*`, which asks for every component the
// way `?doc` asks for one.
let EVERY = new Set(['*', '?*'])
let clauseish = (tok: string): boolean => {
  let first = splitOutside(tok.replace(/^,+/, ''), ',', true)[0]
  if (EVERY.has(first) || /^["']/.test(first)) return true
  try {
    return parseDot(first) != null
  } catch (error) {
    // The clause reports its error at its own position when read.
    if (error instanceof SyntaxIssue) return true
    throw error
  }
}
let parts = (tok: string, prev?: string, next?: string): string[] => {
  // A group is one term; its commas belong to the clauses inside it.
  if (tok.startsWith('(') || !tok.includes(',')) return [tok]
  if (
    tok.startsWith(',') && prev && VALUED.test(prev) && !clauseish(tok)
  ) throw new SyntaxIssue(LIST)
  if (tok.endsWith(',') && VALUED.test(tok) && !(next && clauseish(next))) {
    throw new SyntaxIssue(LIST)
  }
  // The first clause that takes an operator holds the rest as its value,
  // joined once: a list of n values is read in one pass, never re-tested as
  // it grows.
  let pieces = splitOutside(tok.replace(/^,+|,+$/g, ''), ',', true)
  let valued = pieces.findIndex((p) => VALUED.test(p))
  let out = valued < 0
    ? pieces
    : [...pieces.slice(0, valued), pieces.slice(valued).join(',')]
  return out.filter(Boolean)
}

// A kept release's spelling, which parseDot translates rather than refuses:
// suffix presence (`.p!`, `.p?`, T-122930) or the `.edges` rider.
let kept = (tok: string): boolean => {
  let h = tok.startsWith('.') ? tok.match(HEAD) : null
  let rest = h ? tok.slice(h[0].length) : ''
  return rest == '!' || rest == '?' || RIDER.test(tok)
}

// One token to its clauses, noting in `old` each retired spelling it read. A
// bare word is only ever a text term; to name the component instead, write the
// leading dot (`.entity`).
let read = (tok: string, opts: ParseOpts, old: string[]): Clause[] => {
  if (EVERY.has(tok)) return [every()]
  if (tok.startsWith('(')) {
    try {
      let group = fresh(tok.slice(1, -1), opts)
      old.push(...retired(group))
      return group.clauses
    } catch (error) {
      if (error instanceof SyntaxEdit) throw error.shifted(1)
      throw error
    }
  }
  if (!/^["']/.test(tok)) {
    let cs = parseDot(tok, opts)
    if (cs && kept(tok)) old.push(tok)
    if (cs) return cs
    if (opts.text === false) {
      throw new SyntaxEdit(
        `a query takes clauses, not words: ${tok} — quote it to search for it`,
        0,
        tok.length,
        quotedText(tok),
        0,
        'Expected a query clause or quoted text',
      )
    }
  }
  return [text(stripQuotes(tok))]
}

let clauses = (
  partsOfLine: Token[],
  opts: ParseOpts,
  old: string[],
): Clause[] => {
  let toks = partsOfLine.map((part) => part.text)
  return partsOfLine.flatMap(({ text: tok, at }, i) => {
    try {
      if (tok == '~' || ALONE.test(tok)) {
        throw stray(partsOfLine, toks, i, opts).shifted(-at)
      }
      if (tok.endsWith('~') && toks[i + 1]?.startsWith('=')) {
        throw stray(partsOfLine, toks, i + 1, opts).shifted(-at)
      }
      let offset = 0
      return parts(tok, toks[i - 1], toks[i + 1]).flatMap((p) => {
        let start = tok.indexOf(p, offset)
        offset = start + p.length
        try {
          return read(p, opts, old)
        } catch (error) {
          if (error instanceof SyntaxEdit) throw error.shifted(start)
          if (error instanceof SyntaxIssue) throw error.placed(start, offset)
          throw error
        }
      })
    } catch (error) {
      if (error instanceof SyntaxEdit) throw error.shifted(at)
      if (error instanceof SyntaxIssue) throw error.placed(at, at + tok.length)
      throw error
    }
  })
}

// An operator written with spaces around it (`.entity ~= mossvale`) is a token
// of its own: read as a search word it matches nothing, and the clause beside
// it reads as something else, so it is refused with the clause it was part of.
// An operator may come in pieces (`~ =`, `~ =cake`), each one its own token,
// and a `~` short of its `=` meant `~=`.
let ALONE = new RegExp(`${OPS.source}$`)
let PIECE = /^[~!<>=-]+$/
let JOIN = 'An operator joins a property and its value with no spaces'
let stray = (
  positions: Token[],
  toks: string[],
  i: number,
  opts: ParseOpts,
): SyntaxEdit => {
  let before = toks[i - 1]
  let j = i, said = ''
  while (j < toks.length && (j == i || PIECE.test(said))) said += toks[j++]
  let op = said.match(/^[~!<>=-]+/)![0]
  let value = said.slice(op.length)
  if (op == '~=' && before && PATH.test(before)) {
    // A query tool can append clauses for scope, fields or a result limit.
    let nextClause = opts.requireContainsValue && value.startsWith('.') &&
      VALUED.test(value)
    if (!value || nextClause) {
      let at = positions[i].at
      return needsText(before.startsWith('.') ? before : `.${before}`)
        .placed(at, at + toks[i].length)
    }
  }
  if (op.startsWith('~')) op = `~=${op.slice(1).replace(/^=/, '')}`
  let written = toks.slice(before ? i - 1 : i, j).join(' ')
  if (before && value) {
    let corrected = `${before}${op}${value}`
    return new SyntaxEdit(
      `${written} is written ${corrected}: an operator joins a property and its value with no spaces`,
      positions[i - 1].at,
      positions[j - 1].at + toks[j - 1].length,
      corrected,
      positions[i].at,
      JOIN,
    )
  }
  let meant = op.includes('-')
    ? `${before ?? '.requires'}${op}T-42`
    : `${before ?? '.doc.title'}${op}cake`
  let at = positions[i].at
  return new SyntaxEdit(
    `${toks[i]} stands alone: an operator joins a property and its value ` +
      `with no spaces (${meant})`,
    at,
    at + toks[i].length,
    undefined,
    at,
    JOIN,
  )
}

// The retired spellings each tree was read from, kept beside the frozen tree
// rather than in it, so a translated query still deep-equals its current form.
let RETIRED = new WeakMap<And, string[]>()

/**
 * The retired spellings a parsed query was written in: each suffix presence
 * `.p!` or optional `.p?` the parser translated for a kept app release, and
 * each `.edges` rider it read as nothing. A door
 * that records who still sends them can tell when a translation may go
 * (T-123000, M-37853).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { parse, retired } from '@yaks/query'
 *
 * equal(retired(parse('.drill!&.doc?')), ['.drill!', '.doc?'])
 * equal(retired(parse('.a!,.b (.c?|.d)')), ['.a!', '.c?'])
 * equal(retired(parse('.post&.edges[cites]')), ['.edges[cites]'])
 * equal(retired(parse('.drill ?doc !gone')), [])
 * ```
 */
export let retired = (q: And): string[] => RETIRED.get(q) ?? []

/**
 * A query string to its AST, parsed once. The same text asked again returns the
 * same tree, the way a regular expression is compiled once for its source: an
 * evaluator keys its own compiled form on that tree (@yaks/match, @yaks/graph),
 * so a query a page asks every frame is read and planned once, not every frame.
 * The tree is frozen for that reason — it is shared by every caller that asked
 * for the same text — and a caller that wants a different query builds a new
 * tree beside it (the builders in ast.ts), as every compiler here already does.
 *
 * Whitespace and `&` both separate terms, every term
 * stands on its own, and a value containing a space is quoted
 * (`.doc.title~="two words"`); unquoted, `.doc.title~=two words` is the filter
 * `two` plus the search term `words`. Filters and text terms mix the way they do in a
 * search box. A comma between clauses is accepted and means nothing; inside a
 * value it means any-of.
 *
 * A `*` on its own is the widest projection, not a term: it asks for every
 * component of every row selected, and so does `?*`, the way `?doc` asks for
 * one. Only the whole token means that — a trailing `*` on a word (`lemo*`) is
 * still the full-text prefix term it has always been.
 *
 * The empty query selects nothing: an empty string, or one with no clauses,
 * returns a single `never`, so a blank saved query does not load the whole
 * graph.
 */
export let parse = (q: string, opts: ParseOpts = {}): And => {
  let key = `${Number(opts.text === false)}${
    Number(!!opts.requireContainsValue)
  }${Number(!!opts.hashResources)}${q}`
  let hit = parsed.get(key)
  if (hit) {
    // Most recently asked last, so the oldest text is the one evicted.
    parsed.delete(key)
    parsed.set(key, hit)
    return hit
  }
  let ast: And
  try {
    ast = frozen(fresh(q, opts))
  } catch (error) {
    if (error instanceof SyntaxEdit) throw described(q, opts, error)
    throw error
  }
  parsed.set(key, ast)
  if (parsed.size > PARSED) parsed.delete(parsed.keys().next().value!)
  return ast
}

// The trees already read, by text, oldest first. A page that builds a query
// from a moving value (a position, a time) makes a new text every time it
// moves; the bound keeps those from piling up.
let PARSED = 1024
let parsed = new Map<string, And>()

let fresh = (q: string, opts: ParseOpts): And => {
  // `|` is OR and binds looser than the AND of adjacent terms: `.a=1 .b=2|.c=3`
  // is (a and b) or c. A parenthesised group is one term, so `.a=1 (.b=2|.c=3)`
  // is a and (b or c). An empty alternative is refused rather than read as
  // "nothing", which would quietly select nothing.
  let alts: Token[][] = [[]]
  let separator = -1
  for (let part of lexed(q, true)) {
    let { text: tok, at } = part
    if (tok == '|') {
      if (!alts.at(-1)!.length) throw emptyAlternative(at)
      separator = at
      alts.push([])
    } else alts.at(-1)!.push(part)
  }
  let old: string[] = []
  let groups = alts.map((toks) => clauses(toks, opts, old))
  if (separator >= 0 && !alts.at(-1)!.length) {
    throw emptyAlternative(separator)
  }
  let out = groups.length == 1 ? groups[0] : alternation(groups)
  let ast: And = {
    kind: 'and',
    clauses: out.length ? out : [{ kind: 'never' }],
  }
  if (old.length) RETIRED.set(ast, old)
  return ast
}

let emptyAlternative = (at: number) =>
  new SyntaxEdit('an empty alternative beside |', at, at + 1, '')

/** Keep the caller's query in the answer and out of refusal reports. */
export class QuerySyntax extends SyntaxError {
  constructor(message: string, readonly summary: string) {
    super(message)
  }
}

let described = (
  q: string,
  opts: ParseOpts,
  first: SyntaxEdit,
): QuerySyntax => {
  let retry = q
  let error = first
  let suggestion = ''
  for (let i = 0; i < 16 && error.replacement !== undefined; i++) {
    retry = retry.slice(0, error.from) + error.replacement +
      retry.slice(error.to)
    try {
      if (retry.trim() && fresh(retry, opts).clauses[0]?.kind != 'never') {
        suggestion = `\nTry q: ${JSON.stringify(retry.trim())}`
      }
      break
    } catch (next) {
      if (!(next instanceof SyntaxEdit)) break
      error = next
    }
  }
  // The corrections ran into a refusal with no correction of its own: say
  // where the corrected query still fails, so one retry can fix both.
  if (!suggestion && error != first) {
    suggestion = `\nWith that fixed, q: ${JSON.stringify(retry.trim())} ` +
      `still fails:\n${pointed(retry, error, error.message)}`
  }
  if (!suggestion) {
    suggestion =
      '\nWrite each filter as .component or .component.property=value. ' +
      'Separate clauses with spaces, and use .fields=component.property to choose returned fields. ' +
      'For example, q: ".doc.title~=cake .fields=doc.title .limit=10".'
  }
  let message = q[first.at] == '，'
    ? first.message.replace(
      'Unexpected comma ","',
      'Unexpected full-width comma "，"',
    )
    : first.message
  return new QuerySyntax(
    `${pointed(q, first, message)}${suggestion}`,
    `${first.summary} (character ${first.at + 1})`,
  )
}

// A refusal's words, its position, and its line of the query with a caret
// under the character it failed at.
let pointed = (q: string, error: SyntaxEdit, message: string): string => {
  let start = q.slice(0, error.at).lastIndexOf('\n') + 1
  let end = q.indexOf('\n', error.at)
  let source = q.slice(start, end < 0 ? undefined : end)
  let indent = source.slice(0, error.at - start).replace(/[^\t]/g, ' ')
  return `${message} (character ${error.at + 1})\n${source}\n${indent}^`
}

// The alternatives beside `|`, with every directive lifted out to the whole
// query: a directive shapes the answer, wherever it is written, so
// `.a|.b&.limit=2` is at most two of (a or b), never b cut to two. An
// alternative that held nothing but directives leaves nothing to choose by.
let alternation = (groups: Clause[][]): Clause[] => {
  let alts = groups
    .map((g) => g.filter((c) => !directive(c)))
    .filter((g) => g.length)
  return [
    ...(alts.length > 1
      ? [or(...alts.map((g) => g.length == 1 ? g[0] : and(...g)))]
      : alts.flat()),
    ...groups.flatMap((g) => g.filter(directive)),
  ]
}
