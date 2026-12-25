// A person's own domain, through the whole kernel (T-33037, T-34596): a hostname the
// directory has never been given gets the branded provisioning page (index.ts
// `settling`, T-33036 — provisioning_test.ts is where that page itself is
// held), and one it has been given, marked active, serves the place it names.
// Both places are here: an app, at the root of the domain with the paths below
// it the app's own, and a space, which is that space's own hostname under
// another name — front page at `/`, every app at `/<app>/`. The hostname is the
// key, so two spaces cannot both claim it.
import { BROWSER_UA } from './report-testing.ts'
import { refresh } from './domains.ts'
import { cleanup, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertObjectMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { parseHTML } from 'linkedom'
import { blockers, blockersHeld } from '@yaks/connections/blockers'
import { pendingRecords } from '@yaks/domains/settings'
import { MAIL_TOO } from '@yaks/domains/setup'
import { blockersSteps } from '@yaks/connections/blockers-view'
import { renderToStaticMarkup } from 'react-dom/server'
import { domainsOf, spaceDomains } from '@yaks/dashboard/space-pages'
import {
  attach,
  attached,
  client,
  connector,
  dnsCname,
  dnsDown,
  dnsMx,
  dnsNs,
  dnsNsDown,
  dnsTxt,
  domainDropped,
  domainState,
  kernel,
  meta,
  onPlus,
  reach,
  seed,
  unique,
} from './probe.ts'

// Her `/.well-known/` files, which her domain serves as the app's own.
let mine: [string, string][] = [
  ['/.well-known/acme-challenge/token', 'a token of her own'],
  ['/.well-known/pki-validation/ca3.txt', 'proving her domain'],
  ['/.well-known/apple-developer-merchantid-domain-association', 'pay'],
  ['/.well-known/security.txt', 'Contact: mailto:her@x.com'],
  ['/.well-known/assetlinks.json', '[]'],
  ['/.well-known/apple-app-site-association', '{}'],
]

// The recipe box her domain will serve, made as the file loads: a person, her
// space with two apps, and two releases of the box. The first is whole; the
// second loads a script it never shipped, by an address it computes, which
// the deploy cannot read (tools.ts `unfound`), and is live until the test
// rolls it back after a page that broke reports it.
let box = await (async () => {
  let k = await kernel()
  let jeff9 = unique('jeff9')
  let { cookie, eids } = await seed(k, [{
    slug: jeff9,
    apps: ['recipes', 'garden'],
  }])
  let owner = client(k, `${jeff9}.yaks.app`, 'recipes', cookie)
  let agent = connector(k, cookie)
  let deploy = async (files: [string, string][]) => {
    // One at a time: each file is staged into the same draft.
    for (let [path, body] of files) await owner.put(path, body)
    await agent.tool('app_deploy', { space: jeff9, app: 'recipes' })
  }
  await deploy([
    [
      '/index.html',
      '<!doctype html><h1>Our recipe box</h1><img src="photo.png">',
    ],
    ['/menu.html', '<!doctype html><h1>The menu</h1>'],
    ['/photo.png', 'not really a png'],
    ...mine,
  ])
  await deploy([
    ['/main.js', "import(['.', 'missing.js'].join('/'))"],
    ['/index.html', '<script type="module" src="./main.js"></script>'],
  ])
  let apex = await (await k.at('yaks.app', '/')).text()
  return { k, jeff9, cookie, eids, agent, apex }
})()

test('a hostname finds its app, and only one app', async () => {
  let { k, jeff9, cookie, eids, agent, apex } = box
  let herbusiness101 = unique('herbusiness101') + '.com'
  let elsewhere = unique('elsewhere') + '.com'
  try {
    // Before anything is attached, someone else's hostname is a foreign host
    // the directory has never heard of (index.ts `settling`, T-33036): it
    // gets the branded "still connecting" page, never the apex's own home
    // page and never a blank — provisioning_test.ts holds that page to its
    // own bytes; this only has to know it is not the apex's.
    let before = await k.at(herbusiness101, '/')
    assertEquals(before.status, 503)
    assert((await before.text()) != apex)

    // The domain, written where the directory lives.
    let dir = meta(k)
    await dir.apply([{
      hostname: {
        name: herbusiness101,
        serves: eids[`${jeff9}/recipes`],
        stage: 'active',
      },
    }])

    // A page that broke on the domain is reported there, and reaches the
    // app's store: the live release's script loads a file the release lacks.
    // The release stays live until an agent rolls it back (M-37965).
    let failed = await k.at(herbusiness101, '/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA },
      body: JSON.stringify({
        version: 2,
        page: `https://${herbusiness101}/`,
        url: `https://${herbusiness101}/missing.js`,
        message: `failed to load script https://${herbusiness101}/main.js`,
      }),
    })
    assertEquals(failed.status, 204)
    await failed.body?.cancel()
    let recipes = { space: jeff9, app: 'recipes' }
    assertStringIncludes(
      await agent.tool('app_errors', recipes),
      `recipes v2: page / — failed to load script https://${herbusiness101}/main.js`,
    )
    assertStringIncludes(await agent.tool('app_versions', recipes), 'v2 (live)')
    await agent.tool('app_rollback', recipes)
    assertStringIncludes(await agent.tool('app_versions', recipes), 'v1 (live)')

    // The app's `/` is the domain's `/` — served, not redirected into a path.
    let root = await k.at(herbusiness101, '/', { redirect: 'manual' })
    assertEquals(root.status, 200)
    let html = await root.text()
    assertStringIncludes(html, 'Our recipe box')
    // Its pages resolve from the domain's root, which is where the app is:
    // `photo.png` on that page is `herbusiness.com/photo.png`, and the base
    // the kernel injects has to say so (apps.ts `based`, T-33040). With the
    // app's platform prefix as the base it would have asked for
    // `herbusiness.com/recipes/photo.png` — carried on to `/recipes/recipes/`
    // and lost.
    assertStringIncludes(html, '<base href="/">')
    // The reporter's doors are at the root too, so a page's breaks on the
    // domain reach the app's store: at the app's platform prefix they were a
    // 404 on this hostname, and nothing reported (T-33040).
    assertStringIncludes(
      html,
      '<script data-yak-at="/" data-yak-version="1" data-yak-open=',
    )
    let shot = await k.at(herbusiness101, '/photo.png')
    assertEquals(shot.status, 200)
    assertEquals(await shot.text(), 'not really a png')
    // And a path below it is that app's path, not a space's.
    let oldMenu = await k.at(herbusiness101, '/menu.html')
    assertEquals(oldMenu.status, 308)
    assertEquals(
      new URL(
        oldMenu.headers.get('location')!,
        `https://${herbusiness101}/menu.html`,
      ).href,
      `https://${herbusiness101}/menu`,
    )
    let menu = await k.at(herbusiness101, '/menu')
    assertEquals(menu.status, 200)
    assertStringIncludes(await menu.text(), 'The menu')
    // A domain is the app's outright, `/.well-known/` included (@yaks/platform/routes
    // `platform`). Those files grant authority over the whole name — App
    // Links, Universal Links, Apple Pay's merchant association, control
    // proved to a certificate authority — and on her own domain the name is
    // hers, so the authority is hers to grant. That is the same idea that
    // keeps them from an app on `<space>.yaks.app`, where the name is ours
    // (home_test.ts), not an exception to it.
    for (let [path, said] of mine) {
      let r = await k.at(herbusiness101, path)
      assertEquals(r.status, 200, `${path} never reached the app`)
      assertEquals(await r.text(), said, path)
    }
    // Her own `acme-challenge` costs us nothing: our renewal of her custom
    // hostname is answered by Cloudflare's edge before this Worker route ever
    // runs, which is measured rather than assumed (@yaks/platform/routes `platform`).
    //
    // The claim is read at the root, so the same name under an app's own
    // prefix on a hostname of ours is that app's file, and stays it.
    let deep = await k.at(
      `${jeff9}.yaks.app`,
      '/recipes/.well-known/security.txt',
    )
    assertEquals(deep.status, 200)
    assertEquals(await deep.text(), 'Contact: mailto:her@x.com')

    // Its store answers at the app's own door, under the domain.
    let rows = await k.at(herbusiness101, '/api/graph')
    assertEquals(rows.status, 200)
    assertStringIncludes((await rows.json()).db, `do:${jeff9}/recipes.`)

    // A write comes through whole — the request is carried to the app's
    // address, body and cookie with it.
    let wrote = await k.at(herbusiness101, '/api/apply', {
      method: 'POST',
      body: JSON.stringify({ entities: [{ doc: { title: 'A cake' } }] }),
      headers: { cookie },
    })
    assertEquals(wrote.status, 200)
    let back = await (await k.at(herbusiness101, '/api/query?.doc', {
      headers: { cookie },
    })).json()
    assertEquals(back.length, 1)

    // A hostname nobody attached gets the same branded page as one that is
    // still on its way (`settling` cannot tell them apart, and does not need
    // to); every address the platform already answers on — the apex, a
    // space's own hostname — is untouched, since `foreign()` excludes them.
    let stray = await k.at(elsewhere, '/')
    assertEquals(stray.status, 503)
    assert((await stray.text()) != apex)
    // The space's own hostname is untouched by the domain: no app is its
    // front page, so it lists its apps (T-33040, home_test.ts). The app is at
    // the root of the domain and at `/recipes/` here — the domain is the one
    // address with nothing else in it.
    let space = await k.at(`${jeff9}.yaks.app`, '/', { redirect: 'manual' })
    assertEquals(space.status, 200)
    assertStringIncludes(await space.text(), 'href="/recipes/"')
    let under = await k.at(`${jeff9}.yaks.app`, '/recipes/')
    assertStringIncludes(await under.text(), 'Our recipe box')

    // One hostname, one place: the unique index refuses the second claim,
    // whoever makes it and whichever app it names.
    await assertRejects(
      () =>
        dir.apply([{
          hostname: {
            name: herbusiness101,
            serves: eids[`${jeff9}/garden`],
          },
        }]),
      Error,
      'UNIQUE constraint failed: hostname.name',
    )
    let still = await k.at(herbusiness101, '/')
    assertStringIncludes(await still.text(), 'Our recipe box')
  } finally {
    await k.stop()
  }
})

// A domain on the space (T-34596), which is the other form: it serves the
// space exactly as `<space>.yaks.app` does — the front page at `/`, every app
// at `/<app>/` — because the request is carried to that hostname and routed by
// the same rungs, not by a second copy of them (@yaks/platform/routes `aimedAt`). An app of
// that space may still hold a custom domain, and there it is the root.
test('a domain on the space opens the space, apps and all', async () => {
  let k = await kernel()
  let jeff10 = unique('jeff10')
  let ourbookclub102 = unique('ourbookclub102') + '.com'
  let herbusiness102 = unique('herbusiness102') + '.com'
  try {
    let { cookie, eids } = await seed(k, [{
      slug: jeff10,
      apps: ['site', 'recipes'],
    }])
    let agent = connector(k, cookie)
    await agent.tool('app_set', { space: jeff10, app: 'site', home: true })
    let front = client(k, `${jeff10}.yaks.app`, 'site', cookie)
    await front.put('/index.html', '<!doctype html><h1>The book club</h1>')
    await front.put('/about.html', '<!doctype html><h1>Who we are</h1>')
    let box = client(k, `${jeff10}.yaks.app`, 'recipes', cookie)
    await box.put('/index.html', '<!doctype html><h1>Our recipe box</h1>')
    await agent.tool('app_deploy', { space: jeff10, app: 'site' })
    await agent.tool('app_deploy', { space: jeff10, app: 'recipes' })

    let dir = meta(k)
    await dir.apply([{
      hostname: {
        name: ourbookclub102,
        serves: eids[jeff10],
        stage: 'active',
      },
    }])

    // The front page at the domain's root, served rather than redirected —
    // and mounted at `/` because that is where the space's own hostname
    // mounts it, not because the domain said so.
    let root = await k.at(ourbookclub102, '/', { redirect: 'manual' })
    assertEquals(root.status, 200)
    assertStringIncludes(await root.text(), 'The book club')
    let about = await k.at(ourbookclub102, '/about')
    assertEquals(about.status, 200)
    assertStringIncludes(await about.text(), 'Who we are')
    // And every other app of the space at its own directory, the address it
    // has on `<space>.yaks.app` — apps are directories of the domain.
    let under = await k.at(ourbookclub102, '/recipes/')
    assertEquals(under.status, 200)
    assertStringIncludes(await under.text(), 'Our recipe box')
    // Its pages resolve from that directory, and its store door is under it.
    assertStringIncludes(
      await (await k.at(ourbookclub102, '/recipes/'))
        .text(),
      '<base href="/recipes/">',
    )
    let rows = await k.at(ourbookclub102, '/recipes/api/graph')
    assertEquals(rows.status, 200)
    assertStringIncludes((await rows.json()).db, `do:${jeff10}/recipes.`)
    // The space's own doors are the space's, unchanged: a path no app claims
    // is the front page's.
    assertEquals((await k.at(ourbookclub102, '/nope.html')).status, 404)

    // And an app of it may hold its own domain at the same time. There the
    // app is the root; at the space's domain the same app is still a
    // directory, and neither address moves the other.
    await dir.apply([{
      hostname: {
        name: herbusiness102,
        serves: eids[`${jeff10}/recipes`],
        stage: 'active',
      },
    }])
    let its = await k.at(herbusiness102, '/', { redirect: 'manual' })
    assertEquals(its.status, 200)
    let page = await its.text()
    assertStringIncludes(page, 'Our recipe box')
    assertStringIncludes(page, '<base href="/">')
    assertStringIncludes(
      await (await k.at(ourbookclub102, '/recipes/')).text(),
      'Our recipe box',
    )
    assertStringIncludes(
      await (await k.at(ourbookclub102, '/')).text(),
      'The book club',
    )
    // The space's own hostname is untouched by either.
    assertStringIncludes(
      await (await k.at(`${jeff10}.yaks.app`, '/')).text(),
      'The book club',
    )
  } finally {
    await k.stop()
  }
})

// And attaching one (T-33038), as far as it goes without the platform's
// Cloudflare token: every refusal a person can hit before Cloudflare is ever
// asked, said in its own sentence, and nothing half-written when the token is
// the thing that is missing. The Cloudflare exchange itself is held in
// domains_test.ts against the bytes the live zone answered.
test('attaching a domain: what it refuses, and what it says', async () => {
  let k = await kernel()
  let jeff11 = unique('jeff11')
  let ann11 = unique('ann11')
  let herbusiness103 = unique('herbusiness103') + '.com'
  try {
    let { cookie, eids } = await seed(k, [{
      slug: jeff11,
      apps: ['recipes', 'garden'],
    }])
    let agent = connector(k, cookie)
    let said = (p: Promise<string>) => p.then((t) => t, (e: Error) => e.message)

    // A custom domain is the Plus plan's (@yaks/platform/plans `ceilings`). Free, the
    // tool answers the upsell and nothing about a domain — which is an answer,
    // so the fields it has none of are not fields its reply is refused for
    // missing (tool_outputs.ts). The rest of the refusals are the ones a space
    // that may have a domain still meets.
    assertStringIncludes(
      await said(agent.tool('domain_attach', {
        app: 'recipes',
        hostname: herbusiness103,
      })),
      'Custom domains require the Plus plan',
    )
    await onPlus(k, eids[jeff11])

    // A space with none is told where it does answer, not just "none".
    let empty = await agent.tool('domain_status', { space: jeff11 })
    assertStringIncludes(empty, `https://${jeff11}.yaks.app/`)

    // Our own zone is not a domain anybody brought.
    assertStringIncludes(
      await said(agent.tool('domain_attach', {
        app: 'recipes',
        hostname: `${jeff11}.yaks.app`,
      })),
      'is on yaks.app, which is ours',
    )

    // A URL means the hostname in it — a model that pastes one is not made
    // to guess again — and a name that is no domain says what one looks like.
    assertStringIncludes(
      await said(agent.tool('domain_attach', {
        app: 'recipes',
        hostname: `https://${jeff11.toUpperCase()}.yaks.app/recipes`,
      })),
      `${jeff11}.yaks.app is on yaks.app`,
    )
    assertStringIncludes(
      await said(agent.tool('domain_attach', {
        app: 'recipes',
        hostname: 'not a domain',
      })),
      'a domain like herbusiness.com',
    )

    // A domain nobody attached is said to be nobody's here.
    assertStringIncludes(
      await agent.tool('domain_status', { space: jeff11 }),
      'has no custom domain',
    )
    assertStringIncludes(
      await said(agent.tool('domain_status', {
        space: jeff11,
        hostname: herbusiness103,
      })),
      `has no domain ${herbusiness103}`,
    )
    assertStringIncludes(
      await said(agent.tool('domain_detach', {
        space: jeff11,
        hostname: herbusiness103,
      })),
      `has no domain ${herbusiness103}`,
    )

    // A hostname another space holds is refused without naming that space's
    // apps: one hostname is one place, and whose place is not this caller's
    // to learn.
    let other = await seed(k, [{ slug: ann11, apps: ['shop'] }])
    await meta(k).apply([{
      hostname: {
        name: herbusiness103,
        serves: other.eids[`${ann11}/shop`],
      },
    }])
    let bounced = await said(agent.tool('domain_attach', {
      app: 'recipes',
      hostname: herbusiness103,
    }))
    assertStringIncludes(bounced, 'attached to another space')
    assert(!bounced.includes('shop'), bounced)
  } finally {
    await k.stop()
  }
})

// The three tools end to end, with Cloudflare stood in for (probe.ts
// `hostnames`): the space form and the app form side by side, each saying what
// it points at, and a detach that leaves what it carried at the address it
// always had (T-34596).
test(
  'a domain is attached to a space or to an app, and says which',
  async () => {
    let k = await kernel()
    let jeff12 = unique('jeff12')
    let ourbookclub104 = `www.${unique('ourbookclub104')}.com`
    let herbusiness104 = `www.${unique('herbusiness104')}.com`
    try {
      let { cookie, eids } = await seed(k, [{
        slug: jeff12,
        apps: ['site', 'recipes'],
      }])
      await onPlus(k, eids[jeff12])
      let owner = client(k, `${jeff12}.yaks.app`, 'recipes', cookie)
      await owner.put('/index.html', '<!doctype html><h1>Our recipes</h1>')
      let agent = connector(k, cookie)
      await agent.tool('app_set', { space: jeff12, app: 'site', home: true })
      await agent.tool('app_deploy', { space: jeff12, app: 'recipes' })
      let dir = meta(k)
      let said = (p: Promise<string>) =>
        p.then((t) => t, (e: Error) => e.message)
      let pending = async (host: string) => {
        let [row] = await dir.query(`.hostname.name=${host}`)
        assertObjectMatch(row, { hostname: { stage: 'pending' } })
        assertEquals((await k.at(host, '/')).status, 503)
      }

      // No app named: the domain is the space's, and the answer says what that
      // means at the address rather than leaving it to be guessed.
      let space = await agent.tool('domain_attach', {
        space: jeff12,
        hostname: ourbookclub104,
      })
      assertStringIncludes(space, `${ourbookclub104} is attached to ${jeff12}.`)
      assertStringIncludes(space, `https://${ourbookclub104}/<app>/`)
      assertStringIncludes(space, 'CNAME')
      // A dangling CNAME lets Cloudflare answer active immediately. That
      // proves where traffic goes, not who attached the name here.
      await pending(ourbookclub104)
      let spaceRecord = (await domainState(k, ourbookclub104))
        .ownership_verification!
      assertStringIncludes(space, 'TXT')
      assertStringIncludes(space, spaceRecord.name)
      assertStringIncludes(space, spaceRecord.value)

      // An app named: that app, at the root of its own domain — both at once.
      let app = await agent.tool('domain_attach', {
        space: jeff12,
        app: 'recipes',
        hostname: herbusiness104,
      })
      assertStringIncludes(
        app,
        `${herbusiness104} is attached to ${jeff12}/recipes.`,
      )
      assertStringIncludes(
        app,
        `The app answers at https://${herbusiness104}/.`,
      )

      await pending(herbusiness104)
      let appRecord = (await domainState(k, herbusiness104))
        .ownership_verification!
      assertStringIncludes(app, appRecord.name)
      assertStringIncludes(app, appRecord.value)

      // And the status says which is which, in the same words.
      let how = await agent.tool('domain_status', { space: jeff12 })
      assertStringIncludes(how, `${ourbookclub104} → ${jeff12}`)
      assertStringIncludes(how, `${herbusiness104} → ${jeff12}/recipes`)
      assertStringIncludes(
        how,
        `every app at https://${ourbookclub104}/<app>/`,
      )

      assertStringIncludes(how, spaceRecord.name)
      assertStringIncludes(how, spaceRecord.value)
      assertStringIncludes(how, appRecord.name)
      assertStringIncludes(how, appRecord.value)
      await pending(herbusiness104)
      await dnsTxt(k, appRecord.name, `stale-${appRecord.value}`)
      await agent.tool('domain_status', { space: jeff12 })
      await pending(herbusiness104)
      await dnsTxt(k, appRecord.name, appRecord.value)
      assertEquals((await k.at(herbusiness104, '/')).status, 200)
      assertStringIncludes(
        await (await k.at(herbusiness104, '/')).text(),
        'Our recipes',
      )
      // Ownership is a receipt: a verified attachment whose TXT record is gone
      // needs no fresh proof once its provider serves it again.
      await dnsTxt(k, appRecord.name)
      await domainState(k, herbusiness104, { status: 'pending' })
      await agent.tool('domain_status', { space: jeff12 })
      assertEquals((await k.at(herbusiness104, '/')).status, 503)
      await domainState(k, herbusiness104, { status: 'active' })
      assertEquals((await k.at(herbusiness104, '/')).status, 200)
      let legacy = unique('legacy') + '.com'
      await attach(k, legacy)
      await dir.apply([{
        hostname: {
          name: legacy,
          serves: eids[`${jeff12}/recipes`],
          stage: 'active',
        },
      }])
      assertEquals((await k.at(legacy, '/')).status, 200)
      await domainState(k, legacy, { status: 'pending' })
      await agent.tool('domain_status', { space: jeff12, hostname: legacy })
      await domainState(k, legacy, { status: 'active' })
      assertEquals((await k.at(legacy, '/')).status, 200)

      // Attached again with `to`, a domain sends its visitors to the other,
      // path and query kept, so the app answers at one address. It may send
      // only to a domain of the same place that serves it.
      let to = (hostname: string, to: string, app = 'recipes') =>
        said(agent.tool('domain_attach', { space: jeff12, app, hostname, to }))
      assertStringIncludes(
        await to(legacy, herbusiness104),
        `It sends every visitor to https://${herbusiness104}/`,
      )
      let sent = await k.at(legacy, '/menu.html?x=1', { redirect: 'manual' })
      assertEquals(sent.status, 301)
      assertEquals(
        sent.headers.get('location'),
        `https://${herbusiness104}/menu.html?x=1`,
      )
      assertStringIncludes(await to(legacy, legacy), 'cannot send visitors')
      assertStringIncludes(
        await to(legacy, ourbookclub104),
        `${ourbookclub104} is not a domain of ${jeff12}/recipes`,
      )
      assertStringIncludes(
        await to(herbusiness104, legacy),
        `${legacy} sends its own visitors to ${herbusiness104}`,
      )
      assertStringIncludes(
        await agent.tool('domain_status', { space: jeff12, hostname: legacy }),
        `It sends every visitor to https://${herbusiness104}/`,
      )

      // Detached, the space keeps the one address it always had, and the app's
      // own domain is untouched.
      let gone = await agent.tool('domain_detach', {
        space: jeff12,
        hostname: ourbookclub104,
      })
      assertStringIncludes(
        gone,
        `${ourbookclub104} is in the trash.`,
      )
      assertStringIncludes(
        gone,
        'The name and its mail stay held',
      )
      let left = await agent.tool('domain_status', { space: jeff12 })
      assertStringIncludes(left, `${ourbookclub104} — in the trash`)
      assertStringIncludes(left, `${herbusiness104} → ${jeff12}/recipes`)
      // The shared name and certificate remain reserved for restoration.
      assert(await attached(k, ourbookclub104))
      assertEquals((await k.at(ourbookclub104, '/')).status, 410)
      assert(await attached(k, herbusiness104))
      // Restoring retains the same certificate and ownership claim.
      await dnsTxt(k, appRecord.name, appRecord.value)
      await agent.tool('domain_detach', {
        space: jeff12,
        hostname: herbusiness104,
      })
      // Redirects remain recoverable too, while the trashed target serves nothing.
      assertEquals((await k.at(herbusiness104, '/')).status, 410)
      let again = await agent.tool('domain_attach', {
        space: jeff12,
        app: 'recipes',
        hostname: herbusiness104,
      })
      let fresh = (await domainState(k, herbusiness104)).ownership_verification!
      assertEquals(fresh.value, appRecord.value)
      assertStringIncludes(again, 'is attached')
      await agent.tool('domain_status', { space: jeff12 })
      assertEquals((await k.at(herbusiness104, '/')).status, 200)
    } finally {
      await k.stop()
    }
  },
)

test('plan settings preserves its destination through sign-in', async () => {
  const k = await kernel()
  let plans13 = unique('plans13')
  try {
    const { cookie } = await seed(k, [{ slug: plans13, apps: [] }])
    const path = `/manage/${plans13}/billing`
    const anonymous = await k.at('yaks.app', path, { redirect: 'manual' })
    assertEquals(anonymous.status, 303)
    const location = new URL(anonymous.headers.get('location')!)
    assertEquals(location.origin + location.pathname, 'https://yaks.app/login')
    const returnTo = location.searchParams.get('return')
    assertEquals(returnTo, 'https://yaks.app' + path)
    const destination = new URL(returnTo!)
    const signedIn = await k.at(destination.host, destination.pathname, {
      headers: { cookie },
    })
    assertEquals(signedIn.status, 200)
    const { document } = parseHTML(await signedIn.text())
    assert(
      [...document.querySelectorAll('#plan a[href]')].some((link) =>
        new URL(link.getAttribute('href')!, destination).href ===
          'https://yaks.app/pricing'
      ),
    )
  } finally {
    await k.stop()
  }
})

// An attached domain is a step for the space's owners: one plain line and the
// way to the Operator, with no record in it. The step checks itself off once
// the domain is live.
test('an attached domain is an owner’s setup step until it is live', async () => {
  let k = await kernel()
  let jeff13 = unique('jeff13')
  let zone = unique('ourchurch') + '.org'
  let host = `www.${zone}`
  try {
    let owner = await seed(k, [{ slug: jeff13, apps: ['site'] }])
    let space = owner.eids[jeff13]
    await onPlus(k, space)
    await dnsNs(k, zone, 'ns51.domaincontrol.com.', 'ns52.domaincontrol.com.')
    await connector(k, owner.cookie).tool('domain_attach', {
      space: jeff13,
      app: 'site',
      hostname: host,
    })
    let steps = async () =>
      blockersHeld(
        await (await reach(
          k,
          owner,
          `/query?q=${encodeURIComponent(blockers(space))}`,
        )).json(),
        space,
      )
    let [step] = await steps()
    let { name, value } = (await domainState(k, host)).ownership_verification!
    assertObjectMatch(step, {
      of: 'domain',
      title: `Connect ${host}`,
      unblocks: ['site'],
      state: 'unpointed',
      directions: 'Not live yet.',
      go: 'Continue with the Operator',
    })
    assert(
      !/CNAME|TXT/i.test(step.directions ?? ''),
      JSON.stringify(step),
    )
    // Attached again, it is still one step: nothing asks for its bare name.
    await connector(k, owner.cookie).tool('domain_attach', {
      space: jeff13,
      app: 'site',
      hostname: host,
    })
    assertEquals((await steps()).length, 1)
    await dnsTxt(k, name, value)
    assertObjectMatch((await steps())[0], { state: 'done' })
  } finally {
    await k.stop()
  }
})

// A domain's records tick as they arrive (T-8306), on Domains under Set it up
// myself: the CNAME once Cloudflare sees the name resolve here, the TXT once
// ownership is proven, and the step is done once the domain serves. Read the
// way the page reads it, through /query.
test('a domain’s records tick on Domains as they arrive, and the step is done once live', async () => {
  let k = await kernel()
  let jeff13 = unique('jeff13')
  let zone = unique('ourchurch') + '.org'
  let host = `www.${zone}`
  try {
    let owner = await seed(k, [{ slug: jeff13, apps: ['site'] }])
    let space = owner.eids[jeff13]
    await onPlus(k, space)
    await dnsNs(k, zone, 'ns51.domaincontrol.com.', 'ns52.domaincontrol.com.')
    await connector(k, owner.cookie).tool('domain_attach', {
      space: jeff13,
      app: 'site',
      hostname: host,
    })
    let rows = async (line: string) =>
      await (await reach(k, owner, `/query?q=${encodeURIComponent(line)}`))
        .json()
    let ticks = async () =>
      domainsOf(await rows(spaceDomains(space)))
        .find((d) => d.name == host)!.records!
        .filter((r) => !r.mail).map((r) => [r.type, !!r.arrived])
    let { name, value } = (await domainState(k, host)).ownership_verification!
    // Cloudflare has not seen the name resolve here: neither record has arrived.
    await domainState(k, host, { status: 'pending' })
    assertEquals(await ticks(), [['CNAME', false], ['TXT', false]])
    assertEquals(
      domainsOf(await rows(spaceDomains(space)))
        .find((d) => d.name == host)!.records!
        .filter((r) => !r.mail).map((r) => r.purpose),
      [
        `Makes ${host} show your yaks.app site.`,
        `Lets yaks.app confirm that you control ${host}.`,
      ],
    )
    // The name resolves here: the CNAME has arrived, the TXT has not.
    await domainState(k, host, { status: 'active' })
    assertEquals(await ticks(), [['CNAME', true], ['TXT', false]])
    // The TXT record arrives: ownership stands and the domain serves, so done.
    await dnsTxt(k, name, value)
    assertObjectMatch(
      blockersHeld(await rows(blockers(space)), space)[0],
      { state: 'done' },
    )
  } finally {
    await k.stop()
  }
})

// A www domain attached to a space's app, and each way somebody looks at it: a
// visitor, its owners in Finish setting up and on the Domains page, and the
// connector. `kept` is its row, and `held` the challenge its provider holds it
// to.
let watched = async (html?: string) => {
  let k = await kernel()
  let slug = unique('jeff14')
  let host = `www.${unique('ourchurch')}.org`
  let owner = await seed(k, [{ slug, apps: ['site'] }])
  let space = owner.eids[slug]
  await onPlus(k, space)
  let agent = connector(k, owner.cookie)
  if (html) {
    await client(k, `${slug}.yaks.app`, 'site', owner.cookie).put(
      '/index.html',
      html,
    )
    await agent.tool('app_deploy', { space: slug, app: 'site' })
  }
  await agent.tool('domain_attach', {
    space: slug,
    app: 'site',
    hostname: host,
  })
  let rows = async (line: string) =>
    await (await reach(k, owner, `/query?q=${encodeURIComponent(line)}`)).json()
  return {
    k,
    host,
    slug,
    agent,
    space,
    kept: async () =>
      (await k.dir.hosts({ eid: space })).find((h) => h.name == host)!,
    held: async () => (await domainState(k, host)).ownership_verification!,
    look: {
      visitor: async () => await (await k.at(host, '/')).text(),
      step: async () =>
        blockersHeld(await rows(blockers(space)), space)
          .find((b) => b.of == 'domain')!,
      steps: async () =>
        blockersHeld(await rows(blockers(space)), space)
          .filter((b) => b.of == 'domain'),
      page: async () =>
        domainsOf(await rows(spaceDomains(space)))
          .find((d) => d.name == host)!,
      status: () =>
        agent.tool('domain_status', { space: slug, hostname: host }),
      // The row of `name` on the Domains page its owner opens.
      row: async (name: string) => {
        let page = await k.at('yaks.app', `/manage/${slug}/domains`, {
          headers: { cookie: owner.cookie },
        })
        return parseHTML(await page.text()).document.getElementById(name)!
      },
    },
  }
}

// The line the setup card and the `name` row of Domains each draw for a bare
// name. Neither uses a word only DNS does outside the records view, the row's
// escape hatch, and the card gives no reasons.
let drawn = async (
  look: Awaited<ReturnType<typeof watched>>['look'],
  name: string,
) => {
  let html = renderToStaticMarkup(blockersSteps([await look.step()], true))
  let card = parseHTML(`<html><body>${html}</body></html>`).document.body
  let row = await look.row(name)
  assertEquals(card.querySelector('.Reason'), null)
  row.querySelector('[data-domain-self]')?.remove()
  let words = card.textContent! + row.textContent
  assert(
    !/DNS|ownership|certificate|zone|apex|CNAME|flatten|ALIAS|ANAME|Cloudflare|Resend/
      .test(words),
    words,
  )
  return [
    card.querySelector('.Setup_Directions')!.textContent,
    row.querySelector('[data-domain-standing]')!.textContent,
  ]
}

let inUse = await watched()

test('a name showing a site elsewhere keeps its record until its certificate is issued, then is changed', async () => {
  let { k, host, held, look } = inUse
  let old = host.slice('www.'.length)
  let acme = { name: `_acme-challenge.${host}`, value: 'certificate-token' }
  let web = async () =>
    (await look.page()).records!.filter((r) => !r.mail)
      .map((r) => [r.type, r.name, !!r.arrived])
  await dnsCname(k, host, `${old}.`)
  // Asked for over HTTP, its certificate is asked for again by TXT.
  await domainState(k, host, {
    status: 'pending',
    ssl: { status: 'pending_validation', method: 'http' },
  })
  await look.page()
  assertEquals((await domainState(k, host)).ssl?.method, 'txt')
  let pending = {
    method: 'txt',
    validation_records: [{ txt_name: acme.name, txt_value: acme.value }],
  }
  await domainState(k, host, {
    ssl: { ...pending, status: 'pending_validation' },
  })
  let proof = await held()
  assertEquals(await web(), [['TXT', proof.name, false], [
    'TXT',
    acme.name,
    false,
  ]])
  assertStringIncludes((await look.page()).hint!, 'Leave the record')
  let said = JSON.stringify(await look.status())
  assert(!said.includes('origin.saas'), said)
  assertStringIncludes(said, 'Leave the record')
  // Accepted on its TXT alone, it still waits for the certificate.
  await dnsTxt(k, proof.name, proof.value)
  await dnsTxt(k, acme.name, acme.value)
  await domainState(k, host, { status: 'active' })
  assertEquals(await web(), [['TXT', proof.name, true], [
    'TXT',
    acme.name,
    true,
  ]])
  // Ready, it asks for the change, and is not live before the name moves.
  await domainState(k, host, { ssl: { ...pending, status: 'active' } })
  let page = await look.page()
  assertEquals([page.stage, page.hint], ['pending', undefined])
  assertEquals(
    page.records!.find((r) => r.type == 'CNAME')!.purpose,
    `Change the record for ${host} from ${old} to origin.saas.yaks.app.`,
  )
  await dnsCname(k, host, 'origin.saas.yaks.app.')
  assertObjectMatch(await look.step(), { state: 'done' })
})

let timedOut = await watched('<!doctype html><h1>Our church</h1>')

test('a domain whose HTTP certificate validation timed out retries and serves after issuance', async () => {
  let { k, host, held } = timedOut
  await dnsCname(k, host, 'origin.saas.yaks.app.')
  await domainState(k, host, {
    status: 'active',
    ssl: { status: 'validation_timed_out', method: 'http' },
  })

  assertEquals((await k.at(host, '/')).status, 503)
  assertObjectMatch((await domainState(k, host)).ssl!, {
    status: 'initializing',
    method: 'http',
  })

  let { name, value } = await held()
  await dnsTxt(k, name, value)
  await domainState(k, host, {
    status: 'active',
    ssl: { status: 'active', method: 'http' },
  })
  let page = await k.at(host, '/')
  assertEquals(page.status, 200)
  assertStringIncludes(await page.text(), '<h1>Our church</h1>')
})

let atCloudflare = await watched()

test('a name in use whose DNS is at Cloudflare is changed once its certificate is issued, and live once accepted', async () => {
  let { k, host, held, look } = atCloudflare
  let old = host.slice('www.'.length)
  await dnsNs(k, old, 'ada.ns.cloudflare.com.', 'bob.ns.cloudflare.com.')
  await dnsCname(k, host, `${old}.`)
  let { name, value } = await held()
  await dnsTxt(k, name, value)
  let cname = async () =>
    (await look.page()).records?.find((r) => r.type == 'CNAME')?.purpose
  // Its TXT does not get the hostname accepted there, so it stays pending.
  await domainState(k, host, {
    status: 'pending',
    ssl: { status: 'pending_validation', method: 'txt' },
  })
  assertEquals(await cname(), undefined)
  await domainState(k, host, { ssl: { status: 'active', method: 'txt' } })
  assertEquals(
    await cname(),
    `Change the record for ${host} from ${old} to origin.saas.yaks.app.`,
  )
  await domainState(k, host, { status: 'active' })
  assertObjectMatch(await look.step(), { state: 'done' })
})

// What the tracker was told that holds `words`.
let heard = (k: Awaited<ReturnType<typeof kernel>>, words: string) =>
  k.reported.filter((r) => JSON.stringify(r.exception ?? null).includes(words))

let dropped = await watched()

test('a domain its provider dropped is set up again by the next look, once for each drop', async () => {
  let { k, host, kept, held, look } = dropped
  let challenge = async () => (await kept()).verification?.value
  let gone = () => domainDropped(k, host)
  let says = (status: string) => () => domainState(k, host, { status })
  for (
    let [drop, see] of [
      [gone, look.visitor],
      [says('moved'), look.step],
      [says('deleted'), look.page],
      [gone, look.status],
    ]
  ) {
    let was = await challenge()
    await drop()
    await see()
    let now = await challenge()
    assert(now && now != was)
    // Seen again, it waits on the same challenge.
    await see()
    assertEquals([await challenge(), (await held()).value], [now, now])
  }
  // Its people are shown the new one, and it goes live on it.
  let { name, value } = await held()
  let { records } = await look.page()
  assertEquals(records!.find((r) => r.type == 'TXT')!.value, value)
  await dnsTxt(k, name, value)
  assertObjectMatch(await look.step(), { state: 'done' })
})

let twice = await watched()

test('two who look at once are each shown the records the domain waits on', async () => {
  let { k, host, kept, held, look } = twice
  // Both read the domain before either kept what it found.
  let row = await kept()
  let found = await domainState(k, host, { status: 'moved' })
  for (let who of ['the first', 'the second']) {
    let { records } = await refresh(k.env, row, found)
    assertEquals(
      records.find((r) => r.type == 'TXT')?.value,
      (await held()).value,
      who,
    )
  }
  // The next look keeps the one its provider holds it to.
  await look.page()
  assertEquals((await kept()).verification?.value, (await held()).value)
})

let unwilling = await watched()

test('a domain that cannot be set up again reads as waiting, and the tracker hears why', async () => {
  let { k, host, kept, look } = unwilling
  let refusal = unique('this name is held elsewhere')
  await domainDropped(k, host, refusal)
  let page = await look.page()
  let step = await look.step()
  assertEquals([page.stage, step.state], ['pending', 'unpointed'])
  let shown = JSON.stringify([page, step, await look.status()])
  assert(!shown.includes(refusal), shown)
  assertObjectMatch(heard(k, refusal)[0], {
    error: { tags: { hostname: host } },
  })
  // Once the provider takes it again, the next look sets it up.
  let was = (await kept()).verification?.value
  await domainDropped(k, host)
  await look.page()
  assert((await kept()).verification?.value != was)
})

let blocked = await watched()

test('a domain stuck at its provider reads as waiting, and the tracker hears its words once', async () => {
  let { k, host, look } = blocked
  let why = unique('held by another account')
  await domainState(k, host, { status: 'blocked', verification_errors: [why] })
  let page = await look.page()
  let step = await look.step()
  assertEquals([page.stage, step.state], ['pending', 'unpointed'])
  let shown = JSON.stringify([page, step, await look.status()])
  assert(!shown.includes(why), shown)
  await k.flushReports()
  assertEquals(
    heard(k, why).map((r) => (r.error as { hits?: number }).hits ?? 1),
    [1],
  )
})

// A watched domain whose records arrived, seen live by a look.
let watchedLive = async () => {
  let domain = await watched()
  let { name, value } = await domain.held()
  await dnsTxt(domain.k, name, value)
  await domain.look.page()
  return domain
}

// One that is live, its certificate due to be replaced.
let renewing = await watchedLive()

test('a live domain keeps serving while its certificate is replaced, and the tracker hears of one refused', async () => {
  let { k, host, look } = renewing
  let served = async () => (await k.at(host, '/')).status
  let was = await served()
  assert(was != 503, String(was))
  let why = unique('refused by the authority')
  for (let validation_errors of [[], [{ message: why }]]) {
    await domainState(k, host, {
      ssl: { status: 'pending_validation', validation_errors },
    })
    assertEquals((await look.page()).stage, 'active')
    await look.status()
    assertEquals(await served(), was)
  }
  assert(heard(k, why).length)
})

// A space on the Plus plan with no domain yet.
let undomained = await (async () => {
  let k = await kernel()
  let slug = unique('jeff15')
  let { cookie, eids } = await seed(k, [{ slug, apps: [] }])
  await onPlus(k, eids[slug])
  return { k, slug, space: eids[slug], agent: connector(k, cookie) }
})()

test('a name showing a site elsewhere is asked for by TXT from the start', async () => {
  let { k, slug, agent } = undomained
  let old = `${unique('ourchurch')}.org`
  let host = `www.${old}`
  await dnsCname(k, host, `${old}.`)
  await agent.tool('domain_attach', { space: slug, hostname: host })
  // The stand-in starts a changed hostname over, so an active one was not.
  assertObjectMatch(await domainState(k, host), {
    status: 'active',
    ssl: { status: 'active', method: 'txt' },
  })
})

test('a domain its provider refuses is not attached, and only the tracker hears its words', async () => {
  let { k, slug, agent } = undomained
  let host = `www.${unique('ourchurch')}.org`
  let refusal = unique('this name is held elsewhere')
  await domainDropped(k, host, refusal)
  let why = await assertRejects(() =>
    agent.tool('domain_attach', { space: slug, hostname: host })
  ) as Error
  assert(!why.message.includes(refusal), why.message)
  assert(heard(k, refusal).length)
  assertEquals(await meta(k).query(`.hostname.name=${host}`), [])
})

test('a domain still being attached is left to its attach, and one cut off is finished by a look', async () => {
  let { k, space } = undomained
  // Whether a look asks for the hostname of a row written `ago`.
  let asked = async (ago: number) => {
    let name = `www.${unique('ourchurch')}.org`
    await meta(k).apply([{
      hostname: {
        name,
        serves: space,
        stage: 'pending',
        verification: {},
        at: new Date(Date.now() - ago).toISOString(),
      },
    }])
    await (await k.at(name, '/')).body?.cancel()
    return await attached(k, name)
  }
  assertEquals(await asked(0), false)
  assertEquals(await asked(3_600_000), true)
})

// As lovedfirst.org stands: Namecheap hosting, where a CNAME at the bare name
// would delete its A and MX records, and mail the domain already takes.
let lovedfirst = await (async () => {
  let { k, slug, space, agent } = undomained
  let bare = unique('lovedfirst') + '.org'
  await dnsNs(
    k,
    bare,
    'dns1.namecheaphosting.com.',
    'dns2.namecheaphosting.com.',
  )
  await dnsMx(k, bare, '5 mx1-hosting.jellyfish.systems.')
  let www = `www.${bare}`
  await agent.tool('domain_attach', { space: slug, hostname: www })
  let attach = () =>
    agent.tool('domain_attach', { space: slug, hostname: bare, to: www })
  return { k, slug, space, agent, bare, www, attach }
})()

test('a bare name that needs a nameserver switch is restored without provisioning', async () => {
  let { k, slug, space, agent, bare, attach } = lovedfirst
  let kept = async () =>
    (await k.dir.hosts({ eid: space })).find((h) => h.name == bare)!
  await attach()
  let first = await kept()
  assertEquals(first.mail, null)
  await agent.tool('domain_detach', { space: slug, hostname: bare })
  let restored = await attach()
  let status = await agent.tool('domain_status', {
    space: slug,
    hostname: bare,
  })
  // A visitor's look sets nothing up either.
  await (await k.at(bare, '/')).body?.cancel()
  assertEquals((await kept()).mail, null)
  assertEquals((await kept()).eid, first.eid)
  assert(!(await kept()).trashed)
  assertEquals(await attached(k, bare), false)
  for (let said of [restored, status]) {
    assertStringIncludes(said, `domain_connect(hostname: '${bare}')`)
    assert(!said.includes(`CNAME  ${bare}`), said)
    assert(!said.includes('_cf-custom-hostname'), said)
    assert(!/redirect|forward/i.test(said), said)
  }
})

// A bare name sent to its www name, its DNS at `ns`: unless told otherwise, a
// provider that takes a record at the bare name, so each of the two is set up.
let paired = async (ns = ['ada.ns.cloudflare.com']) => {
  let domain = await watched()
  let { k, host, slug, agent } = domain
  let bare = host.slice('www.'.length)
  let answers = () => dnsNs(k, bare, ...ns)
  let attach = () =>
    agent.tool('domain_attach', {
      space: slug,
      app: 'site',
      hostname: bare,
      to: host,
    })
  await answers()
  let first = await attach()
  return { ...domain, bare, answers, attach, first }
}
let unanswered = await paired()
let reattached = await paired()

test('a bare domain whose nameserver lookup fails keeps its step open', async () => {
  let { k, bare, answers, held, look } = unanswered
  let before = await look.step()
  assertEquals([before.title, before.state], [`Connect ${bare}`, 'unpointed'])
  let line = pendingRecords(`www.${bare}`)
  assertEquals(await drawn(look, bare), [line, line])
  // The www name's record has arrived, so the next look finds it live, on the
  // same read that cannot learn who keeps the bare name's DNS.
  let { name, value } = await held()
  await dnsTxt(k, name, value)
  await dnsNsDown(k, bare)
  assertEquals(await look.step(), before)
  await answers()
  assertEquals(await look.step(), before)
})

test('attaching again while the nameserver lookup fails keeps the record the person was given', async () => {
  let { k, bare, answers, attach, held, look } = reattached
  let given = (await domainState(k, bare)).ownership_verification!
  await dnsNsDown(k, bare)
  await attach()
  await answers()
  // The records both names asked for arrive.
  for (let { name, value } of [given, await held()]) {
    await dnsTxt(k, name, value)
  }
  assertEquals((await look.step()).state, 'done')
})

// As lovedfirst.org stands with its www name attached: the bare name's DNS is
// at a provider that takes no record there.
let stranded = await paired([
  'dns1.namecheaphosting.com.',
  'dns2.namecheaphosting.com.',
])

test('a bare name that takes no record keeps its domain waiting until it answers here', async () => {
  let { k, host: www, bare, attach, held, look } = stranded
  let step = async () => {
    let { state, directions } = await look.step()
    return [state, directions]
  }
  let offered = async () =>
    (await look.row(bare)).querySelector('[data-domain-continue]')?.textContent
  // The www name's record arrives. The read that finds it live holds both
  // names, and the next holds only the bare one.
  let unsent = pendingRecords(www)
  assertEquals(await drawn(look, bare), [unsent, unsent])
  let { name, value } = await held()
  await dnsTxt(k, name, value)
  let switching = ['unpointed', pendingRecords(www)]
  assertEquals(await step(), switching)
  assertEquals(await step(), switching)
  assertEquals(await drawn(look, bare), [unsent, unsent])
  assertEquals(await offered(), 'Continue with the Operator')
  let card = parseHTML(
    renderToStaticMarkup(blockersSteps([await look.step()], true)),
  )
  let link = card.document.querySelector('.Setup_Detail > .Button')!
  let say = new URL(link.getAttribute('href')!, 'https://yaks.app').searchParams
    .get('say')!
  assertStringIncludes(say, bare)
  assertStringIncludes(say, 'records to add at my current DNS provider')
  // Its nameservers change, it is given its record, and that arrives.
  await dnsNs(k, bare, 'ada.ns.cloudflare.com')
  await attach()
  let given = (await domainState(k, bare)).ownership_verification!
  await dnsTxt(k, given.name, given.value)
  assertEquals((await step())[0], 'done')
  assertEquals(await offered(), undefined)
})

let bareFirst = await paired()

test('a domain whose bare name goes live first keeps its step until www is live too', async () => {
  let { k, host: www, space, bare, held, look } = bareFirst
  let step = async () => {
    let { request, title, state } = await look.step()
    return { request, title, state }
  }
  let before = await step()
  assertEquals([before.title, before.state], [`Connect ${bare}`, 'unpointed'])
  // The bare name's record arrives alone. The read that finds it live holds
  // both names, and the next has only www waiting.
  let given = (await domainState(k, bare)).ownership_verification!
  await dnsTxt(k, given.name, given.value)
  assertEquals(await step(), before)
  assertEquals(await step(), before)
  // The step and the bare name's row say what is still to open is www, not the
  // name that already does, and neither says visitors are sent there yet.
  let line = `${www} is not live yet.`
  assertEquals(await drawn(look, bare), [line, line])
  let stages = (await k.dir.hosts({ eid: space })).map((h) => [h.name, h.stage])
  assertEquals(Object.fromEntries(stages), {
    [bare]: 'active',
    [www]: 'pending',
  })
  let { name, value } = await held()
  await dnsTxt(k, name, value)
  assertEquals(await step(), { ...before, state: 'done' })
  let row = await look.row(bare)
  assertEquals(
    row.querySelector('[data-domain-standing]')!.textContent,
    `Sends visitors to ${www}.`,
  )
})

let apart = await watched()

test('names of one domain that open two places are a step each', async () => {
  let { k, host: www, slug, agent, look } = apart
  let bare = www.slice('www.'.length)
  await dnsNs(k, bare, 'ada.ns.cloudflare.com')
  // The bare name opens the space, and www the app.
  await agent.tool('domain_attach', { space: slug, hostname: bare })
  let steps = async () =>
    Object.fromEntries(
      (await look.steps()).map((b) => [b.title, [b.unblocks, b.state]]),
    )
  let { name, value } = (await domainState(k, bare)).ownership_verification!
  await dnsTxt(k, name, value)
  let waits = [['site'], 'unpointed']
  assertEquals(await steps(), {
    [`Connect ${bare}`]: [[], 'done'],
    [`Connect ${www}`]: waits,
  })
  assertEquals(await steps(), { [`Connect ${www}`]: waits })
})

let silent = await watched()
let unreachable = await watched()
let adrift = await watched()

test('a domain whose own nameservers answer SERVFAIL waits, and no bug is filed', async () => {
  let { k, host, slug, agent, look } = silent
  let bare = host.slice('www.'.length)
  await dnsDown(k, bare)
  // Attaching asks where its mail goes too.
  await agent.tool('domain_attach', {
    space: slug,
    app: 'site',
    hostname: bare,
    to: host,
  })
  let step = await look.step()
  assertEquals([step.title, step.state], [`Connect ${bare}`, 'unpointed'])
  await k.flushReports()
  // Whatever names the domain, in its words or its tags, is a warning, which
  // the tracker files under no bug (@yaks/tracker group_test.ts).
  assertEquals(
    k.reported.filter((r) =>
      JSON.stringify(r).includes(bare) &&
      (r.error as { level?: string } | undefined)?.level != 'warning'
    ),
    [],
  )
})

test('a lookup our DNS server fails leaves the domain waiting and is counted as its outage', async () => {
  let { k, host, look } = unreachable
  // One outage whichever domain met it, so what is counted names none.
  let counted = () =>
    k.reported.filter((r) =>
      r.unanswered &&
      (r.error as { message?: string }).message ==
        'dns did not answer lookup'
    ).length
  let before = counted()
  await dnsDown(k, host, 'resolver')
  assertEquals((await look.step()).state, 'unpointed')
  await k.flushReports()
  assert(counted() > before)
  assertEquals(heard(k, host), [])
})

test('our own origin name failing to answer is filed', async () => {
  let { k, host, look } = adrift
  let origin = 'origin.saas.yaks.app'
  // A name showing a site elsewhere is compared with what the origin answers.
  await dnsCname(k, host, 'old.example.net')
  await dnsDown(k, origin)
  cleanup(() => dnsDown(k, origin, null))
  await look.step()
  await k.flushReports()
  assert(heard(k, origin).length)
})

// The directory's own sweeps of the domains (@yaks/domains/sweep), rung as
// their wakes ring them. Each looks at every domain in the kernel, so these
// come after the tests that each watch one.
let ring = async (
  k: Awaited<ReturnType<typeof kernel>>,
  kind: 'domains' | 'live_domains',
) => {
  let [row] = await meta(k).query(`.sweep.kind=${kind}&.wake`)
  await meta(k).apply([{
    entity: { eid: row.entity.eid },
    fired: { at: new Date().toISOString() },
  }])
  await k.settled()
}

test('looking at an old bare reservation cannot provision it', async () => {
  let { k, slug, space, agent } = undomained
  let bare = `${unique('reservation')}.com`
  let args = { space: slug, hostname: bare }
  let kept = async () =>
    (await k.dir.hosts({ eid: space }))
      .find((h) => h.name == bare)!
  let said = await agent.tool('domain_attach', args)
  let { eid, mail, stage } = await kept()
  assertStringIncludes(said, 'Finish setting up')
  assertEquals([mail, stage], [null, 'pending'])
  await meta(k).apply([{
    entity: { eid },
    hostname: { at: new Date(Date.now() - 3_600_000).toISOString() },
  }])
  let page = await agent.tool('domain_status', args)
  assertStringIncludes(page, `domain_connect(hostname: '${bare}')`)
  await (await k.at(bare, '/')).body?.cancel()
  await ring(k, 'domains')
  assertEquals(await attached(k, bare), false)
  assertEquals((await kept()).eid, eid)
})

let arriving = await watched()
let forgotten = await watched()
let binned = await watched()

test('with nobody looking, the daily sweep turns a domain live once its records arrive, and sets a dropped one up again', async () => {
  let { k } = arriving
  let { name, value } = await arriving.held()
  await dnsTxt(k, name, value)
  let was = (await forgotten.kept()).verification?.value
  await domainDropped(k, forgotten.host)
  // One whose space is in the trash serves nothing, so it is left dropped.
  await meta(k).apply([{ entity: { eid: binned.space }, trashed: {} }])
  await domainDropped(k, binned.host)
  await ring(k, 'domains')
  assertEquals(await attached(k, binned.host), false)
  assertEquals((await arriving.kept()).stage, 'active')
  assert(await attached(k, forgotten.host))
  assert((await forgotten.kept()).verification?.value != was)
})

let lapsed = await watchedLive()

test('a live domain its provider dropped is set up again by the weekly sweep, not the daily one', async () => {
  let { k, host } = lapsed
  await domainDropped(k, host)
  await ring(k, 'domains')
  assertEquals(await attached(k, host), false)
  await ring(k, 'live_domains')
  assert(await attached(k, host))
})

// Each record the records view of a domain's row lists: what it says under
// each key.
let listedIn = (row: Element) =>
  [...row.querySelectorAll('[data-domain-self] [data-domain-records] > *')]
    .map((record) =>
      Object.fromEntries(
        [...record.querySelectorAll('dt')].map((key) => {
          let value = key.nextElementSibling!
          let said = value.querySelector('.Copy_Text') ?? value
          return [key.textContent!, said.textContent!]
        }),
      )
    )

// The lines of a tool's answer that give a record: its type first, indented.
let recordLines = (said: string) =>
  said.split('\n').filter((line) => /^ {2}[A-Z]+ {2}/.test(line))

// A bare name sent to www, its DNS at Namecheap's registrar, which takes a
// record there, and one at Namecheap's hosting, which takes none.
let taking = await paired([
  'dns1.registrar-servers.com.',
  'dns2.registrar-servers.com.',
])
let takingNone = await paired([
  'dns1.namecheaphosting.com.',
  'dns2.namecheaphosting.com.',
])

test('a bare name whose DNS provider takes a record there lists its records under Set it up myself', async () => {
  let { look, bare } = taking
  let row = await look.row(bare)
  assertEquals(
    row.querySelector('[data-domain-standing]')!.textContent,
    pendingRecords(`www.${bare}`),
  )
  // The stand-in's Cloudflare sees the name here; its TXT is not in DNS yet.
  assertEquals(
    listedIn(row).slice(0, 2).map((r) => [r.Type, r.Name, r.Value, r.Status]),
    [
      ['ALIAS', bare, 'origin.saas.yaks.app', 'Found'],
      [
        'TXT',
        `_cf-custom-hostname.${bare}`,
        listedIn(row)[1].Value,
        'Not found yet',
      ],
    ],
  )
  // A record's type, name and value are data. No sentence around them names
  // one, nor a company.
  for (let key of row.querySelectorAll('[data-domain-records] dt')) {
    if (['Type', 'Name', 'Value'].includes(key.textContent!)) {
      key.nextElementSibling!.remove()
    }
  }
  assert(
    !/apex|flatten|ALIAS|ANAME|CNAME|Namecheap|Cloudflare|Resend/i
      .test(row.textContent!),
    row.textContent!,
  )
})

test('a bare name whose DNS provider takes no record there is given the nameserver switch only', async () => {
  let rows = async ({ look, bare }: typeof takingNone) =>
    listedIn(await look.row(bare)).length
  assert(await rows(taking))
  assertEquals(await rows(takingNone), 0)
  let { agent, slug, host, bare, attach, first, look } = takingNone
  assertEquals(
    (await look.row(bare)).querySelector('[data-domain-standing]')!.textContent,
    pendingRecords(host),
  )
  let status = await agent.tool('domain_status', {
    space: slug,
    hostname: bare,
  })
  for (let said of [first, await attach(), status]) {
    assert(!recordLines(said).length, said)
    assertStringIncludes(said, `domain_connect(hostname: '${bare}')`)
  }
})

test('domain_attach and domain_status give a bare name the records its page lists, in the same words', async () => {
  let { look, agent, slug, bare, attach, first } = taking
  let records = listedIn(await look.row(bare))
  assert(records.length)
  let status = await agent.tool('domain_status', {
    space: slug,
    hostname: bare,
  })
  for (let said of [first, await attach(), status]) {
    for (let r of records) {
      let [type, priority] = r.Type.split(' · priority ')
      let after = priority ? `  (priority ${priority})` : ''
      assertStringIncludes(
        said,
        `  ${type}  ${r.Name}  →  ${r.Value}${after}  — ${r.Status}\n    ${r.For}`,
      )
    }
    assertEquals(recordLines(said).length, records.length, said)
    assertStringIncludes(said, MAIL_TOO)
    assert(!/apex|flatten|Namecheap|Cloudflare/i.test(said), said)
  }
})
