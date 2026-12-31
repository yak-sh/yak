// The write-time half: the `@yaks/topic/graph` entry point.
//
// A topic's name is folded by `named()` in the `normalize` phase, the earliest
// there is, so every door that writes one (topic_new, graph_apply, a seed
// file, a page's form) stores it in one form, and "Breads" and "breads" meet
// on `topic.name`'s unique index as one topic.
//
// Prose names a topic the way a wiki does, `[[Laurel Ridge]]`, in any text
// the vocabulary declares `prose` (a task's, a comment's, a memory's, a mail's
// body). On the way in each one is swapped for a link to the topic of that
// name, `[Laurel Ridge](<eid>)`, the form a link written to an id is stored
// in, and a `references` edge records it. A name no topic has yet makes a small
// one, its title as written, so naming a thing in prose is enough to model it.

import {
  type Bundle,
  type Comp,
  comps,
  dead,
  type Eid,
  hook,
  isAlias,
  mint,
  type Plugin,
  proseOn,
  type Tx,
} from '@yaks/graph'
import { line } from '@yaks/query'
import { linking, relationIn } from '@yaks/edge'
import { linked, topicNames } from '@yaks/markdown/structural'
import type { Vocab } from '@yaks/vocab'
import { named, TOPIC } from './topic.ts'

/** The relation a `[[Name]]` in prose records, from the text's entity to the
 * topic it names. */
export let MENTIONED = 'references'

/** A bundle with its topic's name folded, or as it came. */
/// fold({ entity: { eid: 'q' }, topic: { name: ' Breads ' } }) -> { entity: { eid: 'q' }, topic: { name: 'breads' } }
/// fold({ entity: { eid: 'q' }, topic: null }) -> { entity: { eid: 'q' }, topic: null }
export let fold = (b: Bundle): Bundle => {
  let t = b[TOPIC] as Comp | null | undefined
  if (typeof t?.name != 'string' || named(t.name) == t.name) return b
  return { ...b, [TOPIC]: { ...t, name: named(t.name) } }
}

// One prose text a write holds that names a topic: where it sits, and the
// names it says.
type Said = { i: number; comp: string; prop: string; names: string[] }

// Every prose text in the batch that names a topic, read without the store:
// where a property is prose only beside certain components (`on`), the
// bundle may not say whether its entity carries one.
let written = (
  bundles: Bundle[],
  vocab: Vocab,
): (Said & { on: string[] })[] => {
  let out: (Said & { on: string[] })[] = []
  bundles.forEach((b, i) => {
    if (b.$prune || dead(b)) return
    for (let [comp, held] of comps(b)) {
      for (let [prop, text] of Object.entries(held ?? {})) {
        if (typeof text != 'string' || !text.includes('[[')) continue
        let on = proseOn(vocab, comp, prop)
        let names = on && topicNames(text)
        if (names?.length) out.push({ i, comp, prop, names, on: on! })
      }
    }
  })
  return out
}

// Those of them on an entity they are prose for, asking the store about an
// entity the bundle leaves in doubt.
let said = async (
  bundles: Bundle[],
  texts: (Said & { on: string[] })[],
  tx: Tx,
): Promise<Said[]> => {
  let carries = (i: number, on: string[]) =>
    !on.length || on.some((c) => bundles[i][c] != null)
  let asks = texts.filter(({ i, on }) =>
    !carries(i, on) && !isAlias(bundles[i].entity.eid)
  )
  let stored = new Set(
    asks.length
      ? (await tx.get(
        asks.map(({ i }) => bundles[i].entity.eid),
        [...new Set(asks.flatMap(({ on }) => on))],
      )).filter((b) => !dead(b) && comps(b).some(([, c]) => c != null))
        .map((b) => b.entity.eid)
      : [],
  )
  return texts.filter(({ i, on }) =>
    carries(i, on) || stored.has(bundles[i].entity.eid)
  )
}

/**
 * Each `[[Name]]` in the batch's prose, swapped for a link to the topic of
 * that name and recorded as a `references` edge from the entity whose text
 * says it. A topic the batch itself writes under that name is the one meant;
 * else the store's; else a new topic, titled as written, joins the batch.
 */
export let mentioned = (vocab: Vocab) =>
(
  bundles: Bundle[],
  tx: Tx,
): Bundle[] | Promise<Bundle[]> => {
  let found = written(bundles, vocab)
  return found.length ? resolved(bundles, found, vocab, tx) : bundles
}

let resolved = async (
  bundles: Bundle[],
  found: (Said & { on: string[] })[],
  vocab: Vocab,
  tx: Tx,
): Promise<Bundle[]> => {
  let texts = await said(bundles, found, tx)
  if (!texts.length) return bundles
  let at = new Map<string, Eid>()
  for (let b of bundles) {
    let name = (b[TOPIC] as Comp | null | undefined)?.name
    if (typeof name == 'string' && !dead(b)) at.set(named(name), b.entity.eid)
  }
  let made: Bundle[] = []
  for (let name of new Set(texts.flatMap((t) => t.names))) {
    let key = named(name)
    if (at.has(key)) continue
    let [found] = await tx.read(line`.${TOPIC}.name=${key}`, {}, [TOPIC])
    let eid = found?.entity.eid ?? mint()
    if (!found) {
      made.push({
        entity: { eid },
        [TOPIC]: { name: key },
        doc: { title: name },
      })
    }
    at.set(key, eid)
  }
  let to = (name: string) => at.get(named(name))
  let out = [...bundles]
  let links = new Map<Eid, Set<Eid>>()
  for (let { i, comp, prop, names } of texts) {
    let b = out[i]
    let held = b[comp] as Comp
    out[i] = {
      ...b,
      [comp]: { ...held, [prop]: linked(held[prop] as string, to) },
    }
    let from = b.entity.eid
    let mine = links.get(from) ?? new Set()
    for (let name of names) if (to(name) != from) mine.add(to(name)!)
    links.set(from, mine)
  }
  let rel = relationIn(vocab, MENTIONED)
  return [
    ...out,
    ...made,
    ...[...links].flatMap(([from, to]) => linking(from, rel, [...to])),
  ]
}

/** The topic plugin: a name folded on the way in, and, given the store's
 * vocabulary, each `[[Name]]` in prose linked to its topic, except in a batch
 * written as it is (`ApplyOpts.stamp` false). */
export let topics = (vocab?: Vocab): Plugin => {
  let link = vocab && vocab.comp(MENTIONED) && vocab.comp('edge')
    ? mentioned(vocab)
    : undefined
  let folding = (bundles: Bundle[]) =>
    bundles.some((b) => b[TOPIC] != null) ? bundles.map(fold) : bundles
  return {
    name: '@yaks/topic',
    hooks: {
      normalize: link
        ? (bundles, tx, _err, context) =>
          // Rows written as they are (copied from another graph) keep their
          // text, and make no topics.
          context?.stamp === false
            ? folding(bundles)
            : link(folding(bundles), tx)
        : hook([TOPIC], folding),
    },
  }
}

/** The graph plugins this package contributes. */
export let plugins = (host?: { vocab: Vocab }): Plugin[] => [
  topics(host?.vocab),
]
