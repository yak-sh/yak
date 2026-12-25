// Reads made ahead of the handler that asks them. A handler run over a store's
// door (./work.ts) waits a round trip for each read, and most of its reads wait
// on the one before. So the store makes those it can foresee beside its own
// rows, records each answer, and hands them all over in one trip. The handler's
// code is unchanged: a read recorded is answered from the record, once, and any
// other asks the store. Asked a second time it asks the store too, so a check
// that something moved since still sees what stands.
import type { Graph, ReadOpts } from '@yaks/graph'

/** The reads recorded, by what was asked: each one's answers, in order, and
 * how many asks more the last of them answers. */
export type Ahead = [asked: string, answers: unknown[], more?: number][]

/** What a handler asked, and how many times. */
export type Asked = [asked: string, times: number][]

type Reads = Pick<Graph, 'read' | 'rows' | 'get' | 'outside'>
type Writes = { apply: (...args: never[]) => unknown }
let VERBS = ['read', 'rows', 'get'] as const
let OUTSIDE = ['read', 'get'] as const
type Verb = typeof VERBS[number] | `tx.${typeof OUTSIDE[number]}`

// An abort and an activity parent are the asker's own, and change no answer.
let plain = (opts?: ReadOpts) => {
  let { signal: _, parent: __, ...said } = opts ?? {}
  return Object.values(said).some((v) => v !== undefined) ? said : null
}
let keyOf = (verb: Verb, args: unknown[]): string =>
  JSON.stringify(
    verb == 'get' || verb == 'tx.get'
      ? [verb, args[0], args[1] ?? null, plain(args[2] as ReadOpts)]
      : verb == 'tx.read'
      ? [verb, args[0], plain(args[1] as ReadOpts), args[2] ?? null]
      : [verb, args[0], plain(args[1] as ReadOpts)],
  )

type Ask = (...args: unknown[]) => unknown
let over = <G extends Reads>(
  g: G,
  wrap: (verb: Verb, ask: Ask) => Ask,
): G => ({
  ...g,
  ...Object.fromEntries(
    VERBS.map((verb) => [verb, wrap(verb, g[verb] as unknown as Ask)]),
  ),
  // What a handler's own `tx` reads, which answers whole rows.
  outside: {
    ...g.outside,
    ...Object.fromEntries(
      OUTSIDE.map((verb) => [
        verb,
        wrap(`tx.${verb}`, g.outside[verb] as unknown as Ask),
      ]),
    ),
  },
})

/** `g`, recording what is read through it: `ahead` answers the record so far.
 * A read that fails is not recorded, so whoever asks it hears why. */
export let recording = <G extends Reads>(
  g: G,
): { graph: G; ahead: () => Ahead } => {
  let kept = new Map<string, unknown[]>()
  let graph = over(g, (verb, ask) => async (...args) => {
    let asked = keyOf(verb, args)
    let answer = await ask(...args)
    let answers = kept.get(asked)
    if (!answers) kept.set(asked, answers = [])
    // Its reader may change the rows it was given.
    answers.push(structuredClone(answer))
    return answer
  })
  return { graph, ahead: () => [...kept] }
}

/** `ahead`, with what `g` answers now to each question of `asked` it lacks: a
 * handler mostly asks what its last run did, so its host keeps those questions
 * and never their answers. One that fails is left for the handler to ask. */
export let answering = async (
  g: Reads,
  asked: Asked,
  ahead: Ahead = [],
): Promise<Ahead> => {
  let have = new Map(ahead.map((a) => [a[0], a]))
  await Promise.all(asked.map(async ([question, times]) => {
    let [, answers, more = 0] = have.get(question) ?? [question, []]
    if (!answers.length) {
      let [verb, ...args] = JSON.parse(question) as [Verb, ...unknown[]]
      try {
        let ask = (verb == 'tx.read'
          ? g.outside.read
          : verb == 'tx.get'
          ? g.outside.get
          : g[verb]) as unknown as Ask
        answers = [
          await ask(...args.map((arg) =>
            arg ?? undefined
          )),
        ]
      } catch {
        return
      }
    }
    have.set(question, [
      question,
      answers,
      Math.max(more, times - answers.length),
    ])
  }))
  return [...have.values()]
}

/** `g`, each read of a record it was handed answered from it as often as it was
 * recorded. `take` hands it another in place of what is left of the last.
 * `drop` leaves what is left unused, before a read that must see what stands
 * now; so does an `apply`, since a write may change any of it. `asked` is what
 * was asked from the last `take` to the first drop after it ({@link answering}). */
export let readAhead = <G extends Reads & Writes>(
  g: G,
  ahead: Ahead = [],
): {
  graph: G
  take: (ahead: Ahead) => void
  drop: () => void
  asked: () => Asked
} => {
  let left = new Map<string, { answers: unknown[]; more: number }>()
  let asked = new Map<string, number>()
  let noting = true
  let take = (ahead: Ahead) => {
    left = new Map(
      ahead.map(([question, answers, more = 0]) => [
        question,
        { answers: [...answers], more },
      ]),
    )
    asked = new Map()
    noting = true
  }
  let drop = () => {
    left.clear()
    noting = false
  }
  take(ahead)
  let apply = g.apply as unknown as Ask
  let graph = {
    ...over(g, (verb, ask) => (...args) => {
      if (!noting) return ask(...args)
      let question = keyOf(verb, args)
      asked.set(question, (asked.get(question) ?? 0) + 1)
      let kept = left.get(question)
      if (!kept?.answers.length) return ask(...args)
      if (kept.answers.length > 1 || !kept.more) return kept.answers.shift()
      kept.more--
      // Each reader may change the rows it is given.
      return structuredClone(kept.answers[0])
    }),
    apply: (...args: unknown[]) => {
      drop()
      return apply(...args)
    },
  }
  return { graph, take, drop, asked: () => [...asked] }
}
