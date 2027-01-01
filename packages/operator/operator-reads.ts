// The Reads a turn opens without asking (T-2197). The Operator's persona
// names what only some turns need by id and a title saying when to open it
// (plugins/yaks-app/persona/base.md `reads`, @yaks/persona `voice`); a turn
// opens one with read_open (@yaks/harness `readOpen`). When the person's words
// are a strong match in meaning for a Read's title, its text is put beside
// them instead, as the earlier words recall puts there (./operator-listening.ts `before`),
// so that turn needs no call to open it. A message signing someone up always
// carries the Read on signing up.
import { sharing } from '@yaks/fp'
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { cosine, type Embedder } from '@yaks/embedding'
import type { Reads } from '@yaks/persona'
import { readsOf, readText } from '@yaks/harness/worn'
import { invocationKey } from '@yaks/workerd/defects'
import { reached } from '@yaks/workerd/hops'

/** The notes carrying what a person's first words open. */
export let SIGNUP_READ: string = 'operator:signup'
export let YAK_SH_READ: string = 'operator:yak-sh'

/** How many Reads one turn's words open at most. */
let MOST = 2

/** The Read a message signing someone up always carries
 * (plugins/yaks-app/persona/starting.md). */
export let SIGNING_UP: string = derivedEid('operator-persona|starting')

// A title's vector, kept while the isolate lives: the titles are few and
// change with a deploy, and the model with a new vector space.
let kept = new Map<string, Float32Array>()
let vector = (embed: Embedder, text: string) =>
  sharing(
    kept,
    embed.model + '\n' + text,
    () => Promise.resolve(embed.embed(text)),
    {
      scope: invocationKey,
    },
  )

let titleOf = (b: Bundle) =>
  String((b.doc as { title?: unknown } | undefined)?.title ?? '')

// A topic is in the glossary every turn and opened by its id. Only a document
// says in its title when it is needed, so only documents are matched.
let documents = (names: Bundle[]) => names.filter((b) => !b.topic)

let vectors = (names: Bundle[], embed: Embedder) =>
  Promise.all(names.map((read) => vector(embed, titleOf(read))))

/** Prepare the titles the signed-in conversation can open. The query's own
 * embedding still uses the person's message only when they send it. */
export let warmReads = async (
  names: Bundle[],
  embed: Embedder | null,
): Promise<void> => {
  if (embed) await vectors(documents(names), embed)
}

/** The Reads `words` open: those whose title they match in meaning at the
 * recall floor or nearer (`floor`), nearest first. */
export let opened = async (
  names: Bundle[],
  words: string,
  embed: Embedder | null,
  floor: number,
): Promise<Bundle[]> => {
  names = documents(names)
  if (!embed || !words.trim() || !names.length) return []
  let [said, titles] = await Promise.all([
    embed.embed(words),
    vectors(names, embed).then((titles) =>
      reached('admit_read_titles', titles)
    ),
  ])
  let near = names.map((b, i) => ({ b, near: cosine(said, titles[i]) }))
  return near.filter((n) => n.near >= floor)
    .sort((a, b) => b.near - a.near).map((n) => n.b).slice(0, MOST)
}

let OPENED = 'Opened from your Reads for these words; follow it:\n\n'
let BETWEEN = '\n\n---\n\n'

/** The signup Read is already known by identity and needs no embedding. */
export let signupRead = async (
  g: Graph,
  bases: Reads,
  context: string,
): Promise<string> => {
  let [read] = await bases.get([SIGNING_UP])
  return [context, read && OPENED + readText(g, read)].filter(Boolean)
    .join('\n\n')
}

/** The note beside a turn's words that carries the Reads they open, or
 * none. */
export let readsNote = async (
  g: Graph,
  bases: Reads,
  session: string,
  words: string,
  embed: Embedder | null,
  floor: number,
): Promise<string | undefined> => {
  let names = await readsOf(g, session, { bases })
  let open = await opened(names, words, embed, floor)
  if (!open.length) return
  return OPENED + open.map((b) => readText(g, b)).join(BETWEEN)
}

/** Give each opened Read a stable instruction of its own, even for notes
 * already written. Changing the selection or its order can then reuse any
 * unchanged document the provider already holds. */
export let readNoteParts = (note: string): readonly string[] =>
  note.startsWith(OPENED)
    ? note.slice(OPENED.length)
      .split(/\n\n---\n\n(?=# (?:#[0-9a-f]{10}|[A-Za-z]-\d+)(?: |\n))/)
      .map((read) => OPENED + read)
    : [note]
