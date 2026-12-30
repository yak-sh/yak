// The gallery's pure seams (T-34475): the two stamps read as one state, the
// letter that carries the decision, the ticket under its links, what words
// find, and the two places a listing is drawn — the page itself and the home
// page's showcase, which is a splice into a file that ships with its own
// examples in it.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import type { Directory } from './directory.ts'
import type { App, Gallery, Space } from '@yaks/platform/directory-types'
import { decision, submission, unlike } from '@yaks/gallery/gallery-review'
import {
  bound,
  CODE_REVIEW,
  door,
  settled,
  ticket,
  ticketed,
} from '@yaks/gallery/review-ticket'
import { card } from '@yaks/gallery/gallery-page'
import { codeReviewLetter, letter } from '@yaks/gallery/review-letters'
import {
  examples,
  hostedPage,
  LIST,
  made,
  showcase,
} from '@yaks/gallery/home-examples'
import {
  found,
  install,
  listed,
  reputing,
  searched,
  type Shown,
} from '@yaks/gallery/gallery-listings'
import { IMAGE, image, pictured, screenshot } from '@yaks/gallery/app-picture'
import { galleryPage as page } from './listing-pages.ts'
import { said } from '@yaks/gallery/gallery-listings'
import { token } from '@yaks/graph'
import { reputed } from '@yaks/gallery/gallery-reputation'
import { standing } from '@yaks/gallery/gallery-review'
import { DEMOS } from '@yaks/site/examples'
import type { Env } from './env.ts'
import { markup } from '@yaks/html'
import { app, space } from '../../packages/directory/testing.ts'
import { seal } from '@yaks/platform/seal'
import { parseHTML } from 'linkedom'

/** How many gallery cards a page draws (@yaks/gallery/gallery-page `card`), whatever other
 * classes a card wears beside its own. */
export let cards = (html: string) =>
  html.match(/class="[^"]*\bMake_Card\b[^"]*"/g)?.length ?? 0

let counted = (n: Record<string, number> = {}) => (made: { of: string }[]) =>
  Promise.resolve(
    new Map(made.map(({ of }) => [of, { installs: n[of] ?? 0, rated: null }])),
  )
// A directory whose gallery listings are these offers, each app installed by
// as many spaces as `n` says.
let listings = (
  offers: { space: Space; app: App }[],
  n: Record<string, number> = {},
) =>
  ({
    galleryListings: async () => ({
      offers,
      uptakes: await counted(n)(offers.map(({ app }) => ({ of: app.eid }))),
    }),
  }) as unknown as Directory

let asked = { askedAt: '2026-09-06T10:00:00.000Z', listedAt: '' }
let live = { ...asked, listedAt: '2026-09-06T12:00:00.000Z' }

test('the two stamps distinguish unsubmitted, pending and listed apps', () => {
  assertEquals(standing(app()), 'no')
  assertEquals(standing(app({ gallery: asked })), 'asked')
  assertEquals(standing(app({ gallery: live })), 'listed')
})

// A listing is a published app yaks.app said yes to, and nothing else may be
// one.
test('the listing is the approved offers', async () => {
  let at = (over: Partial<App>) => ({ space: space(), app: app(over) })
  let all = await listed(listings([
    at({ eid: 'never', gallery: null }),
    at({ eid: 'waiting', gallery: asked }),
    at({ eid: 'shown', gallery: live }),
  ]))
  assertEquals(all.map((a) => a.eid), ['shown'])
  assertEquals(all[0].at, 'https://jeff.yaks.app/recipes/')
  assertEquals(install(all[0]), "app_install(name: 'recipes')")
})

test('a private listing visits its public demo and installs its private source', async () => {
  let source = app({ access: 'private', gallery: live, screenshot: 'approved' })
  let demo = app({
    eid: 'demo-eid',
    installed: { of: source.eid, version: 1, sandboxed: null },
    published: { ...source.published!, name: 'recipes-demo' },
  })
  let offers = [
    { space: space(), app: source },
    { space: space({ slug: 'try', store: 'yourname' }), app: demo },
  ]
  let shown = await listed(listings(offers))
  assertEquals(shown.length, 1)
  assertEquals(shown[0].eid, source.eid)
  assertEquals(shown[0].at, 'https://try.yaks.app/recipes/')
  assertEquals(install(shown[0]), "app_install(name: 'recipes')")
  assertEquals(shown[0].app.screenshot, 'approved')
})

test('gallery decisions record the actor and session and clear a declined request', () => {
  let pending = app({ gallery: asked })
  let actor = { by: 'operator-project', via: 'review-session' }
  let now = new Date('2026-10-27T12:00:00Z')
  let approved = decision(pending, true, actor, 'Works well', now)
  assertEquals(approved.gallery, {
    asked_at: asked.askedAt,
    listed_at: now.toISOString(),
    reviewed_at: now.toISOString(),
    decision: 'approved',
    ...actor,
    reason: 'Works well',
  })
  assertEquals(decision(pending, false, actor, 'Broken app', now).gallery, {
    asked_at: null,
    listed_at: null,
    reviewed_at: now.toISOString(),
    decision: 'declined',
    ...actor,
    reason: 'Broken app',
  })
})

// A directory standing these offers, asked for one by its app's eid, and
// each app's releases, each with the picture kept of it named in `kept`.
let offering = (
  offers: { space: Space; app: App }[],
  kept: string[] = [],
) =>
  ({
    offer: (eid: string) =>
      Promise.resolve(offers.find(({ app }) => app.eid == eid) ?? null),
    deploys: () =>
      Promise.resolve(
        kept.map((screenshot, i) => ({ version: i + 1, screenshot })),
      ),
  }) as unknown as Directory

test('an offered app exposes only its currently selected image, a private one only while listed', async () => {
  let current = app({ access: 'private', gallery: live, screenshot: 'chosen' })
  let dir = offering([{ space: space(), app: current }])
  let reads: string[] = []
  let bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let objects = {
    read: (key: string) => {
      reads.push(key)
      return Promise.resolve(bytes)
    },
  }
  let path = `${IMAGE}${current.eid}/chosen`
  assertEquals(screenshot(space(), current), `https://yaks.app${path}`)
  let shown = await image(dir, objects, path)
  assertEquals(shown.status, 200)
  assertEquals(shown.headers.get('content-type'), 'image/png')
  assertEquals(shown.headers.get('etag'), '"chosen"')
  assertEquals(new Uint8Array(await shown.arrayBuffer()), bytes)
  assertEquals(reads, ['jeff/recipes/blobs/chosen'])
  for (let hidden of [`${IMAGE}${current.eid}/other`, `${path}/extra`]) {
    assertEquals((await image(dir, objects, hidden)).status, 404)
  }
  current.gallery = asked
  assertEquals((await image(dir, objects, path)).status, 404)
  // A public app's picture is public while it is offered, listed or not.
  current.access = 'public'
  assertEquals((await image(dir, objects, path)).status, 200)
  assertEquals(reads.length, 2)
})

test('a private app the platform features, or whose space it features, shows its image without a listing', async () => {
  let shown = (over: Partial<App>, at: Partial<Space> = {}) => {
    let current = app({ access: 'private', screenshot: 'chosen', ...over })
    let dir = offering([{ space: space(at), app: current }])
    let bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    let objects = { read: () => Promise.resolve(bytes) }
    let path = `${IMAGE}${current.eid}/chosen`
    return image(dir, objects, path).then((r) => r.status)
  }
  assertEquals(await shown({ featured: true }), 200)
  assertEquals(await shown({}, { featured: true }), 200)
  assertEquals(await shown({}), 404)
})

test("a release's kept picture is shown while its app is, and no other sha", async () => {
  let current = app({ access: 'private', featured: true, screenshot: 'chosen' })
  let dir = offering([{ space: space(), app: current }], ['first', 'second'])
  let bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let objects = { read: () => Promise.resolve(bytes) }
  let status = (sha: string) =>
    image(dir, objects, `${IMAGE}${current.eid}/${sha}`).then((r) => r.status)
  assertEquals(await status('first'), 200)
  assertEquals(await status('second'), 200)
  assertEquals(await status('other'), 404)
  current.featured = false
  assertEquals(await status('first'), 404)
})

// Installs counted as a directory would: none, unless the test says.
test('a listing says our review, its installs and the featured mark, on its card and to an agent', async () => {
  let reviewed = {
    ...live,
    reviewedAt: '2026-09-07T09:00:00.000Z',
    decision: 'approved' as const,
    version: 4,
  }
  let [one] = await listed(
    listings(
      [{ space: space(), app: app({ gallery: reviewed, featured: true }) }],
      { 'app-eid': 3 },
    ),
  )
  let lines = [
    'Featured by yaks.app',
    'Reviewed by yaks.app on 2026-09-07, version 4',
    'Installed by 3 other spaces',
  ]
  assertEquals(reputed(one.reputation!), lines)
  let drawn = markup(card(one))
  for (let line of lines) assertStringIncludes(drawn, line)
  assertStringIncludes(said([one], ''), lines.join('; '))
  // A listing nobody reviewed says only what it has.
  let [plain] = await reputing(
    { uptakes: counted() } as unknown as Directory,
    [shown()],
  )
  assertEquals(reputed(plain.reputation!), ['Installed by 0 other spaces'])
})

let shown = (over: Partial<Shown> = {}): Shown => ({
  eid: 'app-eid',
  name: 'recipes',
  title: 'Recipe box',
  about: 'Somewhere to keep recipes',
  at: 'https://jeff.yaks.app/recipes/',
  since: '2026-09-06T12:00:00.000Z',
  space: space(),
  app: app(),
  ...over,
})

// Words against the title and the line its maker wrote, and nothing else. A
// title hit outranks a description hit, because a title is what the thing IS.
test('words find a listing by its name and its own description', () => {
  let all = [
    shown({ eid: 'a', name: 'recipes', title: 'Recipe box' }),
    shown({
      eid: 'b',
      name: 'potluck',
      title: 'Potluck sheet',
      about: 'Who is bringing which recipe',
    }),
    shown({
      eid: 'c',
      name: 'garden',
      title: 'Garden diary',
      about: 'What grew',
    }),
  ]
  assertEquals(found(all, 'recipe').map((a) => a.eid), ['a', 'b'])
  assertEquals(found(all, 'garden').map((a) => a.eid), ['c'])
  assertEquals(found(all, 'spreadsheet'), [])
  // No words at all is the whole gallery, newest first — the page in a tool.
  assertEquals(found(all, '').length, 3)
  assertEquals(found(all, 'recipe', 1).map((a) => a.eid), ['a'])
})

// The letter carries what the platform's owner needs for a decision:
// what the app is, where it lives, who made it, and the two answers.
test('the letter names the app, its maker, and both answers', () => {
  let l = letter({
    title: 'Recipe box',
    about: 'Somewhere to keep recipes',
    url: 'https://jeff.yaks.app/recipes/',
    owner: 'Jeff',
    yes: 'https://yaks.app/gallery/review?t=yes',
    no: 'https://yaks.app/gallery/review?t=no',
  })
  assertEquals(l.to, 'hello@yaks.app')
  assertStringIncludes(l.subject, 'Recipe box')
  assertStringIncludes(l.body, 'Jeff')
  assertStringIncludes(l.body, 'https://jeff.yaks.app/recipes/')
  assertStringIncludes(l.body, 'Somewhere to keep recipes')
  assertStringIncludes(l.body, 'https://yaks.app/gallery/review?t=yes')
  assertStringIncludes(l.body, 'https://yaks.app/gallery/review?t=no')
})

// A stranger's ask is a code review for the platform's agents first, and the
// owner's letter that follows carries what the review found.
test('a code review asks the agents, and its verdict rides to the owner', () => {
  let asked = codeReviewLetter({
    title: 'Recipe box',
    about: 'Somewhere to keep recipes',
    url: 'https://ann.yaks.app/recipes/',
    owner: 'Ann',
    app: 'ann/recipes',
    name: 'recipe-box',
    version: 3,
    submission: {
      eid: 'app-eid',
      asked: '2026-12-01T00:00:00.000Z',
      version: 3,
    },
  })
  assertEquals(asked.to, CODE_REVIEW)
  assertStringIncludes(asked.body, 'published as recipe-box v3')
  assertStringIncludes(asked.body, '--space ann --app recipes --op list')
  assertStringIncludes(asked.body, 'yak admin gallery ann/recipes code-review')
  let told = letter({
    title: 'Recipe box',
    about: '',
    url: 'https://ann.yaks.app/recipes/',
    owner: 'Ann',
    yes: 'https://yaks.app/gallery/review?t=yes',
    no: 'https://yaks.app/gallery/review?t=no',
    code: { verdict: 'reject', findings: 'Sends every recipe to a stranger.' },
  })
  assertEquals(told.to, 'hello@yaks.app')
  assertStringIncludes(told.body, 'An agent reviewed its code: reject')
  assertStringIncludes(told.body, 'Sends every recipe to a stranger.')
  assertStringIncludes(told.body, 'https://yaks.app/gallery/review?t=yes')
})

test('staging gallery listings, reviews and mail stay on its own host', async () => {
  let env = { APEX: 'yaks.fyi' }
  let dir = listings([{ space: space(), app: app({ gallery: live }) }])
  let all = await listed(dir, env)
  assertEquals(all[0].at, 'https://jeff.yaks.fyi/recipes/')
  let html = await page(all, env).text()
  assertEquals(html.includes('https://yaks.app'), false)
  assertStringIncludes(html, 'https://yaks.fyi/gallery')
  assertStringIncludes(html, 'https://yaks.fyi/og.png')
  assertStringIncludes(
    await searched(dir, { words: 'absent' }, env),
    'https://yaks.fyi/gallery',
  )
  let yes = door('yes', env)
  assertEquals(yes, 'https://yaks.fyi/gallery/review?t=yes')
  assertEquals(
    letter({
      title: 'Recipe box',
      about: '',
      url: all[0].at,
      owner: 'Jeff',
      yes,
      no: door('no', env),
    }, env).to,
    'hello@yaks.fyi',
  )
})

test('a site page on staging keeps the demos on yaks.app', () => {
  let shot = 'https://yaks.app/gallery/image/a/b'
  assertEquals(
    hostedPage(
      `<a href="https://yourname.yaks.app/menu/"><img src="${shot}"></a><a href="https://yaks.app/pricing">`,
      { APEX: 'yaks.fyi' },
    ),
    `<a href="https://yourname.yaks.app/menu/"><img src="${shot}"></a><a href="https://yaks.fyi/pricing">`,
  )
})

// The ticket carries which answer to which submission at which version,
// signed, so a decline cannot be talked into a listing by editing an address,
// and it never lapses on its own.
test('a gallery ticket carries its answer and submission and never lapses', async () => {
  let secret = 'gallery-secret'
  let pending = app({ gallery: asked })
  let yes = await ticket(pending, true, secret)
  let no = await ticket(pending, false, secret)
  let held = { app: 'app-eid', asked: asked.askedAt, version: 1 }
  assertEquals(await ticketed(yes, secret), { ...held, list: true })
  assertEquals((await ticketed(no, secret))?.list, false)
  assertEquals(await ticketed(yes, 'another-secret'), null)
  assertEquals(await ticketed('not-a-ticket', secret), null)
  let unbound = await seal('review', { app: 'app-eid', list: true }, secret)
  assertEquals(await ticketed(unbound, secret), { app: 'app-eid', list: true })
})

// A link decides only the submission it was signed for, at the version it
// showed; older letters bind by when they were signed, or not at all.
test('a review link binds to its own submission and version', async () => {
  let secret = 'gallery-secret'
  let week = 7 * 24 * 60 * 60_000
  let now = { eid: 'app-eid', asked: asked.askedAt, version: 1 }
  let held = async (t: Record<string, unknown>) =>
    (await ticketed(await seal('review', t, secret), secret))!
  let of = async (t: Record<string, unknown>, published = '') =>
    bound(await held({ app: 'app-eid', list: true, ...t }), now, published)
  assertEquals(await of({ asked: now.asked, version: 1 }), 'current')
  assertEquals(await of({ asked: now.asked, version: 2 }), 'changed')
  assertEquals(
    await of({ asked: '2026-09-01T00:00:00.000Z', version: 1 }),
    'superseded',
  )
  assertEquals(
    bound(await held({ app: 'other', list: true, ...now }), now),
    'superseded',
  )
  assertEquals(await of({}), 'unbound')
  let signedAt = Date.parse(now.asked)
  assertEquals(await of({ exp: signedAt + week }), 'current')
  assertEquals(await of({ exp: signedAt - 60_000 + week }), 'superseded')
  assertEquals(
    await of({ exp: signedAt + week }, '2026-09-07T00:00:00.000Z'),
    'changed',
  )
})

// What gallery_review refuses, with nothing changed, for a link bound to a
// submission that is not the one waiting at that version now.
test('a bound decision is refused unless its submission still waits', () => {
  let pending = app({ gallery: asked })
  let at = { eid: pending.eid, asked: asked.askedAt, version: 1 }
  assertEquals(unlike(pending, at), null)
  assertStringIncludes(unlike(pending, { ...at, eid: 'other' })!, 'not the one')
  assertStringIncludes(
    unlike(app({ gallery: live }), at)!,
    'no longer waiting',
  )
  assertStringIncludes(
    unlike(app({ gallery: { ...asked, askedAt: 'later' } }), at)!,
    'replaced by a newer one',
  )
  assertStringIncludes(unlike(pending, { ...at, version: 2 })!, 'version 1')
  assertEquals(submission(app()), null)
})

// The decision holds only on the row it read: the ask, the listing and the
// version, so of two decisions on one read the graph writes one.
test('a gallery decision holds only on the submission it read', () => {
  let pending = app({ gallery: asked })
  assertEquals(decision(pending, true, {}).$was, {
    gallery: { asked_at: token(asked.askedAt), listed_at: null },
    published: { version: token(1) },
  })
})

// A press on an ask already answered says what became of it.
test('a review link on a settled ask says how it was settled', () => {
  let at = (gallery: Gallery | null = null) => settled({ gallery }, 'Menu')
  assertEquals(at({ askedAt: '2026-12-01T00:00:00Z', listedAt: '' }), null)
  assertEquals(
    at({ askedAt: 'x', listedAt: '2026-12-02T09:00:00Z' })?.title,
    'Menu is already listed.',
  )
  assertEquals(
    at({
      askedAt: '',
      listedAt: '',
      decision: 'declined',
      reviewedAt: '2026-12-03T09:00:00Z',
      reason: 'a duplicate',
    })?.lead,
    'It was declined on 2026-12-03: a duplicate. Nothing was changed; its ' +
      'owner can submit it again.',
  )
  assert(at()?.title.includes('Menu'))
})

// The app's own share card, out of the bytes we already hold — and an address
// relative to the app's page, which on our page would point at our files.
test("a listing takes its picture from the app's own og:image", () => {
  let at = 'https://jeff.yaks.app/recipes/'
  assertEquals(
    pictured('<meta property="og:image" content="card.png">', at),
    'https://jeff.yaks.app/recipes/card.png',
  )
  assertEquals(
    pictured(
      '<meta property="og:image" content="https://cdn.example/a.png">',
      at,
    ),
    'https://cdn.example/a.png',
  )
  assertEquals(pictured('<h1>no card here</h1>', at), '')
  // Somebody else's HTML, and only its head is ever read.
  assertEquals(
    pictured(
      `<title>x</title>${
        '<p>.</p>'.repeat(2000)
      }<meta property="og:image" content="late.png">`,
      at,
    ),
    '',
  )
})

// Listings include their app data, links and search metadata.
test('the gallery page carries the listings and its own metadata', async () => {
  let html = await page([
    shown({ shot: 'https://jeff.yaks.app/recipes/c.png' }),
  ])
    .text()
  assertStringIncludes(
    html,
    '<link rel="canonical" href="https://yaks.app/gallery">',
  )
  assertStringIncludes(html, 'og:image')
  assertStringIncludes(html, '"@type":"CollectionPage"')
  assertStringIncludes(html, 'Recipe box')
  assertStringIncludes(html, 'https://jeff.yaks.app/recipes/c.png')
  assertEquals(cards(await page([]).text()), 0)
})

// The home page keeps its own examples in the file, and gives the carousel
// the chosen demos' cards when the directory answers.
test('the showcase keeps the chosen demo order', () => {
  let file = `${LIST}<li>A recipe box</li></ul><p>after</p>`
  assertEquals(showcase(file, []), file)
  let all = showcase(
    file,
    DEMOS.map((eid) => shown({ eid, title: `App ${eid}` })),
  )
  assertEquals(cards(all), DEMOS.length)
  assert(all.indexOf('App recipes') < all.indexOf('App chores'))
  assertStringIncludes(all, '<p>after</p>')
  // A file whose showcase has moved is left exactly as it is.
  assertEquals(
    showcase('<p>no list here</p>', [shown()]),
    '<p>no list here</p>',
  )
})

test('the homepage paints every chosen screenshot', async () => {
  let apps = DEMOS.map((slug) =>
    app({ slug, gallery: null, screenshot: `${slug}-image` })
  )
  let dir = {
    answering: () =>
      Promise.resolve(space({ slug: 'yourname', store: 'yourname' })),
    apps: () => Promise.resolve(apps),
  } as unknown as Directory
  let found = await examples(dir)
  assertEquals(found.map((a) => a.app.slug), DEMOS)
  // An app in the trash at a demo's address, made before the live one, is not
  // the demo there.
  let gone = app({
    eid: 'trashed-first',
    slug: DEMOS[0],
    trashed: { at: '2026-11-18T00:00:00.000Z', by: 'yourname' },
  })
  let shadowed = {
    ...dir,
    apps: () => Promise.resolve([gone, ...apps]),
  } as unknown as Directory
  assertEquals(
    (await examples(shadowed)).map((a) => a.app.eid),
    found.map((a) => a.app.eid),
  )
  // A page names the demos it shows, and is served their cards in its order.
  let naming = (slugs: string[]) =>
    new Response(
      `${LIST}${
        slugs.map((s) => `<li data-demo="${s}">fallback</li>`).join('')
      }</ul>`,
    )
  let [first, last] = [DEMOS[0], DEMOS.at(-1)!]
  let two = await (await made({} as Env, dir, naming([last, first]))).text()
  assertEquals(cards(two), 2)
  assert(two.indexOf(`${last}-image`) < two.indexOf(`${first}-image`))
  // A page that names none is served as its file.
  let none = await (await made(
    {} as Env,
    dir,
    new Response(`${LIST}<li>fallback</li></ul>`),
  )).text()
  assertEquals(cards(none), 0)
  let html = await (await made({} as Env, dir, naming(DEMOS))).text()
  assertEquals(cards(html), DEMOS.length)
  for (let a of apps) {
    assertStringIncludes(
      html,
      `https://yaks.app${IMAGE}${a.eid}/${a.slug}-image`,
    )
  }
})

test('a gallery card opens the app or installs a copy', () => {
  let html = markup(card(shown()))
  let { document } = parseHTML(html)
  let it = document.getElementById('recipes')!
  let at = 'https://jeff.yaks.app/recipes/'
  // The link carries the address; the card does not print it.
  assert(!it.textContent!.includes('jeff.yaks.app'))
  // No picture of its own falls back to the platform's mark.
  assertStringIncludes(
    it.querySelector('img')!.getAttribute('src')!,
    'yak.webp',
  )
  assertEquals(it.querySelector('h3 a')!.getAttribute('href'), at)
  let go = it.querySelector('a.Button')!
  assertEquals([go.tagName, go.getAttribute('href')], ['A', at])
  assertStringIncludes(go.textContent!, 'Try it')
  let copy = it.querySelector('form')!
  assertEquals(copy.getAttribute('action'), '/install?name=recipes')
  assertEquals(copy.getAttribute('method'), 'post')
  let press = copy.querySelector('button')!
  assertEquals(press.textContent, 'Get a copy')
  assertEquals(press.getAttribute('type'), 'submit')
})

// A priced app (D-464) says its price beside its name, its quieter press buys
// a copy at the same install door, and the gallery's JSON-LD offers it at
// that price; a free one is offered at 0.
test('a priced card says its price and buys its copy; the JSON-LD offers it', async () => {
  let priced = (cents: number, interval: 'month' | null) =>
    shown({
      app: app({
        published: { ...app().published!, price: { cents, interval } },
      }),
    })
  let { document } = parseHTML(markup(card(priced(500, 'month'))))
  let it = document.getElementById('recipes')!
  assertEquals(it.querySelector('.State')!.textContent, '$5 per month')
  let copy = it.querySelector('form')!
  assertEquals(copy.getAttribute('action'), '/install?name=recipes')
  assertEquals(
    copy.querySelector('button')!.textContent,
    'Subscribe for $5 per month',
  )
  let ld = async (all: Shown[]) =>
    JSON.parse(
      parseHTML(await page(all).text()).document.querySelector(
        'script[type="application/ld+json"]',
      )!.textContent!,
    ).mainEntity.itemListElement.map(
      (i: { item: { offers: { price: string } } }) => i.item.offers.price,
    )
  assertEquals(await ld([priced(4000, null), shown()]), ['40.00', '0'])
  assert(!markup(card(shown())).includes('class="State'))
})
