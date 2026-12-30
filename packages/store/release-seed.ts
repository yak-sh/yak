// A seed furnishes its own app's store and no other (T-7587). A copy that
// uses another app's words (One word, one home) reads and writes that app's
// rows, and those rows are already there: a seed written into them would land
// sample data in a live app. So a seed's row that wears a word another app
// homes is that app's kind of row, and the seed leaves it whole, rather than
// write half of it here and half there. A builder or a step runs only over the
// store that holds it, so one whose query names such a word could never run
// here, and the seed leaves it out too. What it left, the release says.
import type { App } from '@yaks/platform/directory-types'
import type { Door } from '@yaks/durable-object/door'
import {
  type Applying,
  at,
  type SeedRefusal,
  type Sown,
  type Text,
} from './seed.ts'
import type { Objects } from '@yaks/blob'
import { addressed } from '@yaks/platform/versions'
import { seedy } from '@yaks/platform/file-rules'
import { Pending, said } from '@yaks/api/log'
import type { Left } from './reseed.ts'
import type { Bundle, Comp } from '@yaks/graph'
import { borrowed } from '@yaks/reach'
import type { RefusalText } from '@yaks/tools/errors'

/** What a store said it will do with a staged seed: the rows it writes and
 * the rows it leaves because a person changed them (@yaks/store/reseed
 * `sowing`). */
export type Heard = { planted?: string[]; left?: Left[] }

/** Split a batch by the app that keeps each component, as a host routes any
 * write among `homes` and the app being released. */
export type Routing = (
  homes: App[],
  bundles: Bundle[],
) => Promise<{ app: App; entities: Bundle[] }[]>

// A store's refusal, with the commands its body marks in the sentence and the
// bundle it says it is about.
let refusedBy = async (r: Response): Promise<string | SeedRefusal> => {
  let body = await r.clone().json().catch(() => null) as
    | {
      message?: unknown
      commands?: RefusalText['commands']
      index?: unknown
    }
    | null
  let index = typeof body?.index == 'number' ? body.index : undefined
  let commands = Array.isArray(body?.commands) ? body.commands : undefined
  return typeof body?.message == 'string' && (commands || index != null)
    ? { text: body.message, commands: commands ?? [], index }
    : await said(r)
}

/** Write a seed's batch to a store, or rehearse it. */
export let applying = (
  store: Door,
  head: Record<string, string>,
  path = '/apply',
  heard?: (said: Heard) => void,
): Applying =>
(batch, check) =>
  store.consume(
    `${path}${check ? (path.includes('?') ? '&check=1' : '?check=1') : ''}`,
    async (r) => {
      if (r.status == 202) throw new Pending(await said(r))
      if (!r.ok) return await refusedBy(r)
      let text = await r.text()
      if (heard && !check) heard(JSON.parse(text))
      return null
    },
    { method: 'POST', body: JSON.stringify(batch) },
    head,
  )

/** The seed files of a release, as text, read by the names its manifest gives
 * their bytes. */
export let seedFiles = (
  raw: Objects,
  files: Record<string, string>,
): Promise<Text[]> =>
  Promise.all(
    Object.keys(files).filter(seedy).map(async (path) => ({
      path,
      text: new TextDecoder().decode(
        (await raw.read(addressed(files[path]))) ?? undefined,
      ),
    })),
  )

/** Where a store takes the seed of the release whose words are `file`. */
export let seedPath = (file: string, from?: string): string =>
  '/seed?' + new URLSearchParams({ vocab: file, ...from ? { from } : {} })

/** Rows a seed left to an app whose words they wear: the app, the rows'
 * eids, and the words. With `reads`, they are left out because a builder or a
 * step among them reads those words, which its own store does not hold. */
export type Lent = {
  home: string
  eids: string[]
  words: string[]
  reads?: boolean
}

// The queries a store runs by itself, over its own rows alone.
let RUNS = [['builder', 'query'], ['step', 'match']]

let runs = (b: Bundle, uses: Record<string, string>): string[] =>
  RUNS.flatMap(([comp, prop]) => {
    let query = (b[comp] as Comp | null | undefined)?.[prop]
    return typeof query == 'string' ? borrowed(query, uses) : []
  })

let names = (value: unknown, eids: Set<unknown>): boolean =>
  typeof value == 'string'
    ? eids.has(value)
    : !!value && typeof value == 'object' &&
      Object.values(value).some((v) => names(v, eids))

// The rows that cannot run here, each with the borrowed words it reads, and
// the rows that name one of them, such as a workflow's edge to its step.
let unrunnable = (
  rows: Bundle[],
  uses: Record<string, string>,
): Map<Bundle, string[]> => {
  let out = new Map<Bundle, string[]>()
  for (let row of rows) {
    let words = runs(row, uses)
    if (words.length) out.set(row, words)
  }
  for (let [left, words] of out) {
    let eids = new Set<unknown>([left.entity?.eid])
    for (let row of rows) {
      let { entity: _, ...said } = row
      if (!out.has(row) && names(said, eids)) out.set(row, words)
    }
  }
  return out
}

/** The seed's batch routed as any write is, to learn which rows wear another
 * app's words, and only the rest written to the draft, without the builders and
 * steps that read a word in `uses`. `lent` hears, once the seed is written,
 * the rows left and the app whose words they wear or read. */
export let seeding = (
  route: Routing,
  app: App,
  homes: App[],
  uses: Record<string, string>,
  draft: Door,
  head: Record<string, string>,
  file: string,
  heard?: (said: Heard) => void,
  lent?: (left: Lent) => void,
): Applying => {
  let eid = (b: Bundle) => b.entity?.eid
  return async (bundles, check) => {
    let parts = await route(homes, bundles)
    let theirs = parts.filter((part) => part.app.eid != app.eid)
    let away = new Set(theirs.flatMap(({ entities }) => entities.map(eid)))
    let here = parts.find((part) => part.app.eid == app.eid)?.entities
      .filter((b) => !away.has(eid(b))) ?? []
    let idle = unrunnable(here, uses)
    let mine = here.filter((b) => !idle.has(b))
    let no = mine.length
      ? await applying(draft, head, seedPath(file, app.eid), heard)(
        mine,
        check,
      )
      : null
    if (no == null && !check) {
      for (let { app: home, entities } of theirs) {
        lent?.({
          home: home.slug,
          eids: entities.map((b) => eid(b)!),
          words: [...new Set(entities.flatMap(worn))].sort(),
        })
      }
      let words = [...new Set([...idle.values()].flat())].sort()
      for (let home of new Set(words.map((word) => uses[word]))) {
        let read = words.filter((word) => uses[word] == home)
        lent?.({
          home,
          eids: [...idle].filter(([, held]) =>
            held.some((word) => read.includes(word))
          ).map(([b]) => eid(b)!),
          words: read,
          reads: true,
        })
      }
    }
    // The store counts the rows it was sent; the caller, those it asked for.
    if (no && typeof no != 'string' && no.index != null) {
      let one = mine[no.index]
      let index = bundles.findIndex((b) => b == one || eid(b) == eid(one))
      return { ...no, index: index < 0 ? undefined : index }
    }
    return no
  }
}

let worn = (b: Bundle) =>
  Object.keys(b).filter((k) => k != 'entity' && !k.startsWith('$'))

let entities = (n: number) => `${n} ${n == 1 ? 'entity' : 'entities'}`

/** A first seeding, as the release answer says it: the rows written here,
 * those `lent` left aside.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let sowed = ['$a', '$b'].map((eid, index) => ({ file: 'seed.json', index, bundle: { entity: { eid } } }))
 * equal(sownSaid(sowed), '\nseeded 2 entities from seed.json')
 * let notes = { home: 'notes', eids: ['a'], words: ['note'] }
 * let tags = { home: 'tags', eids: ['a'], words: ['tag'] }
 * equal(sownSaid(sowed, [notes, tags]), '\nseeded 1 entity from seed.json')
 * equal(sownSaid(sowed, [{ ...notes, eids: ['a', 'b'] }]), '')
 * equal(sownSaid([]), '')
 * ```
 */
export let sownSaid = (sowed: Sown[], lent: Lent[] = []): string => {
  let n = sowed.length - new Set(lent.flatMap((l) => l.eids)).size
  return n > 0
    ? `\nseeded ${entities(n)} from ${
      [...new Set(sowed.map((s) => s.file))].join(', ')
    }`
    : ''
}

/** The rows a seed left to the apps whose words they wear, as the release
 * answer says them.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(
 *   lentSaid([{ home: 'township', eids: ['a', 'b', 'c', 'd'], words: ['board', 'site'] }]),
 *   "\nseed left 4 entities to township, whose board, site they wear: " +
 *     "a seed writes only this app's own store",
 * )
 * equal(
 *   lentSaid([{ home: 'library', eids: ['a'], words: ['book'], reads: true }]),
 *   '\nseed left out 1 entity that reads book, which library keeps: a builder ' +
 *     "or a step runs only over its own app's store, so give it to library",
 * )
 * equal(lentSaid([]), '')
 * ```
 */
export let lentSaid = (lent: Lent[]): string =>
  lent.map(({ home, eids, words, reads }) =>
    reads
      ? `\nseed left out ${entities(eids.length)} that ${
        eids.length == 1 ? 'reads' : 'read'
      } ${words.join(', ')}, which ${home} keeps: a builder or a step runs ` +
        `only over its own app's store, so give it to ${home}`
      : `\nseed left ${entities(eids.length)} to ${home}, whose ${
        words.join(', ')
      } ` +
        "they wear: a seed writes only this app's own store"
  ).join('')

/** A later release's seed, as the release answer says it: the rows it
 * brought up to date and those it left because a person changed them, each
 * by the place in the seed it was written.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let sowed = ['b1', 'b2'].map((eid, index) => ({ file: 'seed.json', index, bundle: { entity: { eid } } }))
 * equal(
 *   resownSaid(sowed, { planted: ['b1'], left: [{ eid: 'b2', properties: ['doc.body'] }] }),
 *   '\nseed brought seed.json[0] up to date' +
 *     '\nseed left seed.json[1] (b2) as a person changed it: doc.body; ' +
 *     'write the seed\'s values in the store if they should stand',
 * )
 * ```
 */
export let resownSaid = (sowed: Sown[], heard: Required<Heard>): string => {
  let place = new Map(sowed.map((s) => [s.bundle.entity?.eid, at(s)]))
  let where = (eid: string) => place.get(eid) ?? eid
  return (heard.planted.length
    ? `\nseed brought ${heard.planted.map(where).join(', ')} up to date`
    : '') +
    heard.left.map(({ eid, properties }) =>
      `\nseed left ${where(eid)} (${eid}) as a person changed it: ` +
      `${properties.join(', ')}; write the seed's values in the store if ` +
      'they should stand'
    ).join('')
}
