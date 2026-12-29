/** Markdown as structural nodes, never generated HTML or terminal escapes.
 * Uses the same GFM parser/version as the older canvas markdown renderer.
 */
import { Lexer, Marked, type Token, Tokenizer, type Tokens } from 'marked'
import { HUMAN, short, WRITTEN } from '@yaks/id'
import type { Child, H } from '@yaks/render'
import { away, safeHref, type Site } from './away.ts'
export { safeHref }

export { type Token } from 'marked'

/** Where an entity id named in prose leads: an href for a reader who can open
 * the entity, or nothing, and then the id stays words. The host gives it, since
 * only the host knows its routes and its reader. It is asked for an id written
 * bare (T-123, #a1b2c3, a 40- or 64-hex SHA), for a link written to one
 * ([the plan](T-123)), and for a code span holding a hex word, the way a commit
 * is quoted (`1a2b3c4`), where a bare word like "decafed" never is. An eid
 * (a UUID) is asked about as it is drawn ({@link Ids}), so a link never
 * carries a whole uuid. */
export type Refs = (id: string) => string | undefined

/** What an entity is called where prose holds its eid: its id (`P-1`), from
 * an entity the host has already read, a series it keeps in memory, or the
 * number and letter it read for the eids the prose holds ({@link eids}), or
 * nothing, and then the eid is drawn as its short handle (`#a3f19c024b`). It
 * is asked as the prose is drawn, so the host reads before, never during. */
export type Ids = (eid: string) => string | undefined

// An id is a word of its own: a T-123 at a boundary, whatever its letter (the
// number names the entity), a #hex short id, a UUID or a whole SHA. UTF-8 and
// SHA-256 stay words because their letters sit mid-word, and one after a slash
// is a segment of a path or an address, which drawn would lead nowhere.
let UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
let ID = `${WRITTEN}|#[0-9a-fA-F]{6,64}|${UUID}|[0-9a-f]{64}|[0-9a-f]{40}`
let START = new RegExp(`(?<![\\w#/-])(?:${ID})(?![\\w-])`)
let REF = new RegExp(`^(?:${ID})(?![\\w-])`)
let NAMED = new RegExp(
  `^(?:#[0-9a-fA-F]{6,64}|${UUID}|[0-9a-f]{40}|[0-9a-f]{64})$`,
)
let HEX = /^[0-9a-f]{7,64}$/i
let EID = new RegExp(`^${UUID}$`, 'i')
let EIDS = new RegExp(UUID, 'i')
let IDS = new RegExp(ID, 'i')
let TOPICS = /\[\[/

/** Whether a link's target is an entity id rather than an address. */
export let named = (href: string): boolean =>
  HUMAN.test(href) || NAMED.test(href)

/** An id as prose draws it: an eid as the host calls it ({@link Ids}), or its
 * short handle; any other id as written. */
export let shown = (id: string, ids?: Ids): string =>
  EID.test(id) ? ids?.(id.toLowerCase()) ?? short(id) : id

// Where the next id may start. Marked asks before every run of plain text,
// about all the text left, so a search of all of it made a long text with few
// ids quadratic: a 1 MB body took 21 seconds. The search looks a window ahead
// instead, and with no id in it answers the last boundary well short of its
// end, where no id the window cut short can have begun. Marked joins adjacent
// text, and at a boundary its text either stops anyway (`\`, `<`, `!`, `[`,
// `` ` ``, `*`, `~`, `_`) or nothing else can begin: no address and no email.
// A boundary that follows a space is passed over, so the spaces of a line
// break (`  \n`) are never split. A run with no such boundary (`a@a@a@…`,
// `mailto:mailto:…`) is cut after an `@` or a `:`, or before an `http`: marked
// stops there too, so searching on to the end of the run would be repeated at
// each. No cut falls inside an email's name, whose `@` marked must see.
let AHEAD = 512
let REACH = 128
let BOUND = /[\s"(),;>\]\\<![`*~_]/
let NAME = 256
let EMAIL = new RegExp(`^[\\w.+-]{1,${NAME}}@`)
let cuts = (src: string, at: number): boolean =>
  (BOUND.test(src[at])
    ? !/\s/.test(src[at - 1])
    : /[@:]/.test(src[at - 1])
    ? !src.startsWith('www.', at)
    : /^http/i.test(src.slice(at, at + 4))) &&
  !(/[\w.+-]/.test(src[at - 1]) && EMAIL.test(src.slice(at, at + NAME + 1)))
let next = (src: string): number | undefined => {
  if (src.length <= AHEAD) return src.match(START)?.index
  let head = src.slice(0, AHEAD)
  let i = head.match(START)?.index
  if (i != null) return i
  for (let at = AHEAD - REACH; at > 0; at--) {
    if (cuts(src, at)) return at
  }
  return src.match(START)?.index
}

// A setext heading, a run of lines underlined with `=` or `-`: marked's own
// rule, with each line's run of characters taken whole. Marked reads the run a
// character at a time, which a paragraph of megabytes runs out of stack on (a
// 12 MB JSON dump threw); a line at a time, 33 MB reads in a tenth of a second.
// The underline is looked for within SPAN: in a list item marked asks again at
// every line, so 400 KB of JSON indented under one took 6 seconds. A longer
// run of lines is a paragraph, whatever is under it.
let setext = Lexer.rules.block.gfm.lheading
let SETEXT = new RegExp(
  setext.source.replace(
    '(?:.|\\n(?!',
    '(?:(?=([^\\n\\r\\u2028\\u2029]+))\\2|\\n(?!',
  ),
  setext.flags,
)

// Emphasis and a strikethrough close within a span of text: a `*`, `_` or `~`
// whose closer stands farther off stays as typed. Marked looks for
// the closing `*`, `_` or `~` through the rest of the paragraph, once for every
// one that opens, so a paragraph of megabytes with a few hundred that never
// close took a minute. It is asked about the span ahead instead (and the run
// just behind, which says whether the opener is one). The span also ends after
// RUNS runs of the character: marked weighs each one, at every opener, so
// 64 KB of `a@_` took 8 seconds. A run of REACH or more of it opens nothing.
let SPAN = 4096
let BEHIND = 256
let RUNS = 128
// Where the span from `at` ends. A run it would end on is taken whole with the
// character after it, which says whether the run closes.
let reach = (masked: string, at: number, mark: string): number => {
  let head = masked.slice(at, at + SPAN + REACH)
  let end = 0
  for (let n = 0; n < RUNS && end < SPAN; n++) {
    let i = head.indexOf(mark, end)
    if (i < 0 || i >= SPAN) return at + Math.min(SPAN, head.length)
    for (end = i; head[end] == mark;) end++
  }
  return at + end + ((head.codePointAt(end) ?? 0) > 0xffff ? 2 : 1)
}
// What can close: a run after a character that is neither a space nor its own,
// and, where that character is punctuation (always, for `_`), before a space,
// punctuation or the end. In `a@_a@_` every `_` opens and none closes. Marked
// scans the span a character at a time for a closer, at every opener, so a
// span with none is passed over here first.
let CLOSER: Record<string, RegExp> = {
  '*': /[^\s\p{P}\p{S}]\*|~\*|(?!\*)[\p{P}\p{S}]\*+(?!\*)(?=[\s\p{P}\p{S}]|$)/u,
  _: /[^\s_]_+(?!_)(?=[\s\p{P}\p{S}]|$)/u,
  '~': /[^\s\p{P}\p{S}]~|(?!~)[\p{P}\p{S}]~+(?!~)(?=[\s\p{P}\p{S}]|$)/u,
}
let spanned = <T extends { raw: string }>(
  close: (src: string, masked: string, before?: string) => T | undefined,
) =>
  function (this: Tokenizer, src: string, masked: string, before?: string) {
    let mark = src[0]
    if (!CLOSER[mark] || src.startsWith(mark.repeat(REACH))) return undefined
    let at = masked.length - src.length
    let end = reach(masked, at, mark)
    return CLOSER[mark].test(masked.slice(at, end))
      ? close.call(
        this,
        src.slice(0, end - at),
        masked.slice(Math.max(0, at - BEHIND), end),
        before,
      )
      : undefined
  }

// How a bare address starts: a scheme, `www.`, or an email's name and its `@`.
// Marked reads the whole run of characters an email's name may hold to look
// for the `@`, again at every `_` in the run, so an unbroken run of a quarter
// megabyte took from 15 seconds to over a minute. A name longer than this, four
// times what email allows, is no address.
let ADDRESS = new RegExp(
  `^(?:https?://|ftp://|www\\.|mailto:|xmpp:|[\\w.+-]{1,${NAME}}@)`,
  'i',
)
// Marked's plain text stops where an email's name starts, and looks for its `@`
// the same way, so it is held to the same length.
let within = (rule: RegExp): RegExp =>
  new RegExp(rule.source.replaceAll(']+@)', `]{1,${NAME}}@)`), rule.flags)
let TEXT = within(Lexer.rules.inline.gfm.text)
let BREAKS = within(Lexer.rules.inline.breaks.text)

// A topic named in prose, `[[Locust Grove]]`: its name between doubled
// brackets, on one line, with no bracket or bar inside. A store that composes
// @yaks/topic swaps it on the way in for a link to the topic of that name
// (`[Locust Grove](<eid>)`); left unswapped, it is drawn as written.
let WIKI = /^\[\[([^[\]|\n]{1,120})\]\]/
let wiki = (src: string): number | undefined => {
  let i = src.slice(0, AHEAD).indexOf('[[')
  return i < 0 ? undefined : i
}

let lexer = new Marked({
  gfm: true,
  tokenizer: {
    emStrong: spanned(Tokenizer.prototype.emStrong),
    del: spanned(Tokenizer.prototype.del),
    // `false` leaves the address to marked's own rule.
    url: (src) => ADDRESS.test(src) ? false : undefined,
    inlineText(src) {
      let text = this.options.breaks ? BREAKS : TEXT
      let rules = { ...this.rules, inline: { ...this.rules.inline, text } }
      return Tokenizer.prototype.inlineText.call(
        Object.assign(Object.create(this), { rules }),
        src,
      )
    },
    lheading(src) {
      // Cut at a line's end: a `-` the cut left last would read as an underline.
      let near = src.length > SPAN
        ? src.slice(0, src.lastIndexOf('\n', SPAN) + 1)
        : src
      let m = SETEXT.exec(near)
      if (!m) return undefined
      let text = m[1].trim()
      return {
        type: 'heading',
        raw: m[0].replace(/\n+$/, ''),
        depth: m[3][0] == '=' ? 1 : 2,
        text,
        tokens: this.lexer.inline(text),
      }
    },
  },
  extensions: [{
    name: 'ref',
    level: 'inline',
    start: next,
    // `start` is asked about the text after a line's first character, so it
    // cannot see that character: the token before says what the id follows,
    // and one glued to a word (`xT-12`) is no id. It is read only where an id
    // starts: marked tries this at every step and joins adjacent text into one
    // token, so reading it each time copied the paragraph so far every step.
    tokenizer: (src: string, before: Token[]) => {
      let m = REF.exec(src)
      if (!m || /[\w#-]/.test(before.at(-1)?.raw.at(-1) ?? '')) return undefined
      return { type: 'ref', raw: m[0], text: m[0], id: m[0] }
    },
  }, {
    name: 'wiki',
    level: 'inline',
    start: wiki,
    tokenizer: (src: string) => {
      let m = WIKI.exec(src)
      let name = m?.[1].trim()
      return m && name
        ? { type: 'wiki', raw: m[0], text: m[0], name }
        : undefined
    },
  }],
})

/** Parse GFM. `breaks` turns a single newline into a line break, which is what
 * a chat message or a terminal line wants and what a document does not: prose
 * wrapped at 80 columns would keep every one of those wraps. An entity id in
 * the prose is a `ref` token of its own; code keeps its ids literal. */
export let parse = (
  source: string,
  { breaks = true }: { breaks?: boolean } = {},
): Token[] => lexer.lexer(source, { ...lexer.defaults, breaks })

/** Parse a line of GFM, such as a label or a title: its inline markup only,
 * with no paragraph around it. */
export let parseInline = (source: string): Token[] =>
  lexer.Lexer.lexInline(source, lexer.defaults)

/** Something a document points at: an entity, by the id it was written as,
 * or an address. */
export type Mention =
  | { kind: 'entity'; id: string }
  | { kind: 'link'; href: string }

/** What a document points at, in reading order, read the way it is drawn: an
 * id written bare, a link written to an id, and a hex word quoted in code
 * (which the host may know as a commit) are entities; any other link or image
 * is its address, unless the renderer would refuse it or it carries a quote
 * or a backslash, the debris of prose around a bare URL. Code keeps its ids
 * literal. */
export let mentions = (tokens: Token[]): Mention[] => {
  let out: Mention[] = []
  lexer.walkTokens(tokens, (t) => {
    if (t.type == 'ref') {
      out.push({ kind: 'entity', id: String((t as Tokens.Generic).id) })
    } else if (t.type == 'codespan' && HEX.test((t as Tokens.Codespan).text)) {
      out.push({ kind: 'entity', id: (t as Tokens.Codespan).text })
    } else if (t.type == 'link' || t.type == 'image') {
      let href = (t as Tokens.Link).href.trim()
      if (named(href)) out.push({ kind: 'entity', id: href })
      else if (href && !/["'\\]/.test(href) && safeHref(href) != null) {
        out.push({ kind: 'link', href })
      }
    }
  })
  return out
}

// The document's tokens, with inline markup read only where `holds` matches.
// Finding blocks takes 30 ms a megabyte and reading inline markup 6 seconds, so
// a 26 MB tool result, one paragraph holding one eid, took minutes. A block
// with no match is one plain text. A block longer than WHOLE is read within
// SPAN of each match and is plain between, so there a code span or a link
// reaching farther than that from an id is not seen around it.
let WHOLE = 64 * 1024
let around = (source: string, holds: RegExp): Token[] => {
  let lex = new lexer.Lexer({ ...lexer.defaults, breaks: false })
  let every = new RegExp(holds.source, `${holds.flags.replace('g', '')}g`)
  lex.blockTokens(source, lex.tokens)
  // Reading one block's inline markup queues no more.
  for (let { src, tokens } of lex.inlineQueue) {
    let spans: [number, number][] = []
    if (src.length <= WHOLE) {
      if (holds.test(src)) spans.push([0, src.length])
    } else {
      for (let m of src.matchAll(every)) {
        let from = Math.max(0, m.index - SPAN)
        let to = Math.min(src.length, m.index + m[0].length + SPAN)
        let last = spans.at(-1)
        if (last && from <= last[1]) last[1] = to
        else spans.push([from, to])
      }
    }
    let at = 0
    let plain = (to: number) => {
      let raw = src.slice(at, to)
      if (raw) tokens.push({ type: 'text', raw, text: raw })
    }
    for (let [from, to] of spans) {
      plain(from)
      // One push each: spread, a long span's tokens overflow the call stack.
      for (let t of lex.inlineTokens(src.slice(from, to))) tokens.push(t)
      at = to
    }
    plain(src.length)
  }
  return lex.tokens
}

// Prose rewritten id by id, still as text: each id written bare or as a link's
// target is given to `f`, and replaced by what it answers. Code keeps its ids
// literal, and a link keeps its own words. Marked keeps no offsets, but a
// token's raw text stands in the source inside its parent's, after its elder
// sibling's, so each is found there: an id is swapped where it is read, never
// where the same letters stand inside another word earlier on
// (`/tmp/T-12-proof … T-12`). A token whose raw the lexer reshaped (a list
// item's indented lines) is not found, and its children are looked for in
// what is left of its parent. Siblings stand side by side, so a token is looked
// for within SPAN of where it is due: a search of all the rest, at each of
// thousands reshaped, is quadratic. An id or a link on one line is always there
// as written, so it is looked for to the end. A reshaped text or code block is
// passed over a line at a time. `holds` finds what the caller may swap, so only
// the text around it is read for inline markup ({@link around}).
// Marked reads every line break as `\n`, so the text is searched that way, and
// each edit is put back where it stands in the text as given.
let rewritten = (
  given: string,
  holds: RegExp,
  f: (id: string) => string | undefined,
  topic?: (name: string) => string | undefined,
): string => {
  let source = given.replace(/\r\n|\r/g, '\n')
  let edits: [number, number, string][] = []
  let kids = (t: Token): Token[] =>
    t.type == 'list'
      ? (t as Tokens.List).items
      : t.type == 'table'
      ? [(t as Tokens.Table).header, ...(t as Tokens.Table).rows]
        .flatMap((row) => row.flatMap((cell) => cell.tokens))
      : (t as { tokens?: Token[] }).tokens ?? []
  let find = (raw: string, at: number, to: number): number => {
    let i = source.slice(at, to).indexOf(raw)
    return i < 0 ? i : at + i
  }
  let due = (raw: string, at: number, to: number): number =>
    find(raw, at, Math.min(to, at + raw.length + SPAN))
  let past = (raw: string, at: number, to: number): number => {
    for (let line of raw.split('\n')) {
      let words = line.trim()
      let i = words ? due(words, at, to) : -1
      if (i >= 0) at = i + words.length
    }
    return at
  }
  let walk = (tokens: Token[], from: number, to: number): number => {
    let at = from
    for (let t of tokens) {
      let lines = t.raw.includes('\n')
      let whole = !lines && ['ref', 'wiki', 'link'].includes(t.type)
      let i = (whole ? find : due)(t.raw, at, to)
      if (i < 0) {
        let inner = kids(t)
        if (inner.length) at = walk(inner, at, to)
        else if (lines) at = past(t.raw, at, to)
        continue
      }
      let end = i + t.raw.length
      if (t.type == 'wiki') {
        let word = topic?.(String((t as Tokens.Generic).name))
        if (word != null) edits.push([i, end, word])
      } else if (t.type == 'ref') {
        let word = f(t.raw)
        if (word != null && word != t.raw) edits.push([i, end, word])
      } else if (t.type == 'link' && named((t as Tokens.Link).href)) {
        let { href } = t as Tokens.Link
        // A link by reference (`[plan][p]`) holds no target of its own to swap.
        let k = t.raw.lastIndexOf(href)
        let j = k < 0 ? end : i + k
        let word = k < 0 ? undefined : f(href)
        if (word != null && word != href) edits.push([j, j + href.length, word])
        walk(kids(t), i + 1, j)
      } else if (t.type != 'code' && t.type != 'codespan') {
        walk(kids(t), i, end)
      }
      at = end
    }
    return at
  }
  walk(around(source, holds), 0, source.length)
  let out: string[] = []
  let at = 0
  // How far the text as given runs ahead: one for each `\r\n` passed.
  let ahead = 0
  let pairs = source.length < given.length
    ? given.matchAll(/\r\n/g)
    : [].values()
  let pair = pairs.next()
  for (let [from, to, word] of edits.sort((a, b) => a[0] - b[0])) {
    for (; !pair.done && pair.value.index < from + ahead; pair = pairs.next()) {
      ahead++
    }
    out.push(given.slice(at, from + ahead), word)
    at = to + ahead
  }
  out.push(given.slice(at))
  return out.join('')
}

/** Prose as its reader reads it, still as text: each eid it holds, written
 * bare or as a link's target, drawn as {@link shown} draws it, so a model or a
 * printout never reads a whole uuid. Code keeps its ids literal, and a link
 * keeps its own words. What the renderer does to the same text, for a reader
 * of text rather than nodes. */
export let drawn = (source: string, ids?: Ids): string =>
  EIDS.test(source)
    ? rewritten(source, EIDS, (id) => EID.test(id) ? shown(id, ids) : undefined)
    : source

/** The eids prose holds, written bare or as a link's target, in reading
 * order, once each and in lower case: what {@link drawn} and the renderer ask
 * a host's {@link Ids} about. Code keeps its ids literal, so none in it is
 * listed. */
export let eids = (source: string): string[] => {
  if (!EIDS.test(source)) return []
  let out = new Set<string>()
  rewritten(source, EIDS, (id) => {
    if (EID.test(id)) out.add(id.toLowerCase())
    return undefined
  })
  return [...out]
}

/** The topics prose names as `[[Name]]`, in reading order, once each by
 * name as written. Code keeps its brackets literal, so none in it is listed.
 * What {@link linked} is asked to swap. */
/// topicNames('[[Locust Grove]] plans Pro; ask [[Neal Olson]], not `[[code]]`') -> ['Locust Grove', 'Neal Olson']
/// topicNames('no topic here') -> []
export let topicNames = (source: string): string[] => {
  if (!source.includes('[[')) return []
  let out = new Set<string>()
  rewritten(source, TOPICS, () => undefined, (name) => {
    out.add(name)
    return undefined
  })
  return [...out]
}

/** Prose with each `[[Name]]` that `at` names an entity for swapped for a
 * link to it, `[Name](<eid>)`: the form a link written to an id is stored in,
 * so it reads as its name and resolves by its id. One `at` names nothing for
 * stays as written, and so does everything in code. */
/// linked('[[Locust Grove]] plans Pro', (n) => n == 'Locust Grove' ? 'q1' : undefined) -> '[Locust Grove](q1) plans Pro'
export let linked = (
  source: string,
  at: (name: string) => string | undefined,
): string =>
  source.includes('[[')
    ? rewritten(source, TOPICS, () => undefined, (name) => {
      let eid = at(name)
      return eid == null ? undefined : `[${name}](${eid})`
    })
    : source

// An id a person types for an entity, as prose holds it before it is stored:
// a human id or a short handle. An eid is already what is stored, and a SHA
// names its content.
let TYPED = new RegExp(`^(?:${WRITTEN}|#[0-9a-fA-F]{10,64})$`)
let TYPES = new RegExp(`(?:${WRITTEN}|#[0-9a-fA-F]{10})`)

/** The ids typed in prose that a store would name an entity by: each human id
 * (`T-12`) and short handle (`#a3f19c024b`) written bare or as a link's
 * target, in reading order, once each. Code keeps its ids literal, so none in
 * it is listed. What {@link stored} is asked to swap. */
export let typed = (source: string): string[] => {
  if (!TYPES.test(source)) return []
  let out = new Set<string>()
  rewritten(source, TYPES, (id) => {
    if (TYPED.test(id)) out.add(id)
    return undefined
  })
  return [...out]
}

/** Prose as a store keeps it: each id {@link typed} lists that `eids` names
 * replaced by that eid, bare or as a link's target, so the text names the
 * entity in any store and under any number. An id it does not name stays as
 * typed, and so does everything in code and a link's own words.
 *
 * Given the text it replaces (`was`), only the ids the new text adds are
 * swapped: one standing where `was` kept the same id as typed stays typed, so
 * words left alone (`P-1 is very useful`) are never bound to whatever entity
 * comes to hold that id later. One standing where `was` held the eid it names
 * (a body written back as its reader saw it drawn) takes that eid again. */
export let stored = (
  source: string,
  eids: (id: string) => string | undefined,
  was?: string,
): string => {
  if (!TYPES.test(source)) return source
  let kept = was == null ? undefined : untouched(said(source), said(was), eids)
  let n = 0
  return rewritten(
    source,
    IDS,
    (id) => kept?.has(n++) || !TYPED.test(id) ? undefined : eids(id),
  )
}

// Every id a text holds bare or as a link's target, in reading order: what
// `rewritten` hands its function, one per place the id stands.
let said = (source: string): string[] => {
  let out: string[] = []
  rewritten(source, IDS, (id) => {
    out.push(id)
    return undefined
  })
  return out
}

// Which of the new text's ids stand where the old text kept the same id as
// typed: the places of the longest run the two share in order, where an old
// id matches a new one written the same, or an old eid matches the new id
// that names it. Only a typed match is kept; the rest are the new text's own.
let untouched = (
  now: string[],
  was: string[],
  eids: (id: string) => string | undefined,
): Set<number> => {
  let same = (a: string, b: string) =>
    a == b || EID.test(b) && TYPED.test(a) && eids(a) == b
  let head = 0
  while (head < now.length && head < was.length && same(now[head], was[head])) {
    head++
  }
  let tail = 0
  while (
    tail < now.length - head && tail < was.length - head &&
    same(now[now.length - 1 - tail], was[was.length - 1 - tail])
  ) tail++
  let pairs: [number, number][] = []
  for (let i = 0; i < head; i++) pairs.push([i, i])
  for (let k = 1; k <= tail; k++) pairs.push([now.length - k, was.length - k])
  let a = now.slice(head, now.length - tail)
  let b = was.slice(head, was.length - tail)
  if (a.length * b.length > 4e6) {
    // Too many ids changed between the ends for a table: matched in order.
    for (let i = 0, j = 0; i < a.length && j < b.length; i++) {
      let k = b.indexOf(a[i], j)
      if (k < 0) continue
      pairs.push([head + i, head + k])
      j = k + 1
    }
  } else if (a.length && b.length) {
    // The longest common subsequence of what is left, table by table.
    let w = b.length + 1
    let t = new Uint32Array((a.length + 1) * w)
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        t[i * w + j] = same(a[i], b[j])
          ? t[(i + 1) * w + j + 1] + 1
          : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
      }
    }
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (same(a[i], b[j])) pairs.push([head + i++, head + j++])
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++
      else j++
    }
  }
  return new Set(
    pairs.filter(([i, j]) => now[i] == was[j] && TYPED.test(was[j]))
      .map(([i]) => i),
  )
}

/** The words a heading is made of, with the markup dropped: a reader sees
 * these words, so the anchor is named after them. */
let words = (tokens: Token[]): string =>
  tokens.map((t) => {
    let inner = (t as { tokens?: Token[] }).tokens
    return inner ? words(inner) : (t as { text?: string }).text ?? ''
  }).join('')

/** A document's anchor names, handed out in reading order: lowercase words
 * joined by hyphens, everything that is not a letter or a number dropped — so
 * a name can never carry a quote or an angle bracket into an attribute — and
 * a number on any name the document says twice. */
export let slugs = (): (text: string) => string => {
  let seen = new Map<string, number>()
  return (text) => {
    let base = text.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').trim()
      .replace(/\s+/g, '-') || 'section'
    let n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n > 1 ? `${base}-${n}` : base
  }
}

/** Every heading of a document in reading order, each under the id `render`
 * gives it — which is how a contents list links what is on the page without
 * drawing the page a second time. */
export let headings = (
  tokens: Token[],
): { depth: number; text: string; id: string }[] => {
  let name = slugs()
  let found = (
    items: Token[],
  ): { depth: number; text: string; id: string }[] =>
    items.flatMap((t) => {
      if (t.type == 'heading') {
        let text = words((t as Tokens.Heading).tokens)
        return [{ depth: (t as Tokens.Heading).depth, text, id: name(text) }]
      }
      let inner = (t as { tokens?: Token[] }).tokens
      return inner ? found(inner) : []
    })
  return found(tokens)
}

// A path on this origin to a blob by its address (@yaks/blob's routes).
let KEPT = /^\.?(\/[\w-]+)*\/blob\/[0-9a-f]{64}(\/[\w-]+)?$/

let bodyParts: Record<string, string> = {
  p: 'Paragraph',
  h1: 'Heading',
  h2: 'Heading',
  h3: 'Heading',
  h4: 'Heading',
  h5: 'Heading',
  h6: 'Heading',
  strong: 'Strong',
  em: 'Emphasis',
  del: 'Deleted',
  code: 'Code',
  pre: 'Source',
  br: 'Break',
  hr: 'Rule',
  blockquote: 'Quote',
  ol: 'Ordered',
  ul: 'Unordered',
  li: 'Item',
  a: 'Link',
  img: 'Image',
  table: 'Table',
  thead: 'Head',
  tbody: 'Rows',
  tr: 'Row',
  th: 'HeadingCell',
  td: 'Cell',
}

let bodyClass = (tag: string) =>
  `Body_${bodyParts[tag]}` +
  (/^h[1-6]$/.test(tag) ? ` Body_Heading-${tag.slice(1)}` : '')

/** Something a reply shows in place, written as a fenced block whose
 * language is `show`: a stored entity by its id, the rows of a query (in an
 * app's store where `app` names one), or a bundle that is not stored, under
 * the `name` other parts read it by. `view` is the word after `show`, where
 * the writer asked for one. Its body is data, never code. */
export type Part =
  & { view?: string }
  & (
    | { id: string }
    | { query: string; app?: string }
    | { bundle: Record<string, unknown>; name?: string }
  )

let SHOW = 'show'
let APP = /^([a-z0-9][a-z0-9-]*):\s*(\S[\s\S]*)$/

/** The part a fenced block is, by its body and the words after its fence
 * (`info`); nothing for a block that is not a `show` block or whose body is
 * none of the three. */
export let partOf = (text: string, info?: string): Part | undefined => {
  let [lang, word] = (info ?? '').trim().split(/\s+/)
  if (lang != SHOW) return undefined
  let view = word ? { view: word } : {}
  let body = text.trim()
  if (!body) return undefined
  if (body[0] == '{') {
    let said: unknown
    try {
      said = JSON.parse(body)
    } catch {
      return undefined
    }
    if (!said || typeof said != 'object' || Array.isArray(said)) {
      return undefined
    }
    let bundle = said as Record<string, unknown>
    let [key, ...more] = Object.keys(bundle)
    let held = bundle[key]
    return key?.[0] == '$' && !more.length && held && typeof held == 'object' &&
        !Array.isArray(held)
      ? { ...view, bundle: held as Record<string, unknown>, name: key.slice(1) }
      : { ...view, bundle }
  }
  // A short handle copied without its `#` names its entity too.
  if (named(body) || HEX.test(body)) return { ...view, id: body }
  if (body[0] == '.' || body[0] == '#') return { ...view, query: body }
  let [, app, query] = APP.exec(body) ?? []
  return app ? { ...view, app, query: query.trim() } : undefined
}

/** The parts a text holds, in reading order, so a host can read what they
 * name before drawing. */
export let parts = (source: string): Part[] => {
  if (!source.includes(SHOW)) return []
  let out: Part[] = []
  lexer.walkTokens(parse(source), (t) => {
    let found = t.type == 'code' &&
      partOf((t as Tokens.Code).text, (t as Tokens.Code).lang)
    if (found) out.push(found)
  })
  return out
}

/** The words that name a part where nothing draws it: its id, its query, or
 * the name it was given. */
export let partWords = (part: Part): string =>
  'id' in part
    ? part.id
    : 'query' in part
    ? (part.app ? `${part.app}: ${part.query}` : part.query)
    : part.name ?? 'part'

let FENCE = /^```show((?:[ \t][^\n]*)?)\n([\s\S]*?)\n```[ \t]*$/gm

/** A text with each `show` block replaced by what `say` answers for its part,
 * for a place that sends words and draws nothing (a text message, a chat
 * room, a terminal). A block that is no part stays as written.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { partsAs, partWords } from './structural.ts'
 * let fence = '`'.repeat(3)
 * assertEquals(
 *   partsAs(
 *     `Here:\n${fence}show\nT-9\n${fence}\nDone.`,
 *     (p) => `[${partWords(p)}]`,
 *   ),
 *   'Here:\n[T-9]\nDone.',
 * )
 * ```
 */
export let partsAs = (
  source: string,
  say: (part: Part, index: number) => string,
): string => {
  if (!source.includes('```' + SHOW)) return source
  let index = 0
  return source.replace(/\r\n?/g, '\n').replace(
    FENCE,
    (all, info: string, inner: string) => {
      let part = partOf(inner, SHOW + info)
      return part ? say(part, index++) : all
    },
  )
}

/** What a host gives the renderer: where an entity id leads (`Refs`), what an
 * eid is called (`Ids`), how a fenced block's code is coloured, as runs of
 * text each with its classes, and the page's own site, off which a link
 * opens in a new tab (./away.ts; unset, the location's). */
export type Options = {
  refs?: Refs
  ids?: Ids
  code?: (text: string, language?: string) => Run[]
  site?: Site
  /** What a `show` block is drawn as ({@link Part}). Without it, and for a
   * block whose body is none of the three, the block is drawn as code. */
  // deno-lint-ignore no-explicit-any
  part?: (part: Part) => any
  /** Links, images and ids drawn as their words, for a line that is itself
   * the thing pressed, such as a title. */
  flat?: boolean
}

/** A run of code text and the classes it is coloured with. */
export type Run = { text: string; classes: string[] }

/** The parsed tree's blocks through any @yaks/render host (including
 * Preact), for a caller that holds them in an element of its own, such as a
 * page's `Body`. HTML tokens remain text. A picture from the page's own blob store
 * is shown; any other image is a descriptive link, never a remote fetch.
 */
export let blocks = <Node>(
  tokens: Token[],
  host: H<Node>,
  { refs, ids, code, flat, site, part }: Options = {},
): Child<Node>[] => {
  let name = slugs()
  // An id the host can open is an anchor carrying the id, so a host can give
  // it its own click; one it cannot open is the words it was written as. An
  // eid is drawn short, and leads where its short form does.
  let ref = (id: string, ...words: Child<Node>[]): Child<Node>[] => {
    let href = flat ? undefined : refs?.(shown(id, ids))
    let link = href == null ? undefined : safeHref(href)
    return link == null ? words : [
      element(
        'a',
        { href: link, 'data-ref': id, class: 'Body_Ref' },
        ...words,
      ),
    ]
  }
  let element = (
    tag: string,
    props: Record<string, unknown> | null,
    ...children: Child<Node>[]
  ) => {
    return host(tag, {
      ...tag == 'a' && props ? away(props, site) : props,
      class: [
        bodyClass(tag),
        props?.class,
      ].filter(Boolean).join(' '),
    }, ...children)
  }
  let children = (items: Token[]): Child<Node>[] => items.flatMap(token)
  let token = (t: Token): Child<Node>[] => {
    switch (t.type) {
      case 'space':
        return []
      case 'paragraph':
        return [element('p', null, ...children((t as Tokens.Paragraph).tokens))]
      case 'heading': {
        let v = t as Tokens.Heading
        // The id is the anchor a contents list points at (`headings` hands
        // out the same names in the same order), so every consumer of a
        // document gets headings it can link to.
        let at = { id: name(words(v.tokens)) }
        return [element('h' + v.depth, at, ...children(v.tokens))]
      }
      case 'strong':
        return [
          element('strong', null, ...children((t as Tokens.Strong).tokens)),
        ]
      case 'em':
        return [element('em', null, ...children((t as Tokens.Em).tokens))]
      case 'del':
        return [element('del', null, ...children((t as Tokens.Del).tokens))]
      case 'codespan': {
        let { text } = t as Tokens.Codespan
        let quoted = element('code', null, text)
        return HEX.test(text) ? ref(text, quoted) : [quoted]
      }
      case 'ref': {
        let id = String((t as Tokens.Generic).id)
        return ref(id, shown(id, ids))
      }
      case 'code': {
        let v = t as Tokens.Code
        let lang = v.lang?.split(/\s/)[0] || undefined
        let shows = part && partOf(v.text, v.lang)
        if (shows) return [part!(shows)]
        let runs = code?.(v.text, lang)
        return [
          element(
            'pre',
            null,
            element(
              'code',
              { class: lang ? 'language-' + lang : undefined },
              ...runs
                ? runs.map((r) =>
                  r.classes.length
                    ? host('span', { class: r.classes.join(' ') }, r.text)
                    : r.text
                )
                : [v.text],
            ),
          ),
        ]
      }
      case 'br':
        return [element('br', null)]
      case 'hr':
        return [element('hr', null)]
      case 'blockquote':
        return [
          element(
            'blockquote',
            null,
            ...children((t as Tokens.Blockquote).tokens),
          ),
        ]
      case 'list': {
        let v = t as Tokens.List
        return [
          element(
            v.ordered ? 'ol' : 'ul',
            { start: v.ordered ? v.start : undefined },
            ...v.items.map((item, i) =>
              element(
                'li',
                {
                  'data-marker': v.ordered
                    ? String(Number(v.start) + i) + '. '
                    : '• ',
                },
                item.task ? (item.checked ? '[x] ' : '[ ] ') : '',
                ...children(item.tokens),
              )
            ),
          ),
        ]
      }
      case 'link': {
        let v = t as Tokens.Link
        if (named(v.href)) return ref(v.href, ...children(v.tokens))
        if (flat) return children(v.tokens)
        return [
          element(
            'a',
            { href: safeHref(v.href), title: v.title || undefined },
            ...children(v.tokens),
          ),
        ]
      }
      case 'image': {
        let v = t as Tokens.Image
        if (flat) return [v.text]
        // Bytes the page's own store keeps are shown; anything else would be
        // a fetch from wherever the writer chose.
        if (KEPT.test(v.href)) {
          return [
            element(
              'a',
              { href: v.href, title: v.title || undefined },
              element('img', { src: v.href, alt: v.text, loading: 'lazy' }),
            ),
          ]
        }
        return [
          element(
            'a',
            { href: safeHref(v.href), title: v.title || undefined },
            v.text || '[image]',
          ),
        ]
      }
      case 'table': {
        let v = t as Tokens.Table
        return [
          element(
            'table',
            null,
            element(
              'thead',
              null,
              element(
                'tr',
                null,
                ...v.header.map((cell, col) =>
                  element(
                    'th',
                    { align: v.align[col] ?? undefined },
                    ...children(cell.tokens),
                  )
                ),
              ),
            ),
            element(
              'tbody',
              null,
              ...v.rows.map((row) =>
                element(
                  'tr',
                  null,
                  ...row.map((cell, col) =>
                    element(
                      'td',
                      { align: v.align[col] ?? undefined },
                      ...children(cell.tokens),
                    )
                  ),
                )
              ),
            ),
          ),
        ]
      }
      case 'text': {
        // A soft line break, kept as a newline when `breaks` is off, is a
        // space in Markdown. Left as a newline, a terminal would break the
        // line there, and a renderer that joins wrapped rows would run its
        // two words together.
        let v = t as Tokens.Text
        return v.tokens ? children(v.tokens) : [v.text.replace(/ *\n */g, ' ')]
      }
      case 'escape':
        return [(t as Tokens.Escape).text]
      case 'html': {
        // Markup is text here, never markup. A comment is not even that: it
        // is the author writing to whoever opens the file, which every other
        // renderer drops and this one used to paint as words on the page.
        let { text } = t as Tokens.HTML
        return /^\s*<!--[\s\S]*-->\s*$/.test(text) ? [] : [text]
      }
      default:
        return [t.raw]
    }
  }
  return children(tokens)
}

/** Render the parsed tree through any @yaks/render host: its blocks, in the
 * document's own element. */
export let render = <Node>(
  tokens: Token[],
  host: H<Node>,
  options?: Options,
): Node =>
  host(
    'div',
    { class: 'Markdown', wrap: '1' },
    ...blocks(tokens, host, options),
  )
