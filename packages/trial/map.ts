/** The behavior map, read from what is recorded: for each part of a persona
 * (a document it carries or reads, or the persona's own text) and each skill,
 * a cheap model is handed the part's words, its memory's `context` and
 * whether it is `feedback`, the entry its words came from, the commits that
 * name or added it, and the behaviors that exist. It answers which of them
 * the part was written for, and any it was written for that none says. Each
 * becomes a `shapes` edge from the part; a new behavior is a
 * `behavior{} + doc{title}` that `cites` the correction it came from.
 *
 * `ask` and `read` are pure: what the model is told, and what its reply
 * writes. Gathering the record and asking the model are the command's
 * (./cli.ts `trial_map`).
 * @module
 */
import type { Bundle, Eid } from '@yaks/graph'
import { link, type Relation } from '@yaks/edge'

/** One part as recorded: its words and where they came from. */
export type Part = {
  eid: Eid
  /** its short id (M-96, N-1) or a skill's name */
  id: string
  title: string
  text: string
  /** the memory's `context` */
  context?: string
  /** it is someone's correction (`feedback{}`) */
  feedback?: boolean
  /** the entry its words came from and the one they answered, where found */
  entry?: { eid: Eid; text: string; before?: string }
  /** the commits that name or added it, message and all */
  commits?: string[]
}

/** A behavior that exists: its eid and its line. */
export type Known = { eid: Eid; title: string }

// The most of any one source a model is handed, in characters.
let CAP = 40_000
let cut = (s: string, n = CAP) => s.length > n ? s.slice(0, n) + ' …' : s

/** What the model is told: its instructions, then the part with its record
 * and every behavior that exists, numbered. */
/// let asked = ask({ eid: 'm', id: 'M-1', title: 'Fork', text: 'fork fork', feedback: true }, [{ eid: 'b', title: 'Work is delegated' }])
/// asked.text.includes('1. Work is delegated') -> true
/// asked.text.includes('It is a correction') -> true
export let ask = (
  part: Part,
  known: Known[],
): { instructions: string; text: string } => ({
  instructions:
    "You map one part of an AI agent's instructions to the behaviors it was written to bring about or stop. " +
    'A behavior is something agents do or should not do, said in under fifteen words in the present tense, ' +
    'broad enough that one test case could check it across many parts. ' +
    'Read the part, and its record of why it was written, then reply with only a JSON object: ' +
    '{"shapes": [the numbers of the listed behaviors it was written for], "new": ["a line for each main behavior it was written for that no listed one covers"]}. ' +
    "Name a listed behavior only when this part's own words aim at it, and use it wherever it covers the same ground. " +
    'Most parts shape one to three behaviors and add none or one.',
  text: [
    `# Part ${part.id}: ${part.title}`,
    cut(part.text),
    ...part.feedback ? ['It is a correction someone gave.'] : [],
    ...part.context ? ['## Its context', cut(part.context, 4000)] : [],
    ...part.entry
      ? [
        ...part.entry.before
          ? ['## What its words answered', cut(part.entry.before, 3000)]
          : [],
        '## The entry its words came from',
        cut(part.entry.text, 4000),
      ]
      : [],
    ...part.commits?.length
      ? ['## Commits', cut(part.commits.join('\n\n'), 4000)]
      : [],
    '## Behaviors that exist',
    known.length
      ? known.map((k, i) => `${i + 1}. ${k.title}`).join('\n')
      : '(none yet)',
  ].join('\n\n'),
})

/** What a reply writes: a `shapes` edge to each behavior it names, and a new
 * behavior for each line it adds, citing the part's correction (the entry its
 * words came from, and the part where it is one), shaped by the part. A line
 * that says a known behavior word for word is that behavior. A reply that is
 * no JSON object writes nothing. */
/// let rel = (label: string) => ({ label, id: label })
/// let part = { eid: 'm', id: 'M-1', title: 'T', text: 'x', feedback: true }
/// let rows = read(part, [{ eid: 'b', title: 'Forks' }], 'ok {"shapes": [1, 7], "new": ["Asks stay short"]}', { shapes: rel('shapes'), cites: rel('cites'), mint: () => 'n' })
/// rows.map((r) => [r.edge ?? r.doc, Object.keys(r).at(-1)]) -> [[{ from: 'm', to: 'b' }, 'shapes'], [{ title: 'Asks stay short' }, 'doc'], [{ from: 'n', to: 'm' }, 'cites'], [{ from: 'm', to: 'n' }, 'shapes']]
/// read(part, [], 'no', { shapes: rel('shapes'), cites: rel('cites'), mint: () => 'n' }) -> []
export let read = (
  part: Part,
  known: Known[],
  reply: string,
  o: { shapes: Relation; cites: Relation; mint: () => Eid },
): Bundle[] => {
  let said = parsed(reply)
  if (!said) return []
  let named = (said.shapes ?? []).flatMap((n) => {
    let k = known[Number(n) - 1]
    return k ? [k.eid] : []
  })
  let lines = (said.new ?? []).map((l) => String(l).trim()).filter(Boolean)
  let fresh: Bundle[] = []
  for (let title of new Set(lines)) {
    let same = known.find((k) => k.title.toLowerCase() == title.toLowerCase())
    if (same) {
      named.push(same.eid)
      continue
    }
    let eid = o.mint()
    let cited = [
      ...part.entry ? [part.entry.eid] : [],
      ...part.feedback ? [part.eid] : [],
    ]
    fresh.push(
      { entity: { eid }, behavior: {}, doc: { title } },
      ...[...new Set(cited)].map((c) => link(eid, o.cites, c)),
      link(part.eid, o.shapes, eid),
    )
  }
  return [
    ...[...new Set(named)].map((b) => link(part.eid, o.shapes, b)),
    ...fresh,
  ]
}

/** The last JSON object in a reply, or nothing where there is none. */
export let parsed = (
  reply: string,
): Record<string, unknown[] | undefined> | undefined => {
  let from = reply.indexOf('{'), to = reply.lastIndexOf('}')
  if (from < 0 || to < from) return undefined
  try {
    let v = JSON.parse(reply.slice(from, to + 1))
    return v && typeof v == 'object' ? v : undefined
  } catch {
    return undefined
  }
}

/** A part's words: its doc's body and its content's, where it has both (a
 * skill's description, then the skill). */
/// text({ entity: { eid: 's' }, doc: { body: 'when' }, content: { body: 'how' } }) -> 'when\n\nhow'
export let text = (b: Bundle | undefined): string => {
  let doc = b?.doc as { body?: unknown } | undefined
  let content = b?.content as { body?: unknown } | undefined
  return [doc?.body, content?.body].filter(Boolean).map(String).join('\n\n')
}

// The first line Jeff's words are quoted on, as far as a sentence goes: what
// the entry they came from holds verbatim.
/// quoted('Jeff, verbatim:\n\n> we need to fork more often. stop now\n> more') -> 'we need to fork more often.'
/// quoted('no quote') -> undefined
export let quoted = (body: string): string | undefined => {
  let line = body.split('\n').find((l) => /^>\s*\S/.test(l))
  let said = line?.replace(/^>\s*/, '').replace(/\*/g, '').trim()
  return said?.match(/^.{20,}?[.!?](?=\s|$)/)?.[0] ?? said?.slice(0, 160)
}

/** What the record holds of one part, read from the graph: its words, its
 * memory's context, whether it is feedback, and the entry its words came
 * from (itself, where it is an entry, else the earliest entry of the person
 * whose correction it is holding its first quoted line), with the entry
 * before that one in its session, which its words answered. Commits are the
 * caller's to add. */
export let recorded = async (
  o: {
    /** the entry holding a person's words (@yaks/memory/tools `holding`) */
    holding: (said: string, by: Eid) => Promise<Bundle | undefined>
    /** the latest entry with text before one in its session */
    before: (session: Eid, seq: number) => Promise<Bundle | undefined>
  },
  b: Bundle,
  id: string,
): Promise<Part> => {
  let words = text(b)
  let memory = b.memory as { context?: string } | undefined
  let feedback = b.feedback as { by?: Eid } | undefined
  let doc = b.doc as { title?: string } | undefined
  let said = !b.entry && feedback?.by ? quoted(words) : undefined
  let held = b.entry
    ? b
    : said
    ? await o.holding(said, feedback!.by!)
    : undefined
  let at = held?.entry as { session?: Eid; seq?: number } | undefined
  let before = at?.session && typeof at.seq == 'number'
    ? await o.before(at.session, at.seq)
    : undefined
  return {
    eid: b.entity.eid,
    id,
    title: doc?.title || words.split('\n')[0].slice(0, 120),
    text: words,
    ...memory?.context ? { context: memory.context } : {},
    ...feedback ? { feedback: true } : {},
    ...held
      ? {
        entry: {
          eid: held.entity.eid,
          text: text(held),
          ...before ? { before: text(before) } : {},
        },
      }
      : {},
  }
}
