// Rendering a persona: one markdown document — the persona's own `doc`, then
// the documents it includes in full, then a list of the ones it only mentions
// by id. This is the text an agent is given at the top of its context.
//
// The persona's `doc` body is the instruction text (./vocab.json declares it
// that way), so it comes first and everything after it is a document the
// persona links to. Its words live in `doc.body` or `content.body`: a memory
// may mark a document, a comment or a transcript entry, and a persona linking
// to any of them renders the words where they already live. That is why there is no
// memory-shaped index line here and no section only memories may enter —
// restating another package's components is exactly what would stop this
// document carrying the next kind of thing somebody writes.
//
// Two sections, because there are two things a persona does with a document:
// it includes one (the body appears in full, so the reader has read it before
// starting) or it lists one (a line saying it exists, so the reader can ask
// for it). A section for a budget would be wrong, because the budget belongs
// to the caller: it is the one that knows the size of the context window.
//
// Between them, the goals of the projects the persona runs (./worn.ts), a
// line each: its title and its measure. A goal's body is the why behind it,
// which an agent asks for by id like any Read; what it needs every turn is
// what the goal is and how to tell where it stands.
//
// Authored order, and nothing cleverer. The fleet's materializer sorted these
// by a warmth score that decayed against the wall clock, so two documents
// nobody had touched could swap places between renders, and a file written
// from it went stale with no graph write behind it. An edge's `ord` is a
// stored fact and the entity's number is another; both are stable, and a
// reader who wants a different order moves the edge.
//
// Markdown assembled from parts, never pasted together: each body is its own
// small document under an H1 of its own with a `---` rule above it, so a body
// may use `##` freely without colliding with the enclosing structure. Every
// title and id this module writes goes through @yaks/text's `safe` first — a
// control byte in a title is not something the terminal printing this should
// have to survive. A BODY does not: it is the author's whole document, and
// `safe` would strip the line breaks that make it one.

import type { Bundle, Comp } from '@yaks/graph'
import { BODY, DOC, TITLE } from '@yaks/doc'
import { human } from '@yaks/id'
import { drawn } from '@yaks/markdown/structural'
import { safe } from '@yaks/text'
import type { Vocab } from '@yaks/vocab'
import { PART } from './part.ts'
export { PART }

/** A topic a persona lists in its glossary (@yaks/topic), and under it the
 * topics to understand first (`requires`), each drawn once. */
export type Topic = { b: Bundle; needs: Topic[] }

/** A persona and the documents it is built from: both sets, already resolved
 * and ordered, and the tools it offers. */
export type Worn = {
  /** the persona itself — its `doc` body is the instruction text */
  persona: Bundle
  /** the documents it includes: each body in full */
  contains: Bundle[]
  /** the documents it only mentions: one line apiece */
  names: Bundle[]
  /** its glossary: each topic it contains, one line apiece, its title and
   * its cover, with the topics that one requires listed under it */
  topics: Topic[]
  /** the tools a session wearing it is offered: each registered tool
   * (@yaks/tools' `tool{name}`) it or a persona it includes contains. Never
   * part of its text. */
  tools: Bundle[]
  /** the saved queries a session wearing it is told the rows of when it
   * starts and after each compaction: each `board{query}` (@yaks/project) it
   * or a persona it includes contains. Resolved at delivery, never part of
   * its text. */
  queries: Bundle[]
  /** the open goals of the projects it runs (@yaks/goal), in number order:
   * one line apiece, its title and its measure */
  goals: Bundle[]
}

/** The heading over a persona's glossary of topics. */
export let TOPICS = '## Topics'

// Printed once, under that heading. Which tool opens one is the caller's
// business, as it is for a Read.
let OPEN =
  'What things here are called, a line each. Open one by its id for its full guide and subtopics.'

/** The heading over the goals a persona carries. */
export let GOALS = '## Goals'

// Printed once, under that heading.
let AIM =
  'What the work here serves. Nothing finishes a goal; work satisfies it.'

/** The heading over the documents a persona only mentions by id. */
export let NAMED = '## Reads'

// Printed once, under that heading: a reader who meets an id needs to know it
// is an id and not a citation. Which tool resolves it is the caller's
// business, not this package's.
let ASK = 'Named here, not carried — ask the graph for one by id.'

let doc = (b: Bundle): Comp => (b[DOC] ?? {}) as Comp

let prop = (b: Bundle, name: string): string => {
  let value = doc(b)[name]
  if (name == BODY && !value) value = (b.content as Comp | undefined)?.body
  return value == null ? '' : String(value)
}

/**
 * A persona as one markdown document. Takes the loaded vocabulary the bundles
 * came from first — `let render = voice(vocab)`, then `render(worn)`.
 *
 * ```md
 * # N-1 Shep
 *
 * the instruction text itself
 *
 * ---
 *
 * ## Topics
 *
 * What things here are called, a line each. Open one by its id for its full guide and subtopics.
 *
 * - [Space](Q-74): a person's place, with its own apps and people
 *   - [App](Q-75): something a *Space* made or installed
 *
 * ---
 *
 * # M-3 delegation discipline
 *
 * an included document, in full
 *
 * ---
 *
 * ## Goals
 *
 * What the work here serves. Nothing finishes a goal; work satisfies it.
 *
 * - V-2 Every command is fast — measure: p95 of common commands
 *
 * ---
 *
 * ## Reads
 *
 * Named here, not carried — ask the graph for one by id.
 *
 * - M-9 tickets carry signal
 * ```
 *
 * A pure function: give it bundles and it returns text. Where that text goes
 * — a file, a repo, the system prompt of a spawned agent — is the caller's
 * decision, which is why nothing here writes a file.
 */
export let voice = (vocab: Vocab): (worn: Worn) => string => {
  let print = printed(vocab)
  return (worn) => {
    let { said, topics, goals, reads } = print(worn)
    let list = (l: Listed) =>
      [l.head, l.lines.map((s) => s.text).join('\n')].join('\n\n')
    let [own, ...docs] = said
    return [
      own.text,
      ...topics ? [list(topics)] : [],
      ...docs.map((p) => p.text),
      ...goals ? [list(goals)] : [],
      ...reads ? [list(reads)] : [],
    ].join(PART) + '\n'
  }
}

/** One part of a persona as {@link voice} prints it: the text of the
 * persona's own body or of a document it contains, and the bundle it came
 * from. */
export type Said = { b: Bundle; text: string }

/** A section of a persona printed a line per bundle: its heading, then the
 * lines. */
export type Listed = { head: string; lines: Said[] }

/** A persona as {@link voice} prints it, in parts: what it says in full,
 * in order, the glossary of topics that follows its own text, the goals it
 * carries, and the Reads it names by title, each line beside the bundle it
 * names. `voice` joins these and nothing else, so a page
 * drawing them draws the very text an agent is given. */
export type Printed = {
  said: Said[]
  topics?: Listed
  goals?: Listed
  reads?: Listed
}

/** A persona as {@link voice} prints it, in its parts. */
export let printed = (vocab: Vocab): (worn: Worn) => Printed => {
  let id = human(vocab)
  let head = (b: Bundle): string => safe(`${id(b)} ${prop(b, TITLE)}`).trim()
  let aim = (b: Bundle): string => {
    let measure = safe(String((b.goal as Comp | undefined)?.measure ?? ''))
      .trim()
    return `- ${head(b)}${measure ? ` — measure: ${measure}` : ''}`
  }
  // A topic as the glossary names it: its title linked to its id, then the
  // first paragraph of its cover, and under it the topics it requires.
  let entry = (t: Topic, indent = ''): Said[] => {
    let doc = (t.b[DOC] ?? {}) as Comp
    let name = safe(
      String(doc.title || (t.b.topic as Comp | undefined)?.name || ''),
    ).trim()
    let cover = safe(
      String(doc.body ?? '').trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' '),
    )
    return [
      {
        b: t.b,
        text: `${indent}- [${name || id(t.b)}](${id(t.b)})${
          cover ? `: ${cover}` : ''
        }`,
      },
      ...t.needs.flatMap((n) => entry(n, indent + '  ')),
    ]
  }
  return ({ persona, contains, names, goals, topics = [] }) => {
    // A body's eids are drawn as the ids of what the persona carries, or as
    // short handles (@yaks/markdown `drawn`): an agent never reads a uuid.
    let own = new Map(
      [persona, ...contains, ...names, ...goals].filter((b) => b.entity.num)
        .map((b) => [b.entity.eid, id(b)]),
    )
    let part = (b: Bundle): Said => ({
      b,
      text: [
        `# ${head(b)}`,
        drawn(prop(b, BODY).trim(), (eid) => own.get(eid)),
      ].filter(Boolean).join('\n\n'),
    })
    return {
      said: [persona, ...contains].map(part),
      ...topics.length
        ? {
          topics: {
            head: `${TOPICS}\n\n${OPEN}`,
            lines: topics.flatMap((t) => entry(t)),
          },
        }
        : {},
      ...goals.length
        ? {
          goals: {
            head: `${GOALS}\n\n${AIM}`,
            lines: goals.map((b) => ({ b, text: aim(b) })),
          },
        }
        : {},
      ...names.length
        ? {
          reads: {
            head: `${NAMED}\n\n${ASK}`,
            lines: names.map((b) => ({ b, text: `- ${head(b)}` })),
          },
        }
        : {},
    }
  }
}

/** The component a document's words are kept in: its doc's body, or, where a
 * doc has none, its content's. */
export let bodyIn = (b: Bundle): 'doc' | 'content' =>
  typeof (b[DOC] as Comp | undefined)?.body == 'string' || !b.content
    ? 'doc'
    : 'content'

/** A persona as it would be worn with `part`, a document's eid, given
 * `words`, or, with none, without it. */
export let changed = (worn: Worn, part: string, words?: string): Worn => {
  let put = (b: Bundle): Bundle => {
    if (b.entity.eid != part || words == null) return b
    let at = bodyIn(b)
    return { ...b, [at]: { ...(b[at] as Comp ?? {}), body: words } }
  }
  return {
    ...worn,
    persona: put(worn.persona),
    contains: worn.contains
      .filter((b) => words != null || b.entity.eid != part)
      .map(put),
  }
}
