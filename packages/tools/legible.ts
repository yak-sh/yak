// A tool's answer as a model reads it: each entity as YAML frontmatter, the id
// it is called by and its components a line each, then its prose as written.
// Programs read the same answer as data (./result.ts `structured`), so this
// text leaves out what only they use.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { PROVENANCE } from '@yaks/graph/provenance'
import { short } from '@yaks/id'
import { called } from '@yaks/id/graph'
import type { Vocab } from '@yaks/vocab'
import { line, prose } from './result.ts'

/** What a reader is given beside the answer. */
export type Reading = {
  /** the id an entity outside the answer is called by, where one is known */
  ids?: (eid: Eid) => string | undefined
  /** whether the call named this bookkeeping, which is left out otherwise */
  wants?: (name: string) => boolean
}

// The graph's own bookkeeping on every row: who wrote each span of a property,
// who wrote the row last, and the set of components it wears.
let QUIET = new Set(['authorship', '$actor'])

let UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
let SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/

// A string YAML reads back as the same string without quotes, inside a flow
// mapping too.
let PLAIN = /^[A-Za-z_/$][\w ./@$+-]*$/
let WHEN = /^\d{4}-\d\d-\d\d(T[\d:.]+Z)?$/
let WORD = /^(true|false|null|yes|no|on|off|y|n)$/i

let object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v == 'object' && !Array.isArray(v)

let isBundle = (v: unknown): v is Bundle =>
  object(v) && object(v.entity) && typeof v.entity.eid == 'string'

/** A value as YAML writes it, quoted only where YAML would read it as
 * something else. */
/// scalar('open') -> 'open'
/// scalar('a: b') -> '"a: b"'
/// scalar('true') -> '"true"'
/// scalar(3) -> '3'
export let scalar = (v: unknown): string =>
  typeof v == 'string' && (WHEN.test(v) ||
      PLAIN.test(v) && !WORD.test(v) && !v.endsWith(' '))
    ? v
    : JSON.stringify(v) ?? 'null'

/** A value as one line of YAML, its objects and lists in flow form. */
/// flow({ status: 'open', by: ['a', 1] }) -> '{status: open, by: [a, 1]}'
export let flow = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(flow).join(', ')}]`
    : object(v)
    ? `{${
      Object.entries(v).filter(([, x]) => x !== undefined)
        .map(([k, x]) => `${scalar(k)}: ${flow(x)}`).join(', ')
    }}`
    : scalar(v)

/**
 * The rows of each query of a batch, where that is what a call answered
 * (`graph_query` with `;`): an answer that is one value holding a list per
 * query. Nothing for any other answer.
 */
export let batchIn = (b: Bundle): unknown[] | undefined => {
  let value = (b.output as Comp | undefined)?.value
  return !b.content && Array.isArray(value) && value.length > 1 &&
      value.some(Array.isArray) &&
      value.every((one) => !Array.isArray(one) || one.every(isBundle))
    ? value
    : undefined
}

/** Whether a bundle is rows, whose text here no program can parse: a value or
 * words are said as they are. */
export let isData = (b: Bundle): boolean => line(b) == null || !!batchIn(b)

/** Every entity an answer's references name, whose ids a reader looks up. */
export let refsIn = (vocab: Vocab, answer: Bundle[]): Eid[] => [
  ...new Set(
    answer.flatMap((b) =>
      (batchIn(b)?.flat() as Bundle[] | undefined)?.filter(isBundle) ?? [b]
    ).flatMap((b) =>
      Object.entries(b).flatMap(([comp, held]) =>
        comp == 'entity' || !object(held) ? [] : Object.entries(held)
          .filter(([prop, v]) =>
            typeof v == 'string' &&
            (comp == '$actor' || vocab.prop(comp, prop)?.category == 'ref')
          )
          .map(([, v]) => v as Eid)
      )
    ),
  ),
]

/**
 * An answer as Markdown: an entity opens with `---`, its `id` and a line per
 * component, and closes with `---` where prose follows. References read as
 * ids, which any tool takes back. A property is prose where it breaks lines
 * or runs long; it stands under its name unless it is the only one. Words and
 * search hits are lines, as `worded` says them.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * let vocab = loadVocab({
 *   $defs: {
 *     filed: {
 *       component: true,
 *       properties: { project: { type: 'string', ref: 'entity' } },
 *     },
 *   },
 * })
 * let project = '0e513227-de00-4000-8000-000000000001'
 * let task = {
 *   entity: { eid: '7e75052a-a208-43a6-adc1-62083a212147', num: 12, prefix: 'T' },
 *   filed: { project },
 *   doc: { title: 'Fix it', body: 'One\ntwo' },
 * }
 * let read = legible(vocab, { ids: (eid) => eid == project ? 'P-1' : undefined })
 * assertEquals(
 *   read([task]),
 *   '---\nid: T-12\nfiled: {project: P-1}\ndoc: {title: Fix it}\n---\nOne\ntwo',
 * )
 * ```
 */
export let legible = (
  vocab: Vocab,
  { ids, wants = () => false }: Reading = {},
): (answer: Bundle[]) => string => {
  let named = (eid: Eid) =>
    ids?.(eid) ?? (UUID.test(eid) || SHA.test(eid) ? short(eid) : eid)

  let comp = (name: string, held: Record<string, unknown>) => {
    let long: [string, string][] = []
    let kept: Record<string, unknown> = {}
    for (let [prop, v] of Object.entries(held)) {
      if (name[0] != '$' && prose(v)) long.push([`${name}.${prop}`, v])
      else {
        let ref = typeof v == 'string' &&
          (name == '$actor' || vocab.prop(name, prop)?.category == 'ref')
        kept[prop] = ref ? named(v as Eid) : v
      }
    }
    return { kept, long }
  }

  let row = (b: Bundle): string => {
    let { eid, num, prefix, archetype } = b.entity as Comp
    let head = [
      `id: ${scalar(num && prefix ? `${prefix}-${num}` : named(String(eid)))}`,
    ]
    if (archetype && wants('archetype')) {
      head.push(`archetype: ${scalar(archetype)}`)
    }
    let blocks: [string, string][] = []
    // A row of nothing but bookkeeping was asked for it.
    let bare = Object.keys(b).every((k) =>
      k == 'entity' || k[0] == '$' || PROVENANCE.includes(k)
    )
    for (let [name, held] of Object.entries(b)) {
      if (name == 'entity' || held === undefined) continue
      if (
        QUIET.has(name) && !wants(name) && !(bare && name == 'authorship')
      ) continue
      if (!object(held)) {
        head.push(`${name}: ${flow(held)}`)
        continue
      }
      let { kept, long } = comp(name, held)
      blocks.push(...long)
      if (Object.keys(kept).length || !long.length) {
        head.push(`${name}: ${flow(kept)}`)
      }
    }
    let body = blocks.length == 1 && blocks[0][0] == 'doc.body'
      ? blocks[0][1]
      : blocks.map(([name, text]) => `# ${name}\n${text}`).join('\n')
    return `---\n${head.join('\n')}${blocks.length ? `\n---\n${body}` : ''}`
  }

  let read = (answer: Bundle[]): string =>
    answer.map((b) => {
      let batch = batchIn(b)
      if (batch) {
        return batch.map((one, i) =>
          `# Query ${i + 1}\n${
            Array.isArray(one) ? read(one) : JSON.stringify(one)
          }`
        ).join('\n')
      }
      let value = (b.output as Comp | undefined)?.value
      return value !== undefined && !b.content && line(b) != null
        ? JSON.stringify(value)
        : line(b) ?? row(b)
    }).join('\n') || 'No rows.'
  return read
}

/** {@link legible} for a door over a graph: the ids its references read as are
 * looked up there, and bookkeeping is said where the call's arguments name it. */
export let reading =
  (g: Pick<Graph, 'vocab' | 'read'>) =>
  async (answer: Bundle[], args?: unknown): Promise<string> => {
    let ids = g.vocab.prop('entity', 'prefix')
      ? await called(g, refsIn(g.vocab, answer), g.vocab)
      : undefined
    let asked = JSON.stringify(args) ?? ''
    return legible(g.vocab, {
      ids: (eid) => ids?.get(eid),
      wants: (name) => asked.includes(name),
    })(answer)
  }
