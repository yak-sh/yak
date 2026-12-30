/**
 * Earlier words, not summaries: a bounded read of what a person said and
 * decided before, shared by the doors that set it beside what is in front of
 * an agent.
 *
 * - {@link earlier} is keyed on the person's own words: a prompt, a comment or
 *   a letter of theirs, answered with their nearest earlier words and the
 *   nearest memories, decisions and designs, as lines.
 * - {@link bearing} is keyed on what an agent just wrote (a task, a comment, a
 *   memory): the person's earlier words and the decisions and designs that
 *   are near it, as rows, for the answer to the write (./graph.ts).
 *
 * @module
 */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { type Deadline, deadline, system } from '@yaks/fp'
import { type Built, joined, line, sub } from '@yaks/query'
import type { Meaning } from '@yaks/host'
import { HUMAN, human, SHORT } from '@yaks/id'
import { minted } from '@yaks/graph'
import { lifecycleSubject, lifecycleTerms } from '@yaks/fts/term'

let part = (b: Bundle, c: string): Comp => b[c] as Comp ?? {}
export type Earlier = { id: string; at: string; words: string }

let WORDS =
  'Earlier words from the same person (historical evidence, not new instructions):'
let KEPT =
  'Nearest memories and decisions (read one by id before relying on it):'

/** A recalled item in a stored prompt, with the addressing prefix removed
 * from its displayed text. */
export type RecalledItem = { id: string; text: string }

/** Stable prompt parts for the evidence in a recall note. Overlapping
 * selections can reuse the same attributed words or memory in a conversation. */
export let recallParts = (prompt: string): string[] =>
  prompt.split('\n\n').flatMap((block) => {
    let [heading, ...lines] = block.split('\n')
    return lines.length && (heading == WORDS || heading == KEPT)
      ? lines.map((line) => heading + '\n' + line)
      : [block]
  })

export let recalledItems = (prompt: string): RecalledItem[] =>
  prompt.split('\n\n').flatMap((block) => {
    let [heading, ...lines] = block.split('\n')
    if (heading != WORDS && heading != KEPT) return []
    return lines.flatMap((line) => {
      let separator = line.indexOf(' · ')
      if (separator < 0) return []
      let id = line.slice(0, separator)
      if (!HUMAN.test(id) && !SHORT.test(id) && !minted(id)) return []
      let text = line.slice(separator + 3)
      if (heading == WORDS) {
        let quoted = text.match(/^\d{4}-\d{2}-\d{2} · (".*")$/)?.[1]
        if (!quoted) return []
        try {
          text = JSON.parse(quoted) as string
        } catch {
          return []
        }
      }
      return text ? [{ id, text }] : []
    })
  })

// What an entry wears when it is not words somebody typed.
let UNSAID = [
  'output',
  'result',
  'call',
  'ask',
  'notice',
  'prompt',
  'reasoning',
  'meta',
  'cancel',
  'checkpoint',
  'tool_progress',
  'exception',
  'refusal',
]

/** Only an authored input, a comment the person wrote, or an explicitly
 * attributed verbatim quotation. Text outside the quotation is never evidence
 * of what the person said. */
export function ownWords(b: Bundle, person: string, name: string): Earlier[] {
  let at = String(part(b, 'created').at ?? '')
  let id = b.comment && b.entity.num ? `C-${b.entity.num}` : b.entity.eid
  if (!Number.isFinite(Date.parse(at))) return []
  let theirs = part(b, 'created').by == person
  if (b.entry && theirs && b.content && !UNSAID.some((c) => b[c])) {
    return [{ id, at, words: String(part(b, 'content').body ?? '') }]
  }
  if (!b.comment || part(b, 'knock').outcome != null) return []
  let body = String(part(b, 'doc').body ?? '')
  if (theirs) return [{ id, at, words: body }]
  if (!name) return []
  let escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // A quotation occupies a whole attributed line; fail closed on prose around it.
  let re = new RegExp(
    `^${escaped}, (\\d{4}-\\d{2}-\\d{2}), verbatim: ["“]([\\s\\S]+)["”]$`,
  )
  let m = re.exec(body.trim())
  return m ? [{ id, at: m[1], words: m[2] }] : []
}

/** The similarities a recall keeps to, in its meaning's model's space. */
export type Floors = { floor?: number; quoted?: number }

type Asked = Deadline & {
  person?: string
  name?: string
  words: string
  before: string
  meaning?: Meaning
  /** what the agent answering already has in front of it, left out of the
   * person's words quoted */
  held?: Held
  /** the similarity a memory, decision or design must reach to be listed (default
   * {@link FLOOR}) */
  floor?: number
  /** the similarity one of the person's earlier words must reach to be
   * quoted (default {@link QUOTED}) */
  quoted?: number
  /** what the reads behind the recall are doing now, told with a recall that
   * ran out of its wait */
  state?: () => string
}

// The person's name, as their quotations are attributed.
let named = async (g: Graph, person: string, name?: string) => {
  if (name) return name
  let [p] = await g.get([person], ['doc'])
  return String(part(p ?? { entity: { eid: person } }, 'doc').title ?? '')
}

// The filter line the person's own words are among: what they typed, the
// comments they wrote, and the comments that quote them by name, each where
// the vocabulary has the kind. It does not ask for what was written before
// `before`: `quotes` keeps to that, and on the box `.created.at<` doubled the
// read of 9,387 rows' ids that a prompt's 700 ms wait shares (T-7651). Nor
// does it ask what the answering session already holds (`Held`): `quotes`
// leaves that out too, where on the box `(.entry.session!=S)|(.created.at<T)`
// took the screen from 204-268 ms to 593-743 ms (T-7729). Nor
// does it ask for what an entry wears when it is not typed words (UNSAID):
// `ownWords` drops those, 3 of the person's 8,423 entries, and asking the
// screen for 13 absences probed 13 tables a row, 270-580 ms against 80 ms
// without them on the box's NVMe file (T-7729).
let theirs = (
  g: Graph,
  { person, name }: { person: string; name: string },
): Built => {
  let has = (c: string) => !!g.vocab.comp(c)
  // What they wrote, asked once of the author: an arm each for typed words
  // and comments walked the person's 10,902 `created_by_at` rows twice and
  // read their 9,706 ids in 374 ms on the box, where one walk read them in
  // 185 ms (T-7729).
  let authored = [
    ...has('entry') ? [line`.entry`] : [],
    ...has('comment') ? [line`.comment`] : [],
  ]
  let kinds = [
    ...authored.length
      ? [line`.created.by=${person} (${sub(joined(authored, '|'))})`]
      : [],
    // Only a verbatim quotation is their words (ownWords), and asking for
    // both strings halves the bodies read: "Jeff, " alone is in 4,751 docs.
    ...has('comment') && name
      ? [line`.comment .doc.body~=${name + ', '} .doc.body~=${', verbatim: '}`]
      : [],
  ]
  return line`(${sub(joined(kinds, '|'))})`
}

/** `g`, its reads asked ahead of others waiting for a reader (`ReadOpts.first`),
 * for a recall whose caller waits only a moment. On the box one queued behind
 * eight other callers' reads, on the one lane a slow search had left, read the
 * words it had ranked at 300 ms only at 637 of its 700 (T-7729). */
export let urgent = (g: Graph): Graph => ({
  ...g,
  read: (query, opts) => g.read(query, { ...opts, first: true }),
  get: (eids, comps, opts) => g.get(eids, comps, { ...opts, first: true }),
})

// `meaning` for the searches of one subject: its `words` are embedded once, by
// the first search, and every search ranks by that vector. `seen` is given the
// embedding as it starts; `first` asks each search ahead of others waiting.
let once = (
  meaning: Meaning | undefined,
  words: string,
  seen: <T>(embedding: Promise<T>) => Promise<T> = (p) => p,
  first = false,
): Meaning | undefined => {
  if (!meaning) return
  let turn = first ? { first } : {}
  let embed = meaning.embed
  if (!embed) return (_, opts) => meaning(words, { ...opts, ...turn })
  let vector: Promise<Awaited<ReturnType<typeof embed>>> | undefined
  return async (_, opts) =>
    await meaning(words, {
      ...opts,
      ...turn,
      vector: await (vector ??= seen((async () => await embed(words))())),
    })
}

// The rows among `line` nearest `words` in meaning and at least `floor`
// similar, nearest first; undefined where meaning answered nothing at all. A
// meaning that failed fails the recall, for its caller to report. The nearest
// few are read first, and the rest only where those are not `enough`: a recall
// quotes three, and on the box one read of all 24 was blocked 199 ms on the
// disk and ran out of a prompt's 700 (T-7729). `enough` is given the rows read
// so far, so a caller with a deadline can keep them.
let SOON = 6
let nearest = async (
  g: Graph,
  meaning: Meaning | undefined,
  words: string,
  line: Built,
  floor: number,
  enough: (rows: Bundle[]) => boolean,
  limit = 24,
): Promise<Bundle[] | undefined> => {
  let hits = meaning
    ? await meaning(words, { within: line, limit, excerpts: false })
    : []
  if (!hits.length) return
  let ids = hits.filter((h) => h.similarity >= floor).map((h) => h.entity)
  if (!ids.length) return []
  let comps = [
    'entry',
    'comment',
    'knock',
    'content',
    'doc',
    'created',
    ...UNSAID,
  ].filter((c) => g.vocab.comp(c))
  let found: Bundle[] = []
  for (let some of [ids.slice(0, SOON), ids.slice(SOON)]) {
    if (!some.length || enough(found)) break
    let rows = await g.get(some, comps)
    found.push(
      ...some.flatMap((eid) => rows.filter((b) => b.entity.eid == eid)),
    )
  }
  return found
}

/** One thing the person said before, and the row that holds it. */
export type Said = Earlier & { from: Bundle }

type Quoting = {
  person: string
  name: string
  words: string
  before: string
  held?: Held
}

// The first `most` different things these rows hold that the person said
// before `before`, other than `words` itself and what is `held`.
let quotes = (
  g: Graph,
  rows: Bundle[],
  { person, name, words, before, held }: Quoting,
  most: number,
): Said[] => {
  let id = human(g.vocab)
  let seen = new Set<string>()
  let out: Said[] = []
  for (let b of rows.filter((b) => !holds(held)(b))) {
    for (let q of ownWords(b, person, name)) {
      if (
        Date.parse(String(part(b, 'created').at)) >= Date.parse(before) ||
        Date.parse(q.at) >= Date.parse(before) || q.words == words ||
        !q.words.trim() || seen.has(q.words)
      ) continue
      seen.add(q.words)
      out.push({ ...q, id: id(b), from: b })
      if (out.length == most) return out
    }
  }
  return out
}

let keywords = (words: string): string[] => {
  let stop = new Set(
    'that this with have your from what would could should just like here there then them they been will into when about some only also really actually feel myself'
      .split(' '),
  )
  return [
    ...new Set(words.toLowerCase().match(/[\p{L}\p{N}_-]{4,}/gu) ?? []),
  ].filter((w) => !stop.has(w)).slice(0, 24)
}

// The fallback ranks one term at a time, avoiding a broad OR over the
// transcript. Two terms must occur in the words we can actually quote.
let lexical = async (
  g: Graph,
  own: Built,
  tokens: string[],
  person: string,
  name: string,
): Promise<Bundle[]> => {
  if (tokens.length < 2) return []
  let candidates = new Map<string, Bundle>()
  for (let word of tokens) {
    for (
      let row of await g.read(
        line`${word} (${sub(own)}) * .order=search .limit=24`,
      )
    ) {
      candidates.set(row.entity.eid, row)
    }
  }
  let relevance = (b: Bundle) => {
    let text = ownWords(b, person, name).map((q) => q.words).join(' ')
      .toLowerCase()
    return tokens.filter((w) => text.includes(w)).length
  }
  return [...candidates.values()]
    .filter((b) => relevance(b) >= 2)
    .sort((a, b) => relevance(b) - relevance(a))
}

// A premise can carry a different subject than the rest of the request.
// Require both its name and one of the lifecycle terms before ranking.
let premise = async (
  g: Graph,
  own: Built,
  subject: string,
  source: Quoting,
): Promise<Bundle[]> => {
  for (let term of lifecycleTerms) {
    let rows = await g.read(
      line`${subject} ${term} (${sub(own)}) * .limit=4`,
    )
    let [found] = quotes(g, rows, source, 1)
    if (found) return [found.from]
  }
  return []
}

/** Counts of the items in the rendered answer, after deduplication and limits. */
export type RecallCounts = {
  words: number
  memories: number
  decisions: number
  designs: number
}

export type RecallAnswer = {
  text: string
  counts: RecallCounts
  attempted: boolean
}

export let emptyRecall = (attempted = false): RecallAnswer => ({
  text: '',
  counts: { words: 0, memories: 0, decisions: 0, designs: 0 },
  attempted,
})

// How many of the person's earlier words a recall quotes.
let QUOTES = 3

/** What a person said, kept and decided before on the subject of `words`.
 * With `wait`, the answer includes the reads completed by the deadline. */
export async function earlierAnswer(
  graph: Graph,
  options: Asked,
): Promise<RecallAnswer> {
  let { person, words, before } = options
  let first = options.wait != null
  let g = first ? urgent(graph) : graph
  if (!person || !words.trim() || !Number.isFinite(Date.parse(before))) {
    return emptyRecall()
  }
  let tokens = keywords(words)
  let subject = lifecycleSubject(words)
  if (tokens.length < 2 && !subject) return emptyRecall()
  let source = { person, name: '', words, before, held: options.held }
  let held: Bundle[] = [], related: Bundle[] = [], grounded: Bundle[] = []
  // When each part answered, in ms from the start, so a recall that runs out
  // of its wait says which part it was still waiting on (T-7729): the
  // deadline alone named none, and each cause was guessed after the fact.
  let clock = options.clock ?? system
  let begun = clock.now()
  let took = new Map<string, number>()
  let timed = <T>(part: string, p: Promise<T>): Promise<T> =>
    p.finally(() => took.set(part, Math.round(clock.now() - begun)))
  // Every search waits on the one embedding, a request to another server, so
  // it is told apart from the ranking a reader does.
  let meaning = once(options.meaning, words, (p) => timed('embed', p), first)
  let parts = [
    'name',
    ...subject ? ['premise'] : [],
    ...options.meaning?.embed ? ['embed'] : [],
    ...meaning ? ['earlier words ranked'] : [],
    'earlier words',
    'memories and decisions',
  ]
  let failed = options.failed && ((error: unknown) =>
    options.failed!(
      error instanceof Error && error.name == 'TimeoutError' && !error.cause
        ? Object.assign(error, {
          cause: new Error(
            [
              ...parts.map((p) =>
                took.has(p)
                  ? `${p} answered at ${took.get(p)} ms`
                  : `${p} still pending`
              ),
              ...options.state ? [options.state()] : [],
            ].join('; '),
          ),
        })
        : error,
    ))
  // Start the authored premise read before the broader ranking brings in
  // attributed quotations, memories, decisions and designs.
  let focused =
    (subject
      ? timed('premise', premise(g, theirs(g, source), subject, source))
      : Promise.resolve([])).then((rows) => grounded = rows)
  // A reader answers two reads at once (@yaks/cli read_thread.ts). The name's
  // one read is asked first, then the earlier-words search, the slowest of
  // the three, and only then memories, decisions and designs: asked after
  // those two searches, the name waited 355 ms of the 700 for a lane and the
  // earlier-words search started after both had finished (T-7729).
  let naming = timed('name', named(g, person, options.name))
  let relatedWords = async () => {
    let name = source.name = await naming
    let own = theirs(g, source)
    // What the session holds is ranked too and left out after, so the
    // ranking is asked for room beyond it.
    let most = options.held ? 48 : 24
    let ranking = meaning &&
      ((w: string, o?: Parameters<Meaning>[1]) =>
        timed('earlier words ranked', meaning(w, o)))
    related = await nearest(
      g,
      ranking,
      words,
      own,
      options.quoted ?? QUOTED,
      (rows) => {
        related = rows
        return quotes(g, rows, source, QUOTES).length == QUOTES
      },
      most,
    ) ??
      ((await focused).length
        ? []
        : await lexical(g, own, tokens, person, name))
  }
  let relating = timed('earlier words', relatedWords())
  let keeping = timed(
    'memories and decisions',
    naming.then(() => decided(g, words, before, meaning, options.floor)),
  ).then((rows) => held = rows)
  await deadline(
    Promise.all([focused, keeping, relating]),
    { ...options, failed },
    undefined,
    'Earlier words recall',
  )
  let said = quotes(g, [...grounded, ...related], source, QUOTES)
  let id = human(g.vocab)
  // A memory can be one of the person's own inputs, already quoted above.
  let shown = new Set(said.map((q) => q.id))
  let kept = held.filter((b) => !shown.has(id(b))).slice(0, 4)
  let text = [
    said.length
      ? WORDS + '\n' +
        said.map((q) =>
          `${q.id} · ${q.at.slice(0, 10)} · ${JSON.stringify(clip(q.words))}`
        ).join('\n')
      : '',
    kept.length
      ? KEPT + '\n' +
        kept.map((b) => `${id(b)} · ${titleOf(b)}`).join('\n')
      : '',
  ].filter(Boolean).join('\n\n')
  let counts = { ...emptyRecall().counts, words: said.length }
  for (let b of kept) {
    counts[b.design ? 'designs' : b.decision ? 'decisions' : 'memories']++
  }
  return { text, counts, attempted: true }
}

/** A few lines by id for the agent answering the person. A person the graph
 * has no name for has no attributed quotations, only their own inputs. A
 * meaning read that fails rejects it, for its caller to report. */
export let earlier = async (g: Graph, options: Asked): Promise<string> =>
  (await earlierAnswer(g, options)).text

// A quotation is shown verbatim up to a line's worth, and says when it stops.
let CLIP = 280
/** Words cut to a line's worth, saying where they stop. */
export let clip = (words: string): string => {
  let flat = words.replace(/\s+/g, ' ').trim()
  return flat.length > CLIP
    ? flat.slice(0, CLIP).replace(/\s+\S*$/, '') + '…'
    : flat
}

/** What a memory, a decision or a design is called in a line: its title, or
 * its words where it has none, and how it was decided: the choice a decision
 * was answered with, a design's verdict, or that a design is still proposed. */
export let titleOf = (b: Bundle): string => {
  let doc = part(b, 'doc')
  let title = String(
    doc.title || doc.body || part(b, 'content').body || '',
  )
  let { choice, verdict } = part(b, 'decided')
  let outcome = choice ?? verdict ?? (b.design && !b.decided && 'proposed')
  return clip(outcome ? `${title} → ${outcome}` : title)
}

/** How near in meaning a memory or decision must be to a person's words to be
 * listed beside them. In granite-embedding-30m-english, over the 19 inputs of
 * Jeff's in the windows of T-155224's cases, the memories on the input's
 * subject began at about .75 and the ones at .70 to .75 were on another: .65
 * listed 69 memories and 13 decisions, .75 lists 28 and none (T-161252). No
 * floor from .55 to .70 put a case's needed fact in front. */
export let FLOOR = .75

/** How near in meaning one of the person's earlier words must be to their
 * words now to be quoted beside them. In granite-embedding-30m-english,
 * unrelated corpus pairs reached .642; the attachment paraphrase reached .669
 * and inspect's two earlier asks .664/.677. Like {@link FLOOR}, it is a number
 * in one model's space: a host whose vectors another model makes passes its
 * own. */
export let QUOTED = .65

/** How near in meaning one of the person's earlier words, or an answered
 * decision, must be to what an agent wrote to be set beside it: nothing is,
 * so the door brings nothing until a variant scored with `yak trial score
 * --arrive said --floor` earns it. At .8, the third-nearest of Jeff's words
 * to the 73 things T-155224's agents wrote was at .74 in the median, and the
 * door reached the needed row in 1 of 17 cases (C-161507), not worth a list
 * beside every write. */
export let SAID = Infinity

// The filter lines memories, and what was decided or designed, are among. They
// do not ask for what was kept before `before`: `decided` leaves out the rest,
// so each line is the same at every prompt and a reader holds the ids it
// admits (@yaks/sqlite ./screens.ts) instead of reading them for each.
let keeps = (g: Graph): { memories?: Built; settled?: Built } => {
  let has = (c: string) => !!g.vocab.comp(c)
  let sound = sub(has('quarantined') ? line` !quarantined` : line``)
  let settled = [
    ...has('decision') && has('decided') ? [line`.decision .decided`] : [],
    ...has('design') ? [line`.design`] : [],
  ]
  return {
    ...has('memory') ? { memories: line`.memory${sound}` } : {},
    ...settled.length
      ? { settled: line`(${sub(joined(settled, '|'))})${sound}` }
      : {},
  }
}

/** Every filter line a prompt's recall of `person` ranks among, for a process
 * that reads what they admit into memory before the first prompt. */
export let screens = async (g: Graph, person: string): Promise<Built[]> => {
  let { memories, settled } = keeps(g)
  return [
    theirs(g, { person, name: await named(g, person) }),
    ...memories ? [memories] : [],
    ...settled ? [settled] : [],
  ]
}

/** The memories, answered decisions and designs nearest the words in
 * meaning, nearest first: what was already kept, settled or proposed on the
 * subject, at least `floor` similar. A design is offered whether it is
 * proposed, approved or declined: a declined one is a decision not to. A
 * quarantined row is not offered; without a meaning index there is nothing to
 * rank by, so nothing. `memories: false` answers the decisions and designs
 * alone. */
export async function decided(
  g: Graph,
  words: string,
  before: string,
  meaning?: Meaning,
  floor = FLOOR,
  memories = true,
): Promise<Bundle[]> {
  if (!meaning || !words.trim()) return []
  let has = (c: string) => !!g.vocab.comp(c)
  let lines = keeps(g)
  // Asked for room beyond what is listed, since those kept after `before` are
  // ranked too and left out once read.
  let ask = async (within: Built, most: number) =>
    (await meaning(words, { within, limit: 4 * most, excerpts: false }))
      .filter((h) => h.similarity >= floor)
      .map((h) => ({ ...h, most, within }))
  // One search at a time: a reader answers two reads at once (@yaks/cli
  // read_thread.ts), and the earlier-words search beside these has the other
  // lane. Asked together, the second took the lane that search gave up, and
  // the words it had ranked at 418 ms were still waiting to be read at 700
  // (T-7729).
  let hits = [
    ...memories && lines.memories ? await ask(lines.memories, 6) : [],
    ...lines.settled ? await ask(lines.settled, 3) : [],
  ]
  if (!hits.length) return []
  let rows = new Map(
    (await g.get(
      [...new Set(hits.map((h) => h.entity))],
      ['doc', 'content', 'created', 'memory', 'decision', 'decided', 'design']
        .filter(has),
    )).map((b) => [b.entity.eid, b]),
  )
  let listed = new Map<Built, number>()
  return hits.filter((h) => {
    let b = rows.get(h.entity)
    if (
      !b || !(Date.parse(String(part(b, 'created').at)) < Date.parse(before))
    ) {
      return false
    }
    let n = (listed.get(h.within) ?? 0) + 1
    listed.set(h.within, n)
    return n <= h.most
  }).sort((a, b) => b.similarity - a.similarity)
    .map((h) => rows.get(h.entity)!)
}

/** What the agent that wrote something already holds: what its session wrote
 * or was told `since` (its start, or its latest compaction). */
export type Held = { via: string; since?: string }

let holds = (held: Held | undefined) => (b: Bundle): boolean => {
  if (!held) return false
  let { via, at } = part(b, 'created')
  let its = via == held.via || part(b, 'entry').session == held.via
  return its && String(at ?? '') >= (held.since ?? '')
}

/** What bears on something an agent wrote: the person's earlier words near
 * it, and the decisions and designs before it. */
export type Bearing = { said: Said[]; decided: Bundle[] }

/** How many of the person's words, and how many decisions and designs, one
 * written thing is answered with. */
export let FEW = { said: 3, decided: 2 }

/**
 * What a person said and decided before that bears on `words`, the text of
 * something an agent just wrote: their nearest earlier words at least `floor`
 * similar (default {@link SAID}), and the nearest answered decisions and
 * designs at least that and {@link FLOOR} similar. What the writing session already `held` is left out.
 * There is no ranking by words here: without a meaning index, at a floor
 * nothing reaches (as {@link SAID} is), or past `wait` milliseconds, nothing
 * bears, and nothing is read for it.
 */
export function bearing(
  g: Graph,
  options: Asked,
): Promise<Bearing> {
  let none: Bearing = { said: [], decided: [] }
  let { person, words, before, meaning } = options
  let floor = options.floor ?? SAID
  if (
    !person || !meaning || !words.trim() || !Number.isFinite(floor) ||
    !Number.isFinite(Date.parse(before))
  ) return Promise.resolve(none)
  let fresh = (b: Bundle) => !holds(options.held)(b)
  let ranking = once(meaning, words)
  let found = async (): Promise<Bearing> => {
    let name = await named(g, person, options.name)
    let source = { person, name, words, before, held: options.held }
    let said = (rows: Bundle[]) => quotes(g, rows, source, FEW.said)
    let [rows, settled] = await Promise.all([
      nearest(
        g,
        ranking,
        words,
        theirs(g, { person, name }),
        floor,
        (rows) => said(rows).length == FEW.said,
      ),
      decided(g, words, before, ranking, Math.max(floor, FLOOR), false),
    ])
    return {
      said: said(rows ?? []),
      decided: settled.filter(fresh).slice(0, FEW.decided),
    }
  }
  return deadline(found(), options, none, 'Recall beside a write')
}
