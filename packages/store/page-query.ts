// The query grammar shared by an app's HTTP reads and socket subscriptions.
import { bareLine, lex, untokens } from '@yaks/query'

// The riders the page's grammar writes bare and the Store's writes dotted. They
// are the same three words meaning the same three things; only the syntax
// moved (@yaks/query: `.limit=`, `.after=`, and `.entity.eid=` for an address).
let RIDERS: Record<string, string> = {
  id: '.entity.eid',
  limit: '.limit',
  after: '.after',
}

// Where a segment's name ends and its value begins: the operators the grammar
// knows, longest first, so `!=` is not read as `!`. A lone `~` is read as `~=`
// by the parser, so its value is kept whole here too.
let OPERATOR = /^([A-Za-z_.\-[\]][A-Za-z0-9_.\-[\]]*)(!=|~=|<=|>=|<|>|=|~)/

// One value, as the page wrote it. A page builds its own line, so a value may
// be escaped (`search()` escapes what it is given) or plain (a filter typed
// into the source); an escape that will not decode is a value with a stray `%`
// in it and is kept as it stands.
let plain = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// A decoded value the grammar would otherwise read as structure. Tokenizing
// before decoding keeps escaped separators inside their value; quotes then
// keep that value whole when the Store parses it. Already quoted values keep
// their quotes; literal quotes are escaped when an unquoted value needs them.
let glued = (value: string, term = false) =>
  (/[&|]|;$/.test(value) || (!term && /\s/.test(value))) &&
    !/^(['"])[\s\S]*\1$/.test(value)
    ? JSON.stringify(value)
    : value

// A value's members and a range's ends, each between the commas and `..` it
// is written with outside quotes. Each is glued on its own: a list or a range
// glued whole is one quoted literal (@yaks/query), not the list it was.
let SEGMENT =
  /((?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,.'"]|\.(?!\.))*)(\.\.\.?|,|$)/g
let members = (value: string) =>
  value.replace(SEGMENT, (_, member, sep) => glued(member) + sep)

// A pipe between clauses is URL-escaped grammar; inside a value it is data.
// Restore the grammar before tokenizing, keeping each value escaped until its
// own clause decodes it. A closed group can also precede an OR.
let piped = (search: string): string => {
  let out = '', head = '', quote = ''
  let groups: string[] = []
  for (let i = 0; i < search.length; i++) {
    let c = search[i]
    if (quote) {
      if (c == '\\' && i + 1 < search.length) c += search[++i]
      else if (c == quote) quote = ''
      head += c
    } else if ((c == '"' || c == "'") && /^$|[=<>,]$|\.\.$/.test(head)) {
      quote = c
      head += c
    } else if (
      search.slice(i, i + 3).toLowerCase() == '%7c' &&
      /^[.!?+*#$)]/.test(plain(head)) && !OPERATOR.test(head)
    ) {
      c = '|'
      head = ''
      i += 2
    } else if (c == '(' && (groups.length || !head)) {
      groups.push(head)
      if (head) head += c
    } else if (c == ')' && groups.length) {
      head = groups.pop() ? head + c : c
    } else if (/[&|\s]/.test(c)) head = ''
    else head += c
    out += c
  }
  return out
}

// The space after a bundle's `;`, which a browser escapes, where a clause
// opens the next bundle. A quoted value, its quotes escaped too, is passed
// over whole.
let QUOTED = /(?<=[=~<>,])(%22|%27|["'])(?:(?:\\|%5C)(?:%..|.)|(?!\1).)*\1/
let PARTED = new RegExp(`${QUOTED.source}|;(?:%20)+(?=[.$!?*#(])`, 'gi')
let parted = (search: string) =>
  search.replace(PARTED, (said) => said.startsWith(';') ? ';&' : said)

/**
 * A page's filter line, off the search string it arrived as: the riders
 * rewritten and every value decoded, so the whole line can be escaped once
 * into the store's `?q=`.
 *
 * A bare token is a full-text term and carries no operator, so it is decoded
 * whole. `*` — the page's word for "every component" — is a term the store has
 * no use for and rides across untouched, the way any word it does not know
 * would.
 */
export let lined = (search: string, tokenize = lex): string =>
  untokens(
    tokenize(parted(piped(bareLine(search)))).map((seg): string => {
      if (seg == '|') return seg
      // A `;` written bare ends a bundle; one escaped is its value's.
      if (/[^;];+$/.test(seg)) {
        return lined(seg.replace(/;+$/, ''), tokenize) + ';'
      }
      if (seg.startsWith('(')) return `(${lined(seg.slice(1, -1), tokenize)})`
      let m = OPERATOR.exec(seg)
      if (!m) return glued(plain(seg), true)
      // Contains (`~=`) reads its value as one literal, commas and all.
      let value = plain(seg.slice(m[0].length))
      return `${RIDERS[m[1]] ?? m[1]}${m[2]}${
        m[2].startsWith('~') ? glued(value) : members(value)
      }`
    }),
  )

// A clause, or the whole line, sent through encodeURIComponent: a stretch
// between bare `&`s with nothing bare that function escapes, which decodes to
// the grammar. It is the line `?q=` would carry, so it is decoded once here;
// read as it stands, its operators make it one full-text term matching no row.
// A quoted value written bare is passed over whole.
let ESCAPED = new RegExp(
  `${QUOTED.source}|(?<![^&])[\\w\\-.!~*'()%]+(?![^&])`,
  'gi',
)
let CLAUSE = /^[\s(]*(?:[.!?*#$]|(?:id|limit|after)=)/
let unescaped = (search: string) =>
  search.replace(ESCAPED, (said) => {
    let line = plain(said)
    return CLAUSE.test(line) ? line : said
  })

/**
 * The line a page's `query` door was asked, in the store's grammar: the query
 * string itself, bare or escaped, or escaped once as `?q=`, which a live read
 * names it by. A live read that names none has none (null).
 */
/// lineOf(new URL('http://h/api/query?.doc&limit=2')) -> '.doc&.limit=2'
/// lineOf(new URL('http://h/api/query?q=id%3Dx')) -> '.entity.eid=x'
/// lineOf(new URL('http://h/api/query?.a&limit=2; .b')) -> '.a&.limit=2;&.b'
/// lineOf(new URL('http://h/api/query?.a=x%3B&.b')) -> '.a="x;"&.b'
/// lineOf(new URL('http://h/api/query?.a="x; .b"')) -> '.a="x; .b"'
/// lineOf(new URL('http://h/api/query?.a%3D%22x%26y%22%26limit%3D2')) -> '.a="x&y"&.limit=2'
/// lineOf(new URL('http://h/api/query?live=1')) -> null
export let lineOf = (url: URL, tokenize = lex): string | null => {
  let { searchParams: params } = url
  let line = params.get('live') == '1' || params.has('q')
    ? params.get('q')
    : unescaped(url.search.slice(1))
  return line == null ? null : lined(line, tokenize)
}
