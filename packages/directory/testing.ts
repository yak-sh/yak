import { ADA, ADA_OWNS } from '../identity/testing.ts'
/**
 * Stand-ins for the directory, for tests of what asks it: its answers to a
 * store whose sockets refresh their standing, its serving copy in memory, and
 * the spaces and apps it reads.
 *
 * @module
 */
import type { Clock } from '@yaks/fp'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import {
  ServingCopy,
  type ServingCopyState,
} from '@yaks/durable-object/serving-copy'
import type { Namespace } from '@yaks/durable-object/door'
import type { Level } from '@yaks/member'
import {
  EPOCH,
  READS,
  readsAnswer,
  type ServingCopyDoor,
} from './directory-copy.ts'
import { useUntil } from './used.ts'

let SPACE = 'e0000000-0000-4000-8000-000000000005'

export let socketDirectory = (
  app: string,
  members: Record<string, Level>,
  { access = 'private', revision = 1 } = {},
): Namespace => ({
  idFromName: (name) => name,
  get: () => ({
    fetch: (req) => {
      let url = new URL(req.url)
      if (url.pathname == '/used') {
        return Promise.resolve(Response.json({ at: useUntil() }))
      }
      let read = (q: string) => {
        let seats = Object.entries(members).filter(([person]) =>
          q.includes(`.member.person=${person}`)
        ).map(([person, role]) => ({
          entity: { eid: person },
          member: { space: SPACE, person, role },
        }))
        return Response.json([
          ...q.includes(`.entity.eid=${app}`)
            ? [{ entity: { eid: app }, app: { space: SPACE, access } }]
            : [],
          ...seats,
        ], { headers: { [EPOCH]: String(revision) } })
      }
      return url.pathname == READS
        ? readsAnswer(url.searchParams.getAll('q').map(read))
        : Promise.resolve(read(url.searchParams.get('q') ?? ''))
    },
  }),
})

/** Production's serving copy behind an RPC-shaped door, which is what gives
 * the directory a revision: `{ SERVING_COPY: { idFromName, get: () => door } }`. */
export let servingCopy = (clock?: Pick<Clock, 'now'>): ServingCopyDoor => {
  let saved: ServingCopyState | undefined
  let copy = new ServingCopy({
    persistence: { read: () => saved, write: (next) => void (saved = next) },
    clock,
  })
  return {
    begin: (floor, standing) => Promise.resolve(copy.begin(floor, standing)),
    finish: (revision) => Promise.resolve(copy.finish(revision)),
    revision: () => Promise.resolve(copy.revision),
    settle: (revision, committed) =>
      Promise.resolve(copy.settle(revision, committed)),
    put: (...args) => Promise.resolve(copy.put(...args)),
    get: (key) => Promise.resolve().then(() => copy.get(key)),
    kept: (key) => Promise.resolve(copy.kept(key)),
    read: (key) => Promise.resolve(copy.read(key)),
    valid: (revision) => Promise.resolve(copy.valid(revision)),
    publish: (...args) => Promise.resolve(copy.publish(...args)),
  }
}

/** A space on the free plan, as the directory reads one, for a test to vary. */
export let space = (over: Partial<Space> = {}): Space => ({
  eid: 'space-eid',
  slug: 'jeff',
  store: 'jeff',
  title: 'jeff',
  operator: 'Wren',
  tier: 'free',
  plan: null,
  seller: null,
  fee: 0,
  budget: null,
  meter: null,
  told: false,
  trashed: null,
  slugs: [],
  tunnel: null,
  ...over,
})

/** A published public app in {@link space}, for a test to vary. */
export let app = (over: Partial<App> = {}): App => ({
  policy: 0,
  eid: 'app-eid',
  slug: 'recipes',
  space: 'space-eid',
  version: 1,
  title: 'Recipe box',
  access: 'public',
  store: null,
  slugs: ['jeff/recipes'],
  home: false,
  first: [],
  meter: null,
  published: {
    name: 'recipes',
    version: 1,
    at: '2026-09-01T00:00:00.000Z',
    about: 'Somewhere to keep recipes',
    price: null,
  },
  installed: null,
  gallery: null,
  screenshot: null,
  seeded: null,
  trashed: null,
  theme: null,
  ...over,
})

/** A free space this person owns, written the way directory.ts `mint` writes
 * one: what a space made before one person was held to one free space
 * (@yaks/platform/plans `SPACES`) is. Answers its eid. */
export let owned = (
  ctx: { dir: Directory; person: string },
  slug: string,
  title = slug,
) =>
  ctx.dir.mint(ctx.person, slug, title, {
    'x-yak-person': ctx.person,
    'x-yak-role': 'owner',
  })

/** The space {@link Directory.own} answers for a person this test makes now:
 * every way in writes the person before asking (signin.ts `personOf`), and
 * `own` takes a person with no row for an erased one. */
export let ownedBy = async (dir: Directory, person: string, want?: string) => {
  await dir.stamp({ entities: [{ entity: { eid: person }, person: {} }] })
  return dir.own(person, want)
}

/** Ada's space `ada` and its app `cookbook`, open to `access`. */
export let cookbook = async (
  dir: Directory,
  access: string,
  declared: (space: Space, app: App) => Promise<void>,
) => {
  await dir.apply({
    entities: [
      { entity: { eid: ADA }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: 'ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ADA, role: 'owner' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Cookbook' },
        app: {
          slug: 'cookbook',
          space: '$space',
          version: 1,
          access,
          store: 'ada/cookbook.aaa111',
        },
        former: { slug: 'cookbook' },
      },
    ],
  }, ADA_OWNS)
  let space = (await dir.space('ada'))!
  let app = (await dir.app(space, 'cookbook'))!
  await declared(space, app)
  return { dir, space, app }
}
