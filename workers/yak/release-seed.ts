// A seed follows the same component homes as an ordinary write. Each part
// waits with its candidate declaration until the directory records the release.
import { draftStore } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import type { Door } from '@yaks/durable-object/door'
import type { Env } from './env.ts'
import type { Reach } from './reach.ts'
import { type Applying, at, type Sown } from './seed.ts'
import { Pending, said } from '@yaks/api/log'
import type { Left } from '@yaks/platform/reseed'

/** What a store said it will do with a staged seed: the rows it writes and
 * the rows it leaves because a person changed them (@yaks/platform/reseed
 * `sowing`). */
export type Heard = { planted?: string[]; left?: Left[] }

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
      if (!r.ok) return await said(r)
      let text = await r.text()
      if (heard && !check) heard(JSON.parse(text))
      return null
    },
    { method: 'POST', body: JSON.stringify(batch) },
    head,
  )

export let seedPath = (file: string, from?: string) =>
  '/seed?' + new URLSearchParams({ vocab: file, ...from ? { from } : {} })

export let seeding = (
  env: Env,
  named: Reach,
  draft: Door,
  homes: { app: App; release: string }[],
  head: Record<string, string>,
  file: string,
  heard?: (said: Heard) => void,
): Applying => {
  let doors = new Map(homes.map(({ app, release }) => [
    app.eid,
    draftStore(env.STORE, named.space, app, release, env),
  ]))
  doors.set(named.app.eid, draft)
  let reach = [
    ...homes.map(({ app, release }) => ({
      ...named,
      app: { ...app, declaration: release },
    })),
    named,
  ]
  return async (bundles, check) => {
    let { routed } = await import('./reach.ts')
    let { parts } = await routed(env, reach, named, bundles)
    let answers = await Promise.all(parts.map(({ r, entities }) =>
      applying(
        doors.get(r.app.eid)!,
        head,
        seedPath(file, named.app.eid),
        heard,
      )(entities, check)
    ))
    return answers.find((no) => no != null) ?? null
  }
}

/** A first seeding, as the release answer says it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let bundle = { entity: { eid: '$a' } }
 * equal(sownSaid([{ file: 'seed.json', index: 0, bundle }]), '\nseeded 1 entity from seed.json')
 * equal(sownSaid([]), '')
 * ```
 */
export let sownSaid = (sowed: Sown[]) =>
  sowed.length
    ? `\nseeded ${sowed.length} ${
      sowed.length == 1 ? 'entity' : 'entities'
    } from ${[...new Set(sowed.map((s) => s.file))].join(', ')}`
    : ''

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
export let resownSaid = (sowed: Sown[], heard: Required<Heard>) => {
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
