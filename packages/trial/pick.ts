/**
 * A round as one person taps through it: the pairs they have not picked in,
 * the closest first by what their own picks already say (./rating.ts `next`),
 * their pick in one, and where each side stands after it (./match.ts
 * `places`). A pick is one `preference` row a person and pair, written as
 * theirs, so picking again changes it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { matched } from '@yaks/trial/match'
 * import { tapped } from '@yaks/trial/pick'
 *
 * let sides = ['x', 'y'].map((eid) => ({ entity: { eid }, doc: { title: eid } }))
 * let all = [...matched({ key: 'r1', title: 'Covers', sides: ['x', 'y'] }), ...sides]
 * let round = tapped(all, 'ada')
 * equal([round.left, round.picked, round.card?.n], [1, 0, 1])
 * ```
 *
 * @module
 */
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { render } from '@yaks/text'
import { refuse } from '@yaks/tools/arguments'
import { measured, places } from './match.ts'
import { next } from './rating.ts'
import { find, gather } from './round.ts'
import { side, sides, vocab } from './sides.ts'
import { type Card, type Deck, deck, type Side } from './skill.ts'

/** A round a person may pick in, with how many of its pairs are left for
 * them, of how many. */
export type Round = { round: Eid; title: string; left: number; of: number }

/** One side as a page draws it: what the round shows of it (an attempt's
 * parts, an image, a document), or only its eid, a draft kept elsewhere. */
export type Tapped = Bundle

/** A round as a person taps through it: the pair to pick in next, numbered
 * as `trial_pairs` numbers it, how many pairs are left worth picking in and
 * how many they picked in, and where each side stands so far, with what was
 * measured of it. */
export type Tapping = {
  round: Eid
  title: string
  parts: string[]
  card?: {
    n: number
    question?: string
    first: Tapped & { label: string }
    second: Tapped & { label: string }
  }
  left: number
  picked: number
  places: { eid: Eid; label: string; shown: Tapped; measured: string }[]
}

/** What a person said of a pair: `first`, `second` or `neither`, why where
 * they said, and the session they said it in. */
export type Said = { chose: string; why?: string; via?: Eid }

/** The cards to show next, by deck index: what the rating of the person's own
 * picks says is closest, one after another, each question rated apart. */
export let upcoming = (cards: Card[], few: number = cards.length): number[] => {
  let games = cards.map((c) => ({
    a: c.first.eid,
    b: c.second.eid,
    chose: c.preference ? c.chose ?? null : undefined,
    group: c.question ?? '',
  }))
  let picked: number[] = []
  while (picked.length < few) {
    let i = next(games, (j) => picked.includes(j))
    if (i == undefined) break
    picked.push(i)
  }
  return picked
}

/** The round `word` names (its key, id or eid) as `person` judges it. */
export let deckOf = async (
  g: Graph,
  word: string,
  person: Eid,
): Promise<Deck> => deck(await gather(g, await find(g, word)), person)

/** Write `person`'s pick in the pair numbered `n` of the round `word`. */
export let pick = async (
  g: Graph,
  person: Eid,
  word: string,
  n: number,
  { chose, why, via }: Said,
): Promise<void> => {
  let d = await deckOf(g, word, person)
  let c = d.cards[n - 1]
  if (!c) throw refuse('arguments', `${d.title} has no pair ${n}.`)
  let sides: Record<string, Eid | null> = {
    first: c.first.eid,
    second: c.second.eid,
    neither: null,
  }
  if (!Object.hasOwn(sides, chose)) {
    throw refuse('arguments', 'Pick first, second or neither.')
  }
  let eid = c.preference ??
    derivedEid(
      `preference|${person}|${c.first.eid}|${c.second.eid}${
        c.question ? `|${c.question}` : ''
      }`,
    )
  await g.apply([{
    entity: { eid },
    preference: {
      first: c.first.eid,
      second: c.second.eid,
      chose: sides[chose],
      ...c.pair ? { pair: c.pair } : {},
      ...why ? { why } : {},
    },
    $actor: { by: person, ...via ? { via } : {} },
  }])
}

/** The rounds `person` may pick in: every one with a pair whose sides can
 * both be shown. */
export let rounds = async (g: Graph, person: Eid): Promise<Round[]> => {
  let found = await g.read('.round .fields=entity.eid,doc.title')
  let open = await Promise.all(found.map(async (r) => {
    let d = await deckOf(g, r.entity.eid, person)
    return {
      round: r.entity.eid,
      title: d.title,
      left: upcoming(d.cards).length,
      of: d.cards.length,
    }
  }))
  return open.filter((r) => r.of)
}

/** The round `word` names as `person` taps through it. */
export let tapping = async (
  g: Graph,
  person: Eid,
  word: string,
): Promise<Tapping> => tapped(await gather(g, await find(g, word)), person)

/** A round's rows as `person` taps through them. */
export let tapped = (all: Bundle[], person: Eid): Tapping => {
  let d = deck(all, person)
  let open = upcoming(d.cards)
  let c = open.length ? d.cards[open[0]] : undefined
  let placed = places(all)
  let shownOf = new Map(
    d.cards.flatMap((c) => [c.first, c.second]).map((s) => [s.eid, s.shown]),
  )
  // Each side is called by a letter in the order the round first shows it,
  // or by its title where it has one, never by what made it.
  let order = [...shownOf.keys()]
  let label = (eid: string) =>
    String((shownOf.get(eid)?.doc as { title?: unknown })?.title ?? '') ||
    `Side ${
      order.indexOf(eid) < 26
        ? String.fromCharCode(65 + order.indexOf(eid))
        : order.indexOf(eid) + 1
    }`
  let labelled = (s: Tapped) => ({ ...s, label: label(s.entity.eid) })
  return {
    round: d.round,
    title: d.title,
    parts: d.parts,
    ...c
      ? {
        card: {
          n: open[0] + 1,
          ...c.question ? { question: c.question } : {},
          first: labelled(c.first.shown),
          second: labelled(c.second.shown),
        },
      }
      : {},
    left: open.length,
    picked: d.cards.filter((c) => c.preference).length,
    places: placed.map((p) => ({
      eid: p.eid,
      label: label(p.eid),
      shown: shownOf.get(p.eid) ?? { entity: { eid: p.eid } },
      measured: measured(p, placed.length),
    })),
  }
}

// A card as the person reads it: its question, then the two sides, an
// output each part on its line and anything else as its view draws it.
let worded = (c: Card, parts: string[], n: number, of: number): string => {
  let pitch = (label: string, p: Side) => {
    let output = (p.shown.writing as { output?: Record<string, string> })
      ?.output
    return `${label}:\n${
      output
        ? parts.filter((k) => output[k]).map((k) => `${k}: ${output[k]}`)
          .join('\n')
        : render(sides, p.shown, 'Side', vocab(), side(parts), 'plain')
    }`
  }
  return `Pair ${n} of ${of}${c.title ? ` (${c.title})` : ''}${
    c.question ? `\nAsks: ${c.question}` : ''
  }\n${pitch('First', c.first)}\n\n${pitch('Second', c.second)}`
}

/** The next `few` pairs of a deck as text, each numbered for {@link pick},
 * or why none is left. */
export let pairsSaid = (d: Deck, few: number): string => {
  let open = upcoming(d.cards, few)
  if (open.length) {
    return open.map((i) => worded(d.cards[i], d.parts, i + 1, d.cards.length))
      .join('\n\n-----\n\n')
  }
  return !d.cards.length
    ? `${d.title} has no pair with both outputs written yet.`
    : d.cards.every((c) => c.preference)
    ? `They have picked in every pair of ${d.title}.`
    : `Nothing is left to pick in ${d.title}: their picks settle the pairs they have not picked in.`
}
