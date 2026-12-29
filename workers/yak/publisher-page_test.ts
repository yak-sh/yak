// A publisher's page (@yaks/gallery/publisher-page): what a space shares in public, each
// with its reputation, its installs across all of it and its own web address,
// and nothing for a space that shares nothing.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { addresses, listedPages } from '@yaks/gallery/publisher-page'
import { publisherPage as answer } from './listing-pages.ts'
import { keepListings } from '@yaks/connections/connection-catalog'
import { INTEGRATION, integrationEid } from '@yaks/connections/identity'
import { PUBLISHED } from '@yaks/connections/integrations'
import type { Directory, Host, SkillOffer } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { HOME_APP, platformSpace } from '@yaks/platform/names'
import { pageAt, publisherAt, skillPageAt } from '@yaks/platform/routes'
import { app, space } from '../../packages/directory/testing.ts'
import { parseHTML } from 'linkedom'

let listedAt = '2026-09-06T12:00:00.000Z'
let live = { askedAt: listedAt, listedAt }

let skill = (over: Partial<SkillOffer> = {}): SkillOffer => ({
  eid: 'skill-eid',
  title: 'Pitch copy',
  space: 'space-eid',
  description: 'Write a pitch',
  body: 'Lead with the reader.',
  skill: {},
  upstream: null,
  published: { name: 'pitch-copy', version: 1, at: listedAt, about: '' },
  gallery: { ...live, decision: 'approved', reviewedAt: listedAt },
  ...over,
} as SkillOffer)

let domain = (over: Partial<Host> = {}): Host => ({
  eid: 'host-eid',
  name: 'recipes.example',
  serves: 'space-eid',
  stage: 'active',
  at: listedAt,
  verification: null,
  verified: listedAt,
  to: null,
  mail: null,
  ...over,
})

// The directory a page reads, holding these.
let held = (at: {
  spaces?: Space[]
  apps?: App[]
  skills?: SkillOffer[]
  integrations?: { name: string; owner?: string; published?: string }[]
  hosts?: Host[]
}) => {
  let spaces = at.spaces ?? [space()]
  let of = (eid: string) => spaces.find((s) => s.eid == eid)!
  let offers = () =>
    (at.apps ?? []).filter((a) => a.published).map((a) => ({
      space: of(a.space),
      app: a,
    }))
  let uptakes = (made: { of: string }[]) =>
    Promise.resolve(
      new Map(
        made.map((
          { of },
        ) => [of, { installs: 2, rated: { stars: 5, count: 2 } }]),
      ),
    )
  return {
    platform: () => Promise.resolve(spaces.find(platformSpace) ?? null),
    app: (space: Space, slug: string) =>
      Promise.resolve(
        (at.apps ?? []).find((app) =>
          app.space == space.eid && app.slug == slug
        ) ?? null,
      ),
    space: (slug: string) =>
      Promise.resolve(spaces.find((s) => s.slug == slug) ?? null),
    at: (eid: string) => Promise.resolve(of(eid) ?? null),
    offers: () => Promise.resolve(offers()),
    galleryListings: async () => ({
      offers: offers(),
      uptakes: await uptakes(offers().map(({ app }) => ({ of: app.eid }))),
    }),
    skillOffers: () =>
      Promise.resolve(
        (at.skills ?? []).map((s) => ({ space: of(s.space), skill: s })),
      ),
    read: (asked: string) =>
      Promise.resolve(
        asked.includes(INTEGRATION)
          ? (at.integrations ?? []).map(({ published, ...i }) => ({
            entity: { eid: integrationEid(i.name) },
            [INTEGRATION]: { hosts: [], ...i },
            ...published ? { [PUBLISHED]: { at: published } } : {},
          }))
          : [],
      ),
    hosts: () => Promise.resolve(at.hosts ?? []),
    uptakes,
    integrationUptakes: (all: { name: string }[]) =>
      Promise.resolve(
        new Map(
          all.map((
            { name },
          ) => [name, { installs: 1, rated: { stars: 2, count: 1 } }]),
        ),
      ),
  } as unknown as Directory
}

let visit = async (dir: Directory, path = '/spaces/jeff') => {
  let res = await answer(
    new Request(`https://yaks.app${path}`),
    {} as Env,
    path,
    dir,
  )
  return { status: res.status, html: await res.text() }
}

let everything = held({
  spaces: [space({ featured: true })],
  apps: [app({ gallery: live }), app({ eid: 'hidden', slug: 'notes' })],
  skills: [skill()],
  integrations: [
    { name: 'acme', owner: 'space-eid', published: listedAt },
    { name: 'theirs', owner: 'other-eid', published: listedAt },
  ],
  hosts: [
    domain({ name: 'pending.example', stage: 'pending' }),
    domain({ name: 'one-app.example', serves: 'app-eid' }),
    domain(),
  ],
})

test('a publisher page shows what the space shares, with its installs and its own address', async () => {
  let { status, html } = await visit(everything)
  assertEquals(status, 200)
  let { document } = parseHTML(html)
  assertEquals(document.querySelector('h1')!.textContent, 'jeff')
  assertStringIncludes(html, 'jeff shares 1 app, 1 skill, 1 integration')
  // Its own verified domain, not one still pending or aimed at one app.
  assertEquals(
    document.querySelector('.Listing > .Note a')!.getAttribute('href'),
    'https://recipes.example/',
  )
  assertStringIncludes(html, 'Featured by yaks.app')
  // Two for the app, two for the skill, one for the integration.
  assertStringIncludes(html, 'Installed 5 times by other spaces')
  // Each thing's rating, and across them all, each weighted by its raters.
  assertStringIncludes(html, 'Rated 5 of 5 by 2 spaces')
  assertStringIncludes(html, 'Rated 4.4 of 5 in 5 ratings')
  assertEquals(
    [...document.querySelectorAll('h3 a')].map((a) => a.getAttribute('href')),
    [
      'https://jeff.yaks.app/recipes/',
      skillPageAt('pitch-copy'),
      'https://yaks.app/integrations#acme',
    ],
  )
  // Only what is listed: the unlisted app and another's integration are not.
  assert(!html.includes('notes'))
  assert(!html.includes('theirs'))
  assertStringIncludes(
    html,
    `<link rel="canonical" href="${publisherAt('jeff')}">`,
  )
})

test('a space with no domain of its own shows its subdomain', async () => {
  let { document } = parseHTML(
    (await visit(held({ apps: [app({ gallery: live })] }))).html,
  )
  assertEquals(
    document.querySelector('.Listing > .Note a')!.getAttribute('href'),
    'https://jeff.yaks.app/',
  )
})

test('a space that shares nothing in public, or none at all, has no page', async () => {
  assertEquals((await visit(held({ apps: [app()] }))).status, 404)
  assertEquals((await visit(everything, '/spaces/nobody')).status, 404)
  assertEquals((await visit(everything, '/spaces/jeff/x')).status, 404)
  let gone = held({
    spaces: [space({ trashed: { at: listedAt } as Space['trashed'] })],
    apps: [app({ gallery: live })],
  })
  assertEquals((await visit(gone)).status, 404)
})

test('the sitemap lists each listed app, skill and publisher', async () => {
  let other = space({ eid: 'other-eid', slug: 'acme' })
  // A private app a stranger cannot open has its page and not its address.
  let shut = app({
    eid: 'shut-eid',
    slug: 'diary',
    access: 'private',
    published: { ...app().published!, name: 'diary' },
    gallery: { ...live, listedAt: '2026-09-05T12:00:00.000Z' },
  })
  assertEquals(
    await addresses(
      held({
        spaces: [space(), other],
        apps: [app({ gallery: live }), shut],
        skills: [skill()],
        integrations: [{
          name: 'acme',
          owner: 'other-eid',
          published: listedAt,
        }],
      }),
    ),
    [
      pageAt('recipes'),
      pageAt('diary'),
      'https://jeff.yaks.app/recipes/',
      skillPageAt('pitch-copy'),
      publisherAt('jeff'),
      publisherAt('acme'),
    ],
  )
})

test('the sitemap lists only published blog pages from Home', async () => {
  let platform = space({ eid: 'platform-eid', slug: 'yak', store: 'yak' })
  let home = app({
    eid: 'home-eid',
    space: platform.eid,
    slug: HOME_APP,
    published: null,
    publishing: [
      'blog',
      'blog/first-post',
      'blog/first-post.png',
      'blog/feed.xml',
    ],
  })
  assertEquals(await addresses(held({ spaces: [platform], apps: [home] })), [
    'https://yaks.app/blog',
    'https://yaks.app/blog/first-post',
  ])
})

test('public search opens listed pages and omits private app URLs and unlisted offers', async () => {
  let env = { BLOBS: { put: async () => {} } } as unknown as Env
  await keepListings(env, [])
  let dir = held({
    spaces: [space(), space({ eid: 'owner', slug: 'acme', title: 'Acme' })],
    apps: [
      app({ gallery: live, access: 'private' }),
      app({ title: 'Hidden', eid: 'hidden' }),
    ],
    skills: [skill(), skill({ gallery: null, title: 'Hidden', eid: 'other' })],
    integrations: [{ name: 'acme', owner: 'owner', published: listedAt }],
  })
  let hits = async (q: string) =>
    (await listedPages(dir, env, q)).map((r) => r.href)
  assertEquals(await hits('hidden'), [])
  assertEquals(await hits('recipe'), [pageAt('recipes')])
  assertEquals(
    (await listedPages(dir, env, 'somewhere')).map((r) => [r.href, r.subtitle]),
    [[pageAt('recipes'), 'Somewhere to keep recipes']],
  )
  assertEquals(await hits('"keep recipes"'), [pageAt('recipes')])
  assertEquals(await hits('"somewhere recipes"'), [])
  assertEquals(await hits('pitch'), [skillPageAt('pitch-copy')])
  assertEquals(await hits('acme'), [publisherAt('acme'), '/integrations#acme'])
})
