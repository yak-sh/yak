// The page graph's door (reach-door.ts): a signed-in tab reads and writes
// across every store its person reaches, as its own session, and a tab drawn
// for someone else writes nothing.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { posted } from '../../packages/operator/testing-events.ts'
import { clock, equal, ok, test, until } from '@yaks/testing'
import type { Frame } from '@yaks/api'
import type { Bundle } from '@yaks/graph'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { pendingRecords } from '@yaks/domains/settings'
import { REACH, TAB_PERSON } from '@yaks/dashboard/page-graph'
import {
  UPDATE_WAITING,
  waitingCounts,
  waitingWords,
} from '@yaks/dashboard/update-waiting'
import { bindSide } from '@yaks/dashboard/side-browser'
import { section } from '@yaks/dashboard/places'
import { sideParts, type SideView } from '@yaks/dashboard/side-parts'
import {
  pickedOf,
  SIDE_SPACES,
  sideApps,
  sideWords,
} from '@yaks/dashboard/side-rows'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { friendSide } from '@yaks/friends/friends'
import {
  ACCOUNT,
  accountEid,
  accountOf,
  accountWords,
  FRIEND_MESSAGES,
  FRIENDS,
  friendsOf,
  INVITE_PAGE,
  inviteOf,
  messagesOf,
  SHARED_APPS,
  sharedOf,
  SIGNED_IN,
  signedInOf,
} from '@yaks/dashboard/account-rows'
import { updateCards } from '@yaks/dashboard/update-rows'
import { spaceUpdates, updateOffers } from '@yaks/dashboard/offer-rows'
import type { UpdatesView } from '@yaks/dashboard/updates-view'
import { draftRows } from '@yaks/operator/operator-drafts'
import {
  alertingEid,
  alertingOf,
  operatorSettings,
  settingsEid,
  settingsOf,
} from '@yaks/operator/operator-settings'
import { ALERTING } from '@yaks/platform/names'
import { appCanvasWords, appMaking, makingOf } from '@yaks/operator/app-canvas'
import { TOOLS } from './tools.ts'
import { draftEid } from '@yaks/draft'
import {
  countRows,
  countsOf,
  dayRows,
  dayVisits,
  visitCounts,
  visitWords,
} from '@yaks/dashboard/visit-counts'
import { listedOf, spaceApps } from '@yaks/dashboard/space-apps'
import { AGENTS, agentsOf, agentsWords } from '@yaks/dashboard/agents'
import {
  allowancesLine,
  allowancesOf,
  planLine,
  planOf,
} from '@yaks/billing/plan-rows'
import type { AppsView } from '@yaks/dashboard/space-apps-view'
import { chatPath, managePath, talkPath } from '@yaks/platform/routes'
import { paneUrl } from '@yaks/friends/friends-pane'
import { pageSheet, sidecarScript } from '@yaks/identity/skins'
import {
  binnedOf,
  domainOffers,
  domainsOf,
  domainSuggestions,
  settingsEid as spaceEid,
  settingsOf as spaceOf,
  spaceDomains,
  spacePagesWords,
  spaceSettings,
  spaceTrash,
  suggestionsOf,
} from '@yaks/dashboard/space-pages'
import {
  actedOf,
  connectionsPage,
  connectionsWords,
  pageOf,
} from '@yaks/connections/connections-page'
import {
  matchesOf,
  matchesPage,
  matchesRow,
} from '@yaks/operator/operator-matches'
import { ALL } from '@yaks/dashboard/updates-across'
import { sessionRow } from '@yaks/identity/browser-session-rows'
import { referralEid } from '@yaks/member/referral'
import { client } from '@yaks/client'
import { loadVocab } from '@yaks/vocab'
import { installPair, made, type Pair } from '../../packages/workerd/testing.ts'
import { parseHTML } from 'linkedom'
import { PAGE } from '@yaks/ui/navigate'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'
import { manage } from './manage.ts'
import { within } from '@yaks/workerd/defects'
import { pageGraph, WHO } from './reach-door.ts'
import { stamp } from '@yaks/workerd/worker-version'
import { SEAT, seated, seatOf } from './build-door.ts'
import { blockers } from '@yaks/connections/blockers'
import {
  connector,
  endpoint,
  kernel,
  meta,
  onPlus,
  pressPeople,
  seed,
  services,
  signIn,
  unique,
} from './probe.ts'
import {
  admitted,
  admittedOf,
  holders,
  holdersOf,
  INVITABLE,
  invitable,
  invitableOf,
  type PeopleAct,
} from '@yaks/member/people-rows'

let k = await kernel()
let ada = await seed(k, [{ slug: 'adas', apps: ['notes', 'lists'] }])
let bea = await signIn(k)

type Tab = { cookie: string; person: string }
let door = (
  who: Tab,
  path: string,
  init: RequestInit = {},
) =>
  k.at(k.host, `${REACH}${path}`, {
    ...init,
    headers: {
      cookie: who.cookie,
      [TAB_PERSON]: who.person,
      'content-type': 'application/json',
      ...init.headers,
    },
  })
let query = async (who: Tab, q: string) => {
  let res = await door(who, `/query?q=${encodeURIComponent(q)}`)
  equal(res.status, 200, await res.clone().text())
  return (await res.json() as Bundle[]).map((b) => b.doc)
}

test('a tab reads and writes across its person’s stores, and only theirs', async () => {
  let eid = crypto.randomUUID()
  let wrote = await door(ada, '/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid },
      doc: { title: 'Soup' },
      $app: 'adas/notes',
    }]),
  })
  equal(wrote.status, 200, await wrote.clone().text())
  equal(await query(ada, `.entity.eid=${eid}`), [{ title: 'Soup' }])
  equal(await query(bea, `.entity.eid=${eid}`), [])
})

test('a tab drawn for someone else, or nobody signed in, is told to sign in again', async () => {
  let other = await door({ ...ada, person: bea.person }, '/query?q=.doc')
  equal(other.status, 401)
  let nobody = await k.at(k.host, `${REACH}/query?q=.doc`)
  equal(nobody.status, 401)
})

// A write to the door as `who`'s tab: its answer and status.
let wrote = async (who: Tab, bundles: unknown[]) => {
  let res = await door(who, '/apply', {
    method: 'POST',
    body: JSON.stringify(bundles),
  })
  return { status: res.status, body: await res.json() }
}
let rowsOf = async (who: Tab, q: string) =>
  await (await door(who, `/query?q=${encodeURIComponent(q)}`))
    .json() as Bundle[]

let [removed, remover] = await Promise.all([signIn(k), signIn(k)])

test('a friend who removes you from their tab leaves the friends list, and adding them sends a new request', async () => {
  let [me] = await rowsOf(ada, ACCOUNT)
  equal(accountOf([me])?.hidden, false)
  equal(me.entity.eid, accountEid(ada.person))
  equal(await rowsOf(removed, FRIENDS), [])
  let yes = { decided: { verdict: 'approved' } }
  await k.dir.stamp({
    entities: [
      friendSide(removed.person, remover.person, yes),
      friendSide(remover.person, removed.person, yes),
    ],
  })
  equal(friendsOf(await rowsOf(removed, FRIENDS)).map((f) => f.person), [
    remover.person,
  ])
  let words = 'See you at lunch'
  let send = () =>
    wrote(remover, [{
      entity: { eid: crypto.randomUUID() },
      friendMessage: { to: removed.person, words },
    }])
  equal((await send()).status, 200)
  let gone = await wrote(remover, [{
    entity: { eid: crypto.randomUUID() },
    friendRemove: { person: removed.person },
  }])
  equal(gone.status, 200, JSON.stringify(gone.body))
  equal(friendsOf(gone.body as Bundle[]), [])
  equal(friendsOf(await rowsOf(removed, FRIENDS)), [])
  equal(friendsOf(await rowsOf(remover, FRIENDS)), [])
  for (let who of [removed, remover]) {
    equal(messagesOf(await rowsOf(who, FRIEND_MESSAGES)).map((m) => m.words), [
      words,
    ])
  }
  equal(await rowsOf(bea, FRIEND_MESSAGES), [])
  equal((await send()).status, 400)
  let removedSpace = (await k.dir.own(removed.person)).eid
  let history = spaceUpdates(
    await rowsOf(removed, updateOffers(removedSpace)),
    removedSpace,
  )
  equal(history.map((u) => [u.words, u.message?.readOnly]), [[words, true]])
  let asked = await wrote(removed, [{
    entity: { eid: crypto.randomUUID() },
    friendAsk: { email: remover.email },
  }])
  equal(asked.status, 200, JSON.stringify(asked.body))
  equal(
    friendsOf(await rowsOf(removed, FRIENDS)).map((f) => [f.person, f.asking]),
    [[remover.person, true]],
  )
  let own = (await k.dir.own(remover.person)).eid
  equal(
    spaceUpdates(await rowsOf(remover, updateOffers(own)), own)
      .map((u) => u.friend?.person),
    [removed.person],
  )
  await connector(k, remover.cookie).tool('friend_add', {
    person: removed.person,
  })
  equal(
    friendsOf(await rowsOf(removed, FRIENDS)).map((f) => [f.person, f.asking]),
    [[remover.person, undefined]],
  )
})

test('a friend asked from a tab is on its friends line at once, pending until they say yes', async () => {
  let di = await signIn(k)
  let email = `${crypto.randomUUID()}@${k.host}`
  let asked = await signIn(k, email)
  let { status, body } = await wrote(di, [{
    entity: { eid: crypto.randomUUID() },
    friendAsk: { email },
  }])
  equal(status, 200)
  let pending = [{ person: asked.person, asking: true as const }]
  let shown = (rows: Bundle[]) =>
    friendsOf(rows).map((f) => ({ person: f.person, asking: f.asking }))
  equal(shown(body as Bundle[]), pending)
  equal(shown(await rowsOf(di, FRIENDS)), pending)
  await k.dir.stamp({
    entities: [
      friendSide(asked.person, di.person, { decided: { verdict: 'approved' } }),
    ],
  })
  equal(shown(await rowsOf(di, FRIENDS)), [{
    person: asked.person,
    asking: undefined,
  }])
})

// The Operator of the space `space` tells `to` of something, in their
// Updates.
let tellIn = (space: string, to: string) =>
  posted(k, space, { to, words: 'An update' })

test('a tab reads its person’s Updates in a space: a friend’s request from the directory, and the Operator’s, in nobody else’s', async () => {
  let cy = await signIn(k)
  let own = (await k.dir.seated(ada.person)).find((s) => s.own)!.space.eid
  let offered = async (who: Tab) =>
    spaceUpdates(await rowsOf(who, updateOffers(own)), own)
      .map((u) => u.friend?.person)
  equal(await offered(ada), [])
  // Cy asks Ada: their side is yes, Ada's not yet written.
  await k.dir.stamp({
    entities: [
      friendSide(cy.person, ada.person, { decided: { verdict: 'approved' } }),
    ],
  })
  equal(await offered(ada), [cy.person])
  equal(await offered(bea), [], 'a space they hold no seat in')
  await tellIn(own, ada.person)
  let told = spaceUpdates(await rowsOf(ada, updateCards(own)), own)
  equal(told.map((u) => u.words), ['An update'])
  equal(await rowsOf(bea, updateCards(own)), [])
  await k.dir.stamp({
    entities: [{
      entity: { eid: friendSide(cy.person, ada.person).entity.eid },
      $delete: true,
    }],
  })
})

test('a tab writes its person’s draft to their space’s Operator, and to no space they do not write in', async () => {
  let own = (await k.dir.seated(ada.person)).find((s) => s.own)!.space.eid
  let typed = (who: Tab) =>
    draftRows(own, [{
      entity: { eid: draftEid(who.person, 'operator') },
      draft: { by: who.person, place: 'operator', text: 'Remind me' },
      typed: { over: '' },
    }])
  let mine = await wrote(ada, typed(ada))
  equal(mine.status, 200, JSON.stringify(mine.body))
  equal(
    (mine.body as Bundle[]).map((b) => [
      (b.draft as { text: string }).text,
      b.operatorDraft,
    ]),
    [['Remind me', undefined]],
  )
  equal((await wrote(bea, typed(bea))).status, 403)
})

test('a tab renames its space’s Operator and picks its voice through the door, as offered, and in no space it does not write in', async () => {
  let own = (await k.dir.seated(ada.person)).find((s) => s.own)!.space.eid
  let set = (who: Tab, settings: Record<string, string>) =>
    wrote(who, [{
      entity: { eid: settingsEid(own) },
      operatorSettings: { space: own, ...settings },
    }])
  let named = await set(ada, { name: 'Caleb' })
  equal(named.status, 200, JSON.stringify(named.body))
  equal(settingsOf(named.body)?.name, 'Caleb')
  equal(settingsOf(await rowsOf(ada, operatorSettings(own)))?.name, 'Caleb')
  let unheard = await set(ada, { voice: 'nobody' })
  equal(
    [
      unheard.status,
      JSON.stringify(unheard.body).includes('Pick one of the voices listed.'),
    ],
    [400, true],
  )
  equal((await set(bea, { name: 'Mallory' })).status, 403)
  equal(await rowsOf(bea, operatorSettings(own)), [])
})

test('a tab reads its space’s Matches and picks through the door, and in no space it does not write in', async () => {
  let own = (await k.dir.seated(ada.person)).find((s) => s.own)!.space.eid
  equal(await rowsOf(ada, matchesPage(own)), [
    matchesRow(own, '', { rounds: [] }),
  ])
  equal(matchesOf(await rowsOf(bea, matchesPage(own))), undefined)
  let pick = (who: Tab) =>
    wrote(who, [{
      entity: { eid: crypto.randomUUID() },
      pickMatch: { space: own, round: 'covers', pair: 1, chose: 'first' },
    }])
  let none = await pick(ada)
  equal([none.status, none.body.message], [400, 'no round is named covers'])
  equal((await pick(bea)).status, 403)
})

test('a tab reads its space’s visits, which no store holds, and none of a space it does not write in', async () => {
  let adas = (await k.dir.seated(ada.person))
    .find((s) => s.space.slug == 'adas')!.space.eid
  // This platform has no analytics token: the page says it cannot count.
  equal(await rowsOf(ada, visitCounts(adas)), countRows(adas, null))
  equal(await rowsOf(ada, dayVisits(adas)), dayRows(adas, null))
  equal(await rowsOf(bea, visitCounts(adas)), [])
  equal(await rowsOf(bea, dayVisits(adas)), [])
})

test('a tab reads what an app it may open is made of, and nothing of one it may not', async () => {
  let space =
    (await k.dir.seated(ada.person)).find((s) => s.space.slug == 'adas')!
      .space
  let notes = (await k.dir.apps(space)).find((a) => a.slug == 'notes')!
  let line = appMaking(notes.eid)
  let made = makingOf(await rowsOf(ada, line), notes.eid)
  // The seeded page is the draft's one page, so its link is shown.
  equal([made?.made.kinds, made?.steps], [[], []])
  ok(made?.draft?.startsWith('https://adas.yaks.app/notes/~'))
  equal(await rowsOf(bea, line), [])
  equal(await rowsOf(ada, appMaking(crypto.randomUUID())), [])
})

test('a tab reads and changes its space’s Settings, Trash and Domains through the door, and a stranger nothing', async () => {
  let space = ada.eids.adas
  let now = async (who: Tab) => spaceOf(await rowsOf(who, spaceSettings(space)))
  equal((await now(ada))?.slug, 'adas')
  equal(await rowsOf(bea, spaceSettings(space)), [])
  let set = (who: Tab, change: Record<string, unknown>) =>
    wrote(who, [{
      entity: { eid: spaceEid(space) },
      spaceSettings: { space, ...change },
    }])
  let renamed = await set(ada, { title: 'Ada’s place', home: 'notes' })
  equal(renamed.status, 200, JSON.stringify(renamed.body))
  equal(
    [spaceOf(renamed.body)?.title, spaceOf(renamed.body)?.home],
    ['Ada’s place', 'notes'],
  )
  equal((await now(ada))?.home, 'notes')
  equal((await set(bea, { title: 'Mallory' })).status, 403)
  // An app in the trash comes back, saying where.
  await connector(k, ada.cookie).answer('app_delete', {
    space: 'adas',
    app: 'lists',
  })
  let binned = binnedOf(await rowsOf(ada, spaceTrash(space)))
  equal(binned.map((b) => [b.kind, b.name]), [['app', 'lists']])
  equal(await rowsOf(bea, spaceTrash(space)), [])
  let back = await wrote(ada, [{
    entity: { eid: crypto.randomUUID() },
    restoreBinned: { space, item: binned[0].item },
  }])
  equal(back.status, 200, JSON.stringify(back.body))
  equal(back.body[0].restoreBinned.said, 'Restored at /lists/.')
  equal(binnedOf(await rowsOf(ada, spaceTrash(space))), [])
  let gone = await wrote(ada, [{
    entity: { eid: crypto.randomUUID() },
    restoreBinned: { space, item: binned[0].item },
  }])
  equal(gone.status, 404, JSON.stringify(gone.body))
  // No domains yet, and a domain this space does not hold is refused.
  equal(await rowsOf(ada, spaceDomains(space)), [])
  let pointed = await wrote(ada, [{
    entity: { eid: crypto.randomUUID() },
    pointDomain: { space, name: 'nowhere.test', destination: '' },
  }])
  equal(
    [pointed.status, pointed.body.message],
    [400, 'The domain does not belong to the selected space.'],
  )
})

test('a tab attaches a domain its person already owns, lists the records to add, and sees it serve on the next load', async () => {
  let slug = unique('oaks')
  let oak = await seed(k, [{ slug, apps: ['recipes'] }])
  let space = oak.eids[slug]
  let recipes = oak.eids[`${slug}/recipes`]
  let host = `shop.${unique('oakmeadow')}.com`
  let act = (word: string, fields: Record<string, string>) =>
    wrote(oak, [{
      entity: { eid: crypto.randomUUID() },
      [word]: { space, ...fields },
    }])
  // Without the Plus plan, nothing is attached, and the page says why.
  let free = await act('attachDomain', { name: host, destination: recipes })
  equal(free.status, 400, JSON.stringify(free.body))
  equal(domainsOf(await rowsOf(oak, spaceDomains(space))), [])
  await onPlus(k, space)
  let ours = await act('attachDomain', { name: `${slug}.yaks.app` })
  equal(ours.status, 400, JSON.stringify(ours.body))
  let done = await act('attachDomain', {
    name: ` ${host.toUpperCase()} `,
    destination: recipes,
  })
  equal(done.status, 200, JSON.stringify(done.body))
  equal(
    done.body[0].attachDomain.said,
    `${host} is attached. Its DNS records are under Set it up myself, on its row in Your domains.`,
  )
  let [listed] = domainsOf(done.body)
  let challenge = k.cloudflare.hostname(host).ownership_verification!
  equal([listed.name, listed.destination, listed.stage], [
    host,
    recipes,
    'pending',
  ])
  equal(
    listed.records?.slice(0, 2).map((
      r,
    ) => [r.type, r.name, r.value, !!r.arrived]),
    [
      ['CNAME', host, 'origin.saas.yaks.app', true],
      ['TXT', challenge.name, challenge.value, false],
    ],
  )
  // Its TXT record arrives. The check a tab drawn earlier still sends on a
  // timer looks at nothing; loading the page looks.
  k.dns.txt(challenge.name, challenge.value)
  let checked = await act('checkDomain', {})
  equal([checked.status, checked.body], [200, []])
  let kept = (await k.dir.hosts({ eid: space })).find((h) => h.name == host)!
  equal(kept.stage, 'pending')
  let [now] = domainsOf(await rowsOf(oak, spaceDomains(space)))
  // Serving, its web records are done with; its mail's stay until they arrive.
  equal(now.stage, 'active')
  equal(
    now.records?.filter((r) =>
      r.value == 'origin.saas.yaks.app' || r.value == challenge.value
    ) ?? [],
    [],
  )
  // A bare name is asked for no record: the page says the one thing its owner
  // does.
  let bare = `${unique('oakfield')}.com`
  let plain = await act('attachDomain', { name: bare })
  equal(
    plain.body[0].attachDomain.said,
    `${bare} is attached. ${pendingRecords()}`,
  )
  let shown = domainsOf(plain.body).find((d) => d.name == bare)!
  equal([shown.status, shown.records], [pendingRecords(), undefined])
})

test('a removed domain leaves the domains for the trash, and Restore brings it back with its destination', async () => {
  let slug = unique('elms')
  let elm = await seed(k, [{ slug, apps: [] }])
  let space = elm.eids[slug]
  await onPlus(k, space)
  let bare = `${unique('elmgrove')}.com`
  let www = `www.${bare}`
  let agent = connector(k, elm.cookie)
  await agent.tool('domain_attach', { space: slug, hostname: www })
  await agent.tool('domain_attach', { space: slug, hostname: bare, to: www })
  let named = async () =>
    domainsOf(await rowsOf(elm, spaceDomains(space))).map((d) => d.name)
  let trash = async () => binnedOf(await rowsOf(elm, spaceTrash(space)))
  let restore = (item: string) =>
    wrote(elm, [{
      entity: { eid: crypto.randomUUID() },
      restoreBinned: { space, item },
    }])
  for (let hostname of [bare, www]) {
    await agent.tool('domain_detach', { space: slug, hostname })
  }
  equal(await named(), [])
  let binned = await trash()
  equal(binned.map((b) => [b.kind, b.name]), [['domain', bare], [
    'domain',
    www,
  ]])
  // The side counts them beside Trash.
  let side = await (await k.at('yaks.app', `/manage/${slug}/trash`, {
    headers: { cookie: elm.cookie },
  })).text()
  let { document } = parseHTML(side)
  let link = [...document.querySelectorAll(`a[href$="/manage/${slug}/trash"]`)]
  equal(link.some((a) => /Trash\s*2/.test(a.textContent ?? '')), true)
  let item = (name: string) => binned.find((b) => b.name == name)!.item
  // What it redirects to comes back first.
  equal(
    (await restore(item(bare))).body.message,
    `Restore ${www} first. ${bare} is set to open it.`,
  )
  for (let name of [www, bare]) {
    let back = await restore(item(name))
    equal(back.status, 200, JSON.stringify(back.body))
  }
  equal(await trash(), [])
  let [listed] = domainsOf(await rowsOf(elm, spaceDomains(space)))
  equal([listed.name, listed.status], [bare, pendingRecords(www)])
})

test('a tab reads the domains suggested for its space, and a stranger nothing', async () => {
  let space = ada.eids.adas
  let suggested = suggestionsOf(await rowsOf(ada, domainSuggestions(space)))
  equal(Array.isArray(suggested?.found), true, JSON.stringify(suggested))
  equal(await rowsOf(bea, domainSuggestions(space)), [])
})

test('a tab’s domain search is answered once, by the registrar, with what it came to', async () => {
  let [found] = await rowsOf(ada, domainOffers('oak meadow'))
  equal(
    (found.domainSearch as { query: string; error?: string }).query,
    'oak meadow',
  )
})

test('a tab chooses how its person is told things away from the page', async () => {
  let chose = await wrote(ada, [{
    entity: { eid: alertingEid(ada.person) },
    alerting: { channel: 'updates' },
  }])
  equal(chose.status, 200, JSON.stringify(chose.body))
  equal(alertingOf(chose.body), {
    channel: 'updates',
    by: 'updates',
    browsers: 0,
    subscriptions: [],
  })
  equal(alertingOf(await rowsOf(ada, ALERTING))?.channel, 'updates')
  equal(alertingOf(await rowsOf(bea, ALERTING))?.channel, null)
})

test('a tab reads its space’s plan and month, and only its owner acts on them', async () => {
  let own = (await k.dir.seated(ada.person))
    .find((s) => s.space.slug == 'adas')!.space
  let plan = planOf(await rowsOf(ada, planLine(own.eid)))
  equal([plan?.tier, plan?.known], ['free', false])
  let month = allowancesOf(await rowsOf(ada, allowancesLine(own.eid)))
  equal(month?.limits.apps?.used, 2)
  for (let line of [planLine(own.eid), allowancesLine(own.eid)]) {
    equal(await rowsOf(bea, line), [], line)
  }
  let act = (who: Tab, comp: Record<string, unknown>) =>
    wrote(who, [{ entity: { eid: crypto.randomUUID() }, ...comp }])
  // A seller account connected, and disconnected from its page.
  await k.dir.stamp({
    entities: [{
      entity: { eid: own.eid },
      seller: { via: 'stripe', account: 'acct_ada', ready: true },
    }],
  })
  equal((await act(bea, { sellStop: { space: own.eid } })).status, 403)
  equal((await act(ada, { sellStop: { space: own.eid } })).status, 200)
  equal((await k.dir.space(own.slug))?.seller, null)
  // What the free plan cannot do is refused in words the page says.
  let capped = await act(ada, { overageCap: { space: own.eid, cap: 25 } })
  equal(
    [capped.status, capped.body.message],
    [400, 'Use past the plan comes with the Plus plan or the Pro plan.'],
  )
  let left = await act(ada, {
    leave: { space: own.eid, door: 'portal' },
  })
  equal(
    [left.status, left.body.message],
    [400, 'The paid tier is not switched on here.'],
  )
})

test('a tab reads its space’s Connections and presses its buttons through the door, its owner or the platform admin alone', async () => {
  let own = (await k.dir.seated(ada.person)).find((s) => s.own)!.space.eid
  let line = connectionsPage(own, '')
  let [row] = await rowsOf(ada, line)
  equal(pageOf([row])?.list, [])
  equal(await rowsOf(bea, line), [])
  let press = (who: Tab, form: Record<string, string>) =>
    wrote(who, [{
      entity: { eid: crypto.randomUUID() },
      connectionAct: { space: own, page: '/manage/adas/connections', form },
    }])
  let weather = crypto.randomUUID()
  await meta(k).apply([{
    entity: { eid: weather },
    connection: { owner: own, integration: 'weather' },
    why: { does: 'Shows the forecast.' },
  }])
  equal(
    pageOf(await rowsOf(ada, line))?.list.map((c) => [c.eid, c.held]),
    [[weather, false]],
  )
  let ended = await press(ada, { do: 'disconnect', connection: weather })
  equal(ended.status, 200, JSON.stringify(ended.body))
  equal(actedOf(ended.body), { say: 'Disconnected.' })
  equal(pageOf(ended.body)?.list, [])
  let gone = await press(ada, {
    do: 'disconnect',
    connection: crypto.randomUUID(),
  })
  equal([gone.status, gone.body.message], [
    400,
    'The requested connection is no longer available in the space.',
  ])
  equal((await press(bea, { do: 'disconnect' })).status, 403)
  // The platform admin reads and presses it as its owner, with no seat in
  // the space (T-6877).
  let admin = { cookie: k.owner.cookie, person: k.owner.person }
  let rain = crypto.randomUUID()
  await meta(k).apply([{
    entity: { eid: rain },
    connection: { owner: own, integration: 'rain' },
    why: { does: 'Shows the forecast.' },
  }])
  equal(pageOf(await rowsOf(admin, line))?.list.map((c) => c.eid), [rain])
  let pressed = await press(admin, { do: 'disconnect', connection: rain })
  equal(actedOf(pressed.body), { say: 'Disconnected.' })
})

test('a skin follows its person between Profile, the workspace and an app', async () => {
  await connector(k, ada.cookie).tool('app_deploy', {
    space: 'adas',
    app: 'lists',
  })
  let frame = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }
  let page = async (path: string, host = 'adas.yaks.app', headers = {}) => {
    let response = await k.at(host, path, {
      headers: { cookie: ada.cookie, ...headers },
    })
    let { document } = parseHTML(await response.text())
    return { document, preload: response.headers.get('link') }
  }
  let chosen = async (who: Tab) => accountOf(await rowsOf(who, ACCOUNT))?.skin
  let change = async (skin: string) => {
    let answer = await wrote(ada, [{
      entity: { eid: accountEid(ada.person) },
      account: { skin },
    }])
    equal(accountOf(answer.body)?.skin, skin)
    equal(await chosen(ada), skin)
    let app = await page('/lists/')
    equal(
      app.document.querySelector<HTMLElement>('[data-yak-sidecar]')?.dataset
        .yakSidecar,
      sidecarScript(skin),
    )
    let profile = await page(managePath('profile'), k.host)
    let editor = await page('/lists/_web/data')
    let friends = new URL(
      paneUrl(`https://${k.host}`, 'https://adas.yaks.app'),
    )
    let opening = await k.at('adas.yaks.app', '/lists/api/operator/panel', {
      headers: { cookie: ada.cookie, ...frame },
      redirect: 'manual',
    })
    let panel = new URL(opening.headers.get('location')!)
    let tabs = await Promise.all([
      page(chatPath('adas'), k.host),
      page(talkPath('dashboard', 'adas'), k.host),
      page(managePath('settings', 'adas'), k.host),
      page(talkPath('updates', 'adas'), k.host),
      page(talkPath('updates'), k.host),
      page(friends.pathname + friends.search, k.host, frame),
      page(panel.pathname + panel.search, panel.host, frame),
    ])
    for (let { document, preload } of [profile, editor, ...tabs]) {
      let styles = [...document.querySelectorAll('link[rel=stylesheet]')]
        .map((link) => link.getAttribute('href')!)
      equal(styles.map((url) => url.split('/').at(-1)), [pageSheet(skin)])
      equal(preload, `<${styles[0]}>; rel=preload; as=style`)
    }
  }
  equal(await chosen(ada), 'clover')
  await change('pencil')
  equal(await chosen(bea), 'clover')
  await change('clover')
})

test('a tab writes its person’s account, messages and asks through the door, and only theirs', async () => {
  let hidden = await wrote(ada, [{
    entity: { eid: accountEid(ada.person) },
    account: { hidden: true },
  }])
  equal(hidden.status, 200, JSON.stringify(hidden.body))
  equal(accountOf(hidden.body)?.hidden, true)
  equal(accountOf(await rowsOf(ada, ACCOUNT))?.hidden, true)
  await wrote(ada, [{
    entity: { eid: accountEid(ada.person) },
    account: { hidden: false },
  }])

  let theirs = await wrote(ada, [{
    entity: { eid: accountEid(bea.person) },
    account: { name: 'Mallory' },
  }])
  equal(theirs.status, 403)

  let unknown = await wrote(ada, [{
    entity: { eid: crypto.randomUUID() },
    friendAsk: { email: 'nobody-here@example.com' },
  }])
  equal(
    unknown.status >= 400 && unknown.status < 500,
    true,
    JSON.stringify(unknown.body),
  )

  let stranger = await wrote(ada, [{
    entity: { eid: crypto.randomUUID() },
    friendMessage: { to: bea.person, words: 'Hello' },
  }])
  equal(
    stranger.status >= 400 && stranger.status < 500,
    true,
    JSON.stringify(stranger.body),
  )
})

test('a tab opens first only a space its person owns, and signs out only their browsers', async () => {
  let owned = async (who: Tab) =>
    pickedOf(await rowsOf(who, SIDE_SPACES)).filter((s) => s.owner)
  let first = async (who: Tab) => (await owned(who)).find((s) => s.own)?.slug
  let open = (slug: string) =>
    wrote(ada, [{
      entity: { eid: accountEid(ada.person) },
      account: { first: slug },
    }])
  let was = await first(ada)
  equal((await open((await first(bea))!)).status, 200)
  equal(await first(ada), was)
  let other = (await owned(ada)).find((s) => !s.own)!.slug
  equal((await open(other)).status, 200)
  equal(await first(ada), other)
  await open(was!)

  let again = await signIn(k, ada.email)
  let tab = { cookie: again.cookie, person: ada.person }
  let browsers = async (who: Tab) =>
    signedInOf(await rowsOf(who, SIGNED_IN)).map((b) => b.eid)
  let theirs = (await browsers(bea))[0]
  let mine = await browsers(ada)
  let out = (session: string) =>
    wrote(ada, [{
      entity: { eid: crypto.randomUUID() },
      signOut: { session },
    }])
  equal((await out(theirs)).status, 200)
  equal(await browsers(bea), [theirs])
  equal(mine.length, 2)
  // One of her two browsers, whichever: it is off the list, and signed out.
  let gone = mine[1]
  equal((await out(gone)).status, 200)
  equal((await browsers(ada)).includes(gone), false)
  equal(
    [
      (await door(ada, '/query?q=.doc')).status,
      (await door(tab, '/query?q=.doc')).status,
    ]
      .filter((s) => s == 401).length,
    1,
  )
})

// Ada pressing a button of her People page in `slug`: the act, answered
// with what it came to, or refused.
let pressIn = (who: Tab, slug: string, act: PeopleAct, args = {}) =>
  pressPeople(k, who, slug, act, args)

test('a tab reads who is in a space its person owns, and invites and takes people off through the door, in no space they do not own', async () => {
  let adas = (await k.dir.space('adas'))!
  let people = async (who: Tab) =>
    holdersOf(await rowsOf(who, holders(adas.eid)))
      .map((p) => `${p.email} ${p.held} ${p.role}`)
  equal(await people(ada), [`${ada.email} seat owner`])
  equal(await people(bea), [])
  equal(await rowsOf(bea, admitted(adas.eid)), [])

  let cy = await signIn(k)
  equal(await pressIn(ada, 'adas', 'memberAdd', { email: cy.email }), {
    status: 200,
    said: 'Invitation sent.',
  })
  equal(await people(ada), [
    `${ada.email} seat owner`,
    `${cy.email} invite editor`,
  ])
  let invite = holdersOf(await rowsOf(ada, holders(adas.eid)))[1].place
  equal(
    await pressIn(ada, 'adas', 'inviteAgain', { invite }),
    { status: 200, said: 'Sent again.' },
  )
  // Bea owns nothing here: she invites no one, and takes no one off.
  equal(
    (await pressIn(bea, 'adas', 'memberAdd', { email: bea.email })).status,
    403,
  )
  equal(
    (await pressIn(bea, 'adas', 'memberRemove', { email: cy.email })).status,
    403,
  )
  equal(
    await pressIn(ada, 'adas', 'memberRemove', { email: cy.email }),
    { status: 200, said: 'Removed.' },
  )
  equal(await people(ada), [`${ada.email} seat owner`])

  // Her own space's Operator let in to work here, and taken back out.
  let own = await k.dir.own(ada.person)
  let operators = async () =>
    admittedOf(await rowsOf(ada, admitted(adas.eid)))
      .map((o) => `${o.slug} ${o.role}`)
  await connector(k, ada.cookie).tool('operator_admit', {
    space: 'adas',
    operator: own.slug,
    role: 'viewer',
  })
  equal(await operators(), [`${own.slug} viewer`])
  equal(
    await pressIn(ada, 'adas', 'operatorOut', { operator: own.eid }),
    { status: 200, said: 'Removed.' },
  )
  equal(await operators(), [])
  equal(await rowsOf(ada, INVITABLE), [])
})

test('People offers members of other owned spaces only to the destination owner', async () => {
  let cy = await signIn(k)
  let adas = (await k.dir.space('adas'))!
  let other = await k.dir.own(ada.person)
  let borrowed = await k.dir.own(bea.person)
  let seat = crypto.randomUUID()
  let visiting = crypto.randomUUID()
  await k.dir.apply({
    entities: [{
      entity: { eid: seat },
      member: { space: other.eid, person: cy.person, role: 'viewer' },
    }, {
      entity: { eid: visiting },
      member: { space: borrowed.eid, person: ada.person, role: 'editor' },
    }],
  })
  try {
    let choices = (who: Tab, space: string) =>
      rowsOf(who, invitable(space)).then(invitableOf)
    let own = await k.dir.own(cy.person)
    let recipient = (await choices(ada, adas.eid)).find((p) =>
      p.person == cy.person
    )
    equal([recipient?.email, recipient?.handle], [cy.email, own.slug])
    equal(
      (await choices(ada, other.eid)).some((p) => p.person == cy.person),
      false,
    )
    equal(
      (await choices(ada, adas.eid)).some((p) => p.person == bea.person),
      false,
    )
    equal(await choices(bea, adas.eid), [])
    equal(await choices(ada, borrowed.eid), [])
  } finally {
    await k.dir.apply({
      entities: [seat, visiting].map((eid) => ({
        entity: { eid },
        $delete: true,
      })),
    })
  }
})

test('a plain People form writes through the same acts as the page graph', async () => {
  let cy = await signIn(k)
  let adas = (await k.dir.space('adas'))!
  let post = (body: Record<string, string>) =>
    k.at(k.host, '/manage/adas/people', {
      method: 'POST',
      headers: { cookie: ada.cookie, origin: `https://${k.host}` },
      body: new URLSearchParams(body),
    })
  let bad = await post({ invite: ada.email, note: 'Keep this note' })
  let refused = await bad.text()
  equal(refused.includes('Keep this note'), true)
  equal(refused.includes('No apps at this address'), false)
  let sent = await post({ invite: cy.email, role: 'viewer' })
  equal(sent.status, 303)
  equal((await k.dir.invite(adas.eid, cy.person))?.role, 'viewer')
  equal((await post({ remove: cy.email })).status, 303)
  equal(await k.dir.invite(adas.eid, cy.person), null)
})

test('an Updates page loads the scripts that take its card actions and draw its cards again, with the rows it was drawn from', async () => {
  let own = await k.dir.own(bea.person)
  await tellIn(own.eid, bea.person)
  let page = await k.at(k.host, `/${own.slug}/updates`, {
    headers: { cookie: bea.cookie },
  })
  let html = await page.text()
  let { document } = parseHTML(html)
  let scripts = [...document.querySelectorAll('script[src]')]
    .map((s) => s.getAttribute('src')!)
  equal(
    ['_inbox-actions', '_updates'].map((name) =>
      scripts.some((src) => src.includes(`/${name}.`))
    ),
    [true, true],
  )
  let view = document.querySelector<HTMLElement>('[data-view=updates]')!
  equal(JSON.parse(view.dataset.updatesView!).person, bea.person)
  let drawn = JSON.parse(
    view.querySelector('script[data-page-graph]')!.textContent!,
  ) as { person: string; rows: Bundle[] }
  equal(drawn.person, bea.person)
  equal(
    spaceUpdates(drawn.rows, own.eid).map((u) => u.eid),
    [...view.querySelectorAll<HTMLElement>('[data-key]')].map((c) =>
      c.dataset.key
    ),
  )
  equal(view.querySelectorAll('[data-key]').length, 1)

  // Every space's Updates together are the same view, across her seats.
  let all = parseHTML(
    await (await k.at(k.host, ALL, { headers: { cookie: bea.cookie } })).text(),
  ).document.querySelector<HTMLElement>('[data-view=updates]')!
  let across = JSON.parse(all.dataset.updatesView!) as UpdatesView
  equal([across.back, across.spaces.map((s) => s.eid)], [ALL, [own.eid]])
  equal(all.querySelectorAll('[data-key] .Update_Where').length, 1)
})

// Connect only the transport that the in-process platform lacks, including
// how the runtime dispatches frames on a hibernatable Durable Object socket.
let linked = (
  { 0: client, 1: server }: Pair,
  message = (data: string) => server.emit('message', data),
  close = () => server.emit('close'),
) => {
  client.send = (data) => message(data)
  server.send = (data) => client.emit('message', data)
  // The code and reason reach the other half, as the runtime carries them.
  let end = (code?: number, reason?: string) => {
    if (client.readyState == 3) return
    client.readyState = 3
    close()
    client.emit('close', { code, reason })
  }
  server.close = end
  return Object.assign(client, { close: end })
}

test('a Builder settings subscription supplies its voice choices', async () => {
  await using runtime = platform()
  let { space } = await seeded(runtime.env)
  let builder = runtime.builder(space.eid)
  let undo = installPair()
  try {
    let response = await builder.fetch(
      new Request('https://builder/api/waiting/ws', {
        headers: {
          upgrade: 'websocket',
          ...seated(space, { person: ADA, role: 'owner' }),
        },
      }),
    )
    equal(response.status, 101)
    let pair = made.at(-1)!
    let ws = linked(
      pair,
      (data) => runtime.hold(builder.webSocketMessage(pair[1], data)),
      () => runtime.hold(builder.webSocketClose(pair[1])),
    )
    try {
      let read = Promise.withResolvers<Bundle[]>()
      ws.addEventListener('message', ({ data }) => {
        let frame = JSON.parse(String(data)) as Frame
        if (frame.id == 'settings' && frame.bundles) {
          read.resolve(frame.bundles)
        }
      })
      ws.send(
        JSON.stringify({
          subscribe: operatorSettings(space.eid),
          id: 'settings',
        }),
      )
      ok(settingsOf(await read.promise)?.offer?.voices.length)
    } finally {
      ws.close()
    }
  } finally {
    undo()
  }
})

test('a tab’s socket is held by its person’s object, for whom its session says, whatever else the browser says', async () => {
  await using runtime = platform()
  let { env } = runtime
  await seeded(env)
  let held: [string, unknown][] = []
  let graphs = env.PAGE_GRAPH
  env.PAGE_GRAPH = {
    idFromName: graphs.idFromName,
    get: (id) => ({
      fetch: (req) => {
        let who = JSON.parse(decodeURIComponent(req.headers.get(WHO)!))
        held.push([String(id), who.person])
        return graphs.get(id).fetch(req)
      },
    }),
  }
  let undo = installPair()
  try {
    let upgrade = (headers: Record<string, string>) =>
      new Request(`https://yaks.app${REACH}/ws`, {
        headers: { upgrade: 'websocket', ...headers },
      })
    let claimed = encodeURIComponent(JSON.stringify({ person: 'mallory' }))
    let res = await manage(
      upgrade({
        cookie: await as(ADA),
        [WHO]: claimed,
        'x-yak-person': 'mallory',
      }),
      env,
    )
    equal(res.status, 101)
    equal(held, [[ADA, ADA]])
    let unsigned = await pageGraph(env).fetch(upgrade({ [WHO]: '' }))
    equal(unsigned.status, 401)
  } finally {
    undo()
  }
})

test('a tab’s socket is held by code no older than the kernel that takes it', async () => {
  await using runtime = platform()
  await seeded(runtime.env)
  let old = { id: 'old', timestamp: '2026-12-01T00:00:00Z' }
  let now = { id: 'now', timestamp: '2026-12-02T00:00:00Z' }
  let undo = installPair()
  // The kernel on `kernel`'s deploy, reaching an object on `object`'s.
  let opened = async (kernel: typeof old, object: typeof old) => {
    let names: string[] = [], held: number[] = [], reports: Bundle[] = []
    let env = {
      ...runtime.env,
      CF_VERSION_METADATA: kernel,
      ERRORS: {
        send: (rows: Bundle[]) => Promise.resolve(void reports.push(...rows)),
      },
      PAGE_GRAPH: {
        idFromName: (name: string) => (names.push(name), name),
        get: () => ({
          fetch: async (req: Request) => {
            // As the door stamps it in a deployed isolate.
            stamp(req.headers, { id: kernel.id, at: kernel.timestamp })
            let answer = await pageGraph({
              ...runtime.env,
              CF_VERSION_METADATA: object,
            }).fetch(req)
            held.push(answer.status)
            return answer
          },
        }),
      },
    }
    let req = new Request(`https://yaks.app${REACH}/ws`, {
      headers: { upgrade: 'websocket', cookie: await as(ADA) },
    })
    let { status } = await within(env, {}, () => manage(req, env))
    return { status, names, held, reports: reports.length }
  }
  try {
    equal(await opened(old, old), {
      status: 101,
      names: [`${ADA}/old`],
      held: [101],
      reports: 0,
    })
    equal(await opened(now, now), {
      status: 101,
      names: [`${ADA}/now`],
      held: [101],
      reports: 0,
    })
    // A new object started on the code before the deploy: the kernel holds it.
    equal(await opened(now, old), {
      status: 101,
      names: [`${ADA}/now`],
      held: [409],
      reports: 0,
    })
    equal((await opened(old, now)).held, [101])
  } finally {
    undo()
  }
})

test('the kernel holds a tab’s socket while the runtime cannot reach its person’s object', async () => {
  await using runtime = platform()
  await seeded(runtime.env)
  let undo = installPair()
  let refusal = (words: string, flags = {}) =>
    Object.assign(new Error(words), flags)
  let opened = async (fetch: () => Promise<Response>) => {
    let time = clock(), sends = 0, reports: Bundle[] = []
    let env = {
      ...runtime.env,
      CLOCK: time,
      ERRORS: {
        send: (rows: Bundle[]) => Promise.resolve(void reports.push(...rows)),
      },
      PAGE_GRAPH: {
        idFromName: (name: string) => name,
        get: () => ({ fetch: () => (sends++, fetch()) }),
      },
    }
    let req = new Request(`https://yaks.app${REACH}/ws`, {
      headers: { upgrade: 'websocket', cookie: await as(ADA) },
    })
    let answer: Response | undefined
    let asked = within(env, {}, () => manage(req, env), time)
      .then((r) => answer = r)
    let waited = 0
    while (!answer && waited < 20_000) {
      await time.advance(250)
      waited += 250
    }
    let { status } = await asked
    // Past every pause a resend could still be waiting out.
    await time.advance(60_000)
    return {
      status,
      waited,
      sends,
      levels: reports.flatMap((r) =>
        r.error ? [(r.error as { level: string }).level] : []
      ),
    }
  }
  try {
    let reference = 'internal error; reference = tm433b2b43sk8pqard3h8vhe'
    for (
      let refused of [
        refusal(reference, { overloaded: true }),
        refusal(reference),
      ]
    ) {
      let held = await opened(() => Promise.reject(refused))
      equal([held.status, held.levels], [101, ['warning']])
      // Sooner than the page gives a handshake up.
      ok(held.waited < 10_000, `answered after ${held.waited} ms`)
    }

    // An object that says nothing, then takes the socket the kernel now holds.
    let late = Promise.withResolvers<Response>()
    let silent = await opened(() => late.promise)
    equal([silent.status, silent.sends, silent.levels], [101, 1, ['warning']])
    let closed = Promise.withResolvers<number>(), accepted = false
    late.resolve(Object.assign(new Response(null), {
      webSocket: {
        accept: () => void (accepted = true),
        close: (code: number) => closed.resolve(code),
      },
    }))
    equal([await closed.promise, accepted], [1000, true])

    // A failure of the object's own code is still a bug, never held over.
    let broken = await opened(() => Promise.reject(refusal('boot failed')))
    equal([broken.status, broken.sends, broken.levels], [503, 1, ['error']])
  } finally {
    undo()
  }
})

// The platform's stores answering each socket with one the test delivers, the
// way the runtime does for a hibernatable object. Answers what undoes it.
let wired = (runtime: ReturnType<typeof platform>) => {
  let { env } = runtime
  let undo = installPair()
  let store = env.STORE
  let used = new Set<Pair[1]>()
  env.STORE = {
    idFromName: store.idFromName,
    get: (id, options) => ({
      fetch: async (req) => {
        let res = await store.get(id, options).fetch(req)
        if (res.status != 101) return res
        let pair = made.find((p) =>
          runtime.sockets.get(String(id))?.includes(p[1]) && !used.has(p[1])
        )!
        let ws = pair[1]
        used.add(ws)
        return Object.assign(res, {
          webSocket: linked(
            pair,
            (data) =>
              runtime.hold(
                runtime.object(String(id)).webSocketMessage(ws, data),
              ),
            () => {
              ws.readyState = 3
              runtime.hold(runtime.object(String(id)).webSocketClose(ws))
            },
          ),
        })
      },
    }),
  }
  return undo
}

test('a page socket pushes presence to confirmed friends through hibernation and the last tab closing', async () => {
  await using runtime = platform()
  let { env } = runtime
  let { dir } = await seeded(env)
  let friend = crypto.randomUUID(), stranger = crypto.randomUUID()
  let yes = { decided: { verdict: 'approved' } }
  await dir.stamp({
    entities: [
      { entity: { eid: friend }, person: {} },
      { entity: { eid: stranger }, person: {} },
      friendSide(ADA, friend, yes),
      friendSide(friend, ADA, yes),
      friendSide(ADA, stranger, yes),
    ],
  })
  let undo = wired(runtime)
  let pages: ReturnType<typeof linked>[] = []
  let open = async (person: string) => {
    let res = await manage(
      new Request(`https://yaks.app${REACH}/ws?${TAB_PERSON}=${person}`, {
        headers: { cookie: await as(person), upgrade: 'websocket' },
      }),
      env,
    )
    equal(res.status, 101)
    let ws = linked(made.at(-1)!)
    pages.push(ws)
    let send = (frame: unknown) => ws.send(JSON.stringify(frame))
    let rows: Bundle[][] = []
    ws.addEventListener('message', ({ data }) => {
      let frame = JSON.parse(String(data)) as Frame
      if (frame.id == 'friends' && frame.bundles) rows.push(frame.bundles)
    })
    send({ subscribe: FRIENDS, id: 'friends' })
    await until(() => rows.length)
    return {
      rows: () => friendsOf(rows.at(-1)!),
      tab: (visible: boolean, focused: boolean, idle: boolean) =>
        send({ tab: { visible, focused, idle } }),
      close: () => ws.close(),
    }
  }
  try {
    let watching = await open(friend)
    let outsiders = await open(stranger)
    let seen = () => watching.rows().find((f) => f.person == ADA)?.seen
    equal(seen()?.activity, 'offline')
    let first = await open(ADA)
    await until(() => seen()?.activity == 'away')
    equal(outsiders.rows(), [])
    first.tab(true, true, false)
    await until(() => seen()?.activity == 'active')
    first.tab(true, false, false)
    await until(() => seen()?.activity == 'away')
    first.tab(true, true, false)
    await until(() => seen()?.activity == 'active')
    first.tab(true, true, true)
    await until(() => seen()?.activity == 'away')
    first.tab(true, true, false)
    await until(() => seen()?.activity == 'active')
    let second = await open(ADA)
    second.tab(false, true, false)
    await runtime.settled()
    equal(seen()?.activity, 'active')

    runtime.evict(PLATFORM_OBJECT)
    first.close()
    await until(() => seen()?.activity == 'away')
    let [where] = await dir.whereabouts([ADA])
    equal(where.whereabouts?.state, 'background')
    equal(where.whereabouts?.live, true)

    let hide = (person: string, hidden: boolean) =>
      dir.stamp({
        entities: [{ entity: { eid: person }, presence: { hidden } }],
      })
    for (let person of [ADA, friend]) {
      await hide(person, true)
      await until(() => seen() === undefined)
      await hide(person, false)
      await until(() => seen()?.activity == 'away')
    }
    runtime.evict(PLATFORM_OBJECT)
    second.close()
    await until(() => seen()?.activity == 'offline')
    equal(typeof seen()?.last, 'string')
    equal(outsiders.rows(), [])
  } finally {
    for (let ws of pages) ws.close()
    undo()
  }
})

test('a page left open on a waiting domain asks Cloudflare and DNS nothing, whatever is written', async () => {
  let cf = services()
  let outside: string[] = []
  // The stand-in behind a door that writes down what reaches it.
  let counted = endpoint((req) => {
    let { pathname, search } = new URL(req.url)
    outside.push(pathname)
    return fetch(new Request(cf.url + pathname + search, req))
  })
  await using runtime = platform({
    CF_ZONE: 'zone',
    CF_HOSTNAMES_TOKEN: 'a-token',
    HOSTNAMES_API: counted.url,
    DNS_API: `${counted.url}/dns-query`,
  })
  let { env } = runtime
  let { dir, space, app } = await seeded(env)
  let name = 'www.oak.test'
  await cf.cloudflare.attach(name)
  let eid = crypto.randomUUID()
  let host = (hostname: Record<string, unknown>) =>
    dir.stamp({ entities: [{ entity: { eid }, hostname }] })
  // The row holds its ownership challenge, as domain_attach keeps it.
  let verification = cf.cloudflare.hostname(name)
    .ownership_verification
  await host({ name, serves: app.eid, stage: 'pending', verification })
  let undo = wired(runtime)
  let tabs: ReturnType<typeof linked>[] = []
  // A tab loading the page: the domains' rows and the steps still to set up.
  let open = async () => {
    let res = await manage(
      new Request(`https://yaks.app${REACH}/ws?${TAB_PERSON}=${ADA}`, {
        headers: { cookie: await as(ADA), upgrade: 'websocket' },
      }),
      env,
    )
    equal(res.status, 101)
    let ws = linked(made.at(-1)!)
    tabs.push(ws)
    let sent: Record<string, Bundle[]> = {}
    ws.addEventListener('message', ({ data }) => {
      let packet = JSON.parse(String(data)) as Frame | { frames: Frame[] }
      for (let f of 'frames' in packet ? packet.frames : [packet]) {
        if (f.bundles) sent[f.id!] = f.bundles
      }
    })
    let watch = (id: string, line: string) =>
      ws.send(JSON.stringify({ subscribe: line, id }))
    watch('domains', spaceDomains(space.eid))
    watch('setup', blockers(space.eid))
    await until(() => sent.domains && sent.setup)
    return () => domainsOf(sent.domains)[0]
  }
  try {
    let domain = await open()
    await runtime.settled()
    let loaded = outside.length
    ok(loaded)
    // The ownership record arrives, so any look from here would turn the
    // domain live.
    let txt = domain().records!.find((r) => r.type == 'TXT')!
    cf.dns.txt(txt.name, txt.value)
    // A write elsewhere, then one that moves the domain: the page is drawn
    // again from the rows, and again after the directory has slept.
    await dir.stamp({
      entities: [{
        entity: { eid: crypto.randomUUID() },
        doc: { title: 'Elsewhere' },
      }],
    })
    await host({ serves: space.eid })
    await until(() => domain().destination == 'space')
    await runtime.settled()
    runtime.evict(PLATFORM_OBJECT)
    await host({ serves: app.eid })
    await until(() => domain().destination == app.eid)
    await runtime.settled()
    equal([outside.slice(loaded), domain().stage], [[], 'pending'])
    // Loading the page looks, and the one left open hears it from the row.
    equal((await open())().stage, 'active')
    await until(() => domain().stage == 'active')
  } finally {
    for (let ws of tabs) ws.close()
    undo()
    await counted.stop()
    await cf.stop()
  }
})

// The Operator's side of `view` as the server draws it before the page
// graph has said anything: no badges, no Updates across spaces.
let sideOf = (view: SideView) => {
  let parts = sideParts(view, [], [])
  return renderToString(
    h(
      'nav',
      { class: 'Sidebar', 'data-side-view': JSON.stringify(view) },
      h(
        'div',
        { class: 'Sidebar_Space' },
        h('div', { class: 'Sidebar_Whose' }, parts.picker),
        section(parts.apps!, false),
      ),
    ),
  )
}

test('one page graph keeps its side live: spaces, apps, and Updates badges across seated Operators and directory requests', async () => {
  await using runtime = platform()
  let { env } = runtime
  let { dir, space: home, app: { eid: book } } = await seeded(env)
  let friend = crypto.randomUUID()
  let seat = crypto.randomUUID()
  let club = crypto.randomUUID()
  await dir.apply({
    entities: [
      { entity: { eid: friend }, person: {} },
      { entity: { eid: club }, space: { slug: 'club', store: 'club' } },
      {
        entity: { eid: crypto.randomUUID() },
        member: { space: club, person: friend, role: 'owner' },
      },
      {
        entity: { eid: seat },
        member: { space: club, person: ADA, role: 'editor' },
      },
    ],
  }, ADA_OWNS)

  let sources: string[] = []
  let opened: ReturnType<typeof linked>[] = []
  let joined = new Set<Pair[1]>()
  let join = (name: string, res: Response, object: {
    webSocketMessage: (ws: Pair[1], data: string) => void | Promise<void>
    webSocketClose: (
      ws: Pair[1],
      code: number,
      reason: string,
      clean: boolean,
    ) => void | Promise<void>
  }) => {
    equal(res.status, 101)
    sources.push(name)
    // Several sockets open to one object at once: each takes its own.
    let pair = made.find((pair) =>
      runtime.sockets.get(name)?.includes(pair[1]) && !joined.has(pair[1])
    )!
    joined.add(pair[1])
    let server = pair[1]
    let wire = linked(
      pair,
      (data) => runtime.hold(object.webSocketMessage(server, data)),
      () => runtime.hold(object.webSocketClose(server, 1000, '', true)),
    )
    opened.push(wire)
    return Object.assign(res, { webSocket: wire })
  }
  let stores = env.STORE, builders = env.BUILDER
  env.STORE = {
    idFromName: stores.idFromName,
    get: (id, options) => ({
      fetch: async (req) => {
        let res = await stores.get(id, options).fetch(req)
        return res.status == 101
          ? join(String(id), res, runtime.object(String(id)))
          : res
      },
    }),
  }
  // The seat each Operator socket was opened with, as the kernel read it.
  let seats: (string | null)[] = []
  env.BUILDER = {
    idFromName: builders.idFromName,
    get: (id, options) => ({
      fetch: async (req) => {
        if (req.headers.has('upgrade')) seats.push(req.headers.get(SEAT))
        let res = await builders.get(id, options).fetch(req)
        return res.status == 101
          ? join(`builder ${id}`, res, runtime.builder(String(id)))
          : res
      },
    }),
  }
  let door = async (path: string, headers = {}) =>
    manage(
      new Request(`https://yaks.app${REACH}${path}`, {
        headers: { cookie: await as(ADA), ...headers },
      }),
      env,
    )
  let tell = (space: string, to: string) =>
    posted(runtime, space, { to, words: 'An update' })
  await tell(club, friend)
  await tell(home.eid, ADA)
  let undo = installPair()
  try {
    equal(
      (await door(`/ws?${TAB_PERSON}=${friend}`, { upgrade: 'websocket' }))
        .status,
      401,
    )
    equal((await door('/ws', { upgrade: 'websocket' })).status, 101)
    let socket = linked(made[0])
    socket.readyState = 0
    let frames: Frame[] = []
    socket.addEventListener('message', ({ data }) => {
      let packet = JSON.parse(String(data)) as Frame | { frames: Frame[] }
      frames.push(...('frames' in packet ? packet.frames : [packet])
        .filter((f) => f.bundles))
    })
    // The Updates badges' frames, which say each member's revision.
    let waits = () => frames.filter((f) => typeof f.revision == 'object')
    let pane = sideOf({
      person: ADA,
      here: { slug: 'ada', title: 'ada', owner: true, own: true },
      talk: {
        space: home.eid,
        open: 'new',
        all: false,
        at: 'https://ada.yaks.app',
      },
    })
    let { document, window } = parseHTML(`<html><body>${pane}</body></html>`)
    let next = socket
    let time = clock(Date.now())
    let page = client(
      loadVocab([
        waitingWords,
        sideWords,
        accountWords,
        visitWords,
        spacePagesWords,
        appCanvasWords,
        agentsWords,
        connectionsWords,
      ]),
      [],
      {
        url: `https://yaks.app${REACH}`,
        connect: () => {
          let current = next
          queueMicrotask(() => {
            current.readyState = 1
            current.emit('open')
          })
          return current
        },
        timer: (fn, ms) => void time.after(ms, fn),
        time: time.now,
        vault: false,
        wireVault: false,
      },
    )
    let stop = bindSide(document, () => page)
    let watch = page.watch(UPDATE_WAITING)
    let spaces = page.watch(SIDE_SPACES)
    let apps = page.watch(sideApps(home.eid))
    let visits = page.watch(visitCounts(home.eid))
    // The space's Trash page, which its owner has open.
    let trash = page.watch(spaceTrash(home.eid))
    let badge = (slug = '') =>
      document.querySelector(`[data-across="${slug}"]`)!
    let counts = () => Object.fromEntries(waitingCounts(watch.value))
    let side = () => ({
      spaces: [
        ...document.querySelectorAll(
          '.Sidebar_Whose .Select_Value, [data-space-choice] .Identity_Name',
        ),
      ].map((n) => n.textContent),
      apps: [
        ...document.querySelectorAll(
          '[data-side-part="side-apps"] a .SideNav_Label',
        ),
      ].map((n) => n.textContent),
      across: !!document.querySelector('[data-side-part="side-personal"]'),
    })
    try {
      await until(() => watch.ready || watch.refused !== undefined)
      equal(watch.refused, undefined)
      equal(counts(), { ada: 1, club: 0 })
      await until(() => spaces.ready && apps.ready && visits.ready)
      // Visits, which no store holds, read beside the apps' own socket.
      equal(countsOf(visits.value, home.eid), null)
      visits.close()
      await until(() => side().apps.length == 1)
      equal(side(), {
        spaces: ['ada', 'ada', 'club'],
        apps: ['Cookbook'],
        across: true,
      })

      // An app made, renamed and put in the trash, each on the side as the
      // directory takes it.
      let jots = crypto.randomUUID()
      await dir.apply({
        entities: [{
          entity: { eid: jots },
          doc: { title: 'Jots' },
          app: {
            slug: 'jots',
            space: home.eid,
            version: 1,
            access: 'public',
            store: 'ada/jots',
          },
        }],
      }, ADA_OWNS)
      await until(() => side().apps.length == 2)
      equal(side().apps, ['Cookbook', 'Jots'])
      await dir.apply({
        entities: [{ entity: { eid: jots }, doc: { title: 'Jottings' } }],
      }, ADA_OWNS)
      await until(() => side().apps.includes('Jottings'))
      await dir.apply({
        entities: [{
          entity: { eid: jots },
          trashed: { at: new Date().toISOString(), by: ADA },
        }],
      }, ADA_OWNS)
      await until(() => side().apps.length == 1)
      equal(side().apps, ['Cookbook'])
      await until(() => binnedOf(trash.value).length == 1)
      equal(binnedOf(trash.value).map((b) => b.name), ['Jottings'])
      let initial = waits().at(-1)!.revision as Record<string, number>
      equal(
        Object.keys(initial).sort(),
        [
          PLATFORM_STORE,
          `operator/${home.eid}`,
          `operator/${club}`,
        ].sort(),
      )
      // The directory answers the spaces, the apps and its share of the
      // badges, all on the tab's one socket there; each seated Operator its
      // count, on one socket each.
      equal(
        sources.toSorted(),
        [PLATFORM_OBJECT, `builder ${home.eid}`, `builder ${club}`].sort(),
      )
      // Each opened with the seat the kernel read, which the object takes
      // rather than asking the directory again as its sockets come back.
      equal(
        seats.map((s) => s && seatOf(new Headers({ [SEAT]: s }))?.space.eid)
          .sort(),
        [home.eid, club].sort(),
      )

      await tell(club, ADA)
      await until(() => badge().textContent == '2')
      equal(counts(), { ada: 1, club: 1 })
      equal(waits().at(-1)!.since, initial)

      await dir.stamp({
        entities: [
          friendSide(friend, ADA, { decided: { verdict: 'approved' } }),
        ],
      })
      await until(() => badge().textContent == '3')
      equal(counts(), { ada: 2, club: 1 })

      let app = crypto.randomUUID(), transfer = crypto.randomUUID()
      await dir.apply({
        entities: [{
          entity: { eid: app },
          app: { space: club, slug: 'offered', store: 'club/offered' },
        }],
      })
      let transferTo = (request: Record<string, unknown>) =>
        dir.stamp({
          entities: [{
            entity: { eid: '$appTransfer' },
            $appTransfer: { at: new Date().toISOString(), ...request },
          }],
        })
      await transferTo({
        person: friend,
        eid: transfer,
        offer: { from: club, app, recipient: ADA, editor: false },
      })
      await until(() => badge().textContent == '4')
      equal(counts(), { ada: 3, club: 1 })
      await transferTo({
        person: ADA,
        space: home.eid,
        transfer,
        answer: 'decline',
      })
      await until(() => badge().textContent == '3')

      document.body.innerHTML = pane
      document.dispatchEvent(new window.Event(PAGE))
      // The side is drawn again after a frame, where the window has frames.
      await until(() => badge().textContent == '3')
      equal(side().apps, ['Cookbook'])
      equal(sources.length, 3)

      await dir.apply(
        { entities: [{ entity: { eid: seat }, $delete: true }] },
        ADA_OWNS,
      )
      // A seat taken away takes its space off the side, and Updates across
      // spaces with it, now there is one. The directory asks a person's
      // lines a turn apart, so the side and the counts move in turn.
      await until(() => !side().across && !('club' in counts()))
      equal(counts(), { ada: 2 })
      equal(side().spaces, ['ada', 'ada'])
      equal(badge(), null)
      equal(watch.value.length, 1)
      equal(spaces.value.length, 1)

      socket.close()
      // What changes while the page is away is drawn once it is back.
      await dir.apply({
        entities: [{ entity: { eid: book }, doc: { title: 'Recipes' } }],
      }, ADA_OWNS)
      await dir.stamp({
        entities: [
          friendSide(ADA, friend, { decided: { verdict: 'approved' } }),
        ],
      })
      equal((await door('/ws', { upgrade: 'websocket' })).status, 101)
      next = linked(made.at(-1)!)
      next.readyState = 0
      await time.advance(250)
      await until(() => counts().ada == 1)
      await until(() => side().apps[0] == 'Recipes')
      equal(
        sources.slice(3).sort(),
        [PLATFORM_OBJECT, `builder ${home.eid}`].sort(),
      )

      // A browser signing in elsewhere is on Profile's list, and off it once
      // it signs out.
      let browsers = page.watch(SIGNED_IN)
      await until(() => browsers.ready)
      let session = sessionRow({
        eid: crypto.randomUUID(),
        via: crypto.randomUUID(),
        until: new Date(Date.now() + 86_400_000).toISOString(),
        agent: 'Elsewhere',
      }, ADA)
      let listed = () =>
        signedInOf(browsers.value).some((b) => b.eid == session.entity.eid)
      await dir.stamp({ entities: [session] })
      await until(listed)
      await dir.stamp({ entities: [{ ...session, cancelled: {} }] })
      await until(() => !listed())
      browsers.close()

      // An app someone lets her into is on her Shared with you, and a friend
      // who signs up with her invite is counted on it, each as it is written.
      let shared = page.watch(SHARED_APPS)
      let invite = page.watch(INVITE_PAGE)
      await until(() => shared.ready && invite.ready)
      equal(sharedOf(shared.value), [])
      equal(inviteOf(invite.value)?.joined, 0)
      await dir.stamp({
        entities: [{
          entity: { eid: crypto.randomUUID() },
          grant: { app, person: ADA, access: 'editor' },
        }],
      })
      await until(() => sharedOf(shared.value).length == 1)
      equal(sharedOf(shared.value), [
        { eid: app, slug: 'offered', title: 'offered', space: 'club' },
      ])
      await dir.stamp({
        entities: [{
          entity: { eid: referralEid(friend) },
          referral: { inviter: ADA, invitee: friend },
        }],
      })
      await until(() => inviteOf(invite.value)?.joined == 1)
      shared.close()
      invite.close()

      // The agents the person connected, read again as a grant is made and
      // revoked elsewhere.
      await dir.stamp({
        entities: [{
          entity: { eid: ADA },
          grants_listed: { at: new Date().toISOString() },
        }],
      })
      let agents = page.watch(AGENTS)
      await until(() => agentsOf(agents.value) != undefined)
      equal(agentsOf(agents.value), [])
      let grant = {
        entity: { eid: crypto.randomUUID() },
        oauth_grant: {
          person: ADA,
          id: crypto.randomUUID(),
          client: crypto.randomUUID(),
          created: Math.floor(Date.now() / 1000),
          redirect: 'https://claude.ai/callback',
        },
      }
      await dir.stamp({ entities: [grant] })
      await until(() => agentsOf(agents.value)?.length == 1)
      equal(agentsOf(agents.value), [
        { id: 'claude', name: 'Claude', brand: 'claude' },
      ])
      await dir.stamp({ entities: [{ ...grant, cancelled: {} }] })
      await until(() => agentsOf(agents.value)?.length == 0)
      agents.close()

      // The space's Connections page, read again as a connection is made in
      // the directory, which says so on a person's socket it keeps open.
      let connections = page.watch(connectionsPage(home.eid, ''))
      await until(() => pageOf(connections.value)?.list != undefined)
      equal(pageOf(connections.value)?.list, [])
      let weather = crypto.randomUUID()
      await dir.stamp({
        entities: [{
          entity: { eid: weather },
          connection: {
            owner: home.eid,
            integration: 'weather',
          },
          why: { does: 'Shows the forecast.' },
        }],
      })
      await until(() => pageOf(connections.value)?.list.length == 1)
      equal(pageOf(connections.value)?.list.map((c) => c.eid), [weather])
      connections.close()

      let settings = page.watch(spaceSettings(home.eid))
      await until(() => settings.ready)
      equal(spaceOf(settings.value)?.home, '')
      await dir.apply({
        entities: [{ entity: { eid: book }, home: {} }],
      }, ADA_OWNS)
      await until(() => !!spaceOf(settings.value)?.home)
      await dir.apply({
        entities: [{ entity: { eid: book }, home: null }],
      }, ADA_OWNS)
      await until(() => spaceOf(settings.value)?.home == '')
      settings.close()

      // What an app beside the chat is made of, read again as its draft is
      // written, on a directory socket that stays admitted.
      let making = page.watch(appMaking(book))
      await until(() => making.ready || making.refused !== undefined)
      equal(makingOf(making.value, book)?.made.kinds, [])
      await TOOLS.find((t) => t.name == 'app_files')!.run(
        { env, dir, person: ADA },
        {
          app: 'cookbook',
          files: [{
            path: 'vocab.json',
            content: JSON.stringify({
              $defs: { recipe: { properties: { serves: { type: 'number' } } } },
            }),
          }],
        },
      )
      await until(() => makingOf(making.value, book)?.made.kinds.length == 1)
      equal(makingOf(making.value, book)?.made.kinds.map((k) => k.name), [
        'Recipe',
      ])
      making.close()

      let updates = await manage(
        new Request('https://yaks.app/ada/updates', {
          headers: { cookie: await as(ADA) },
        }),
        env,
      )
      equal(updates.status, 200)
      await updates.body?.cancel()
      await until(() => counts().ada == 0)
    } finally {
      stop()
      watch.close()
      spaces.close()
      apps.close()
      page.close()
    }
  } finally {
    for (let wire of opened) wire.close?.(1000)
    undo()
  }
})

test('an Apps page carries the rows it was drawn from and the script that draws it again, and a tab reads them through the door', async () => {
  let { space } = (await k.dir.seated(ada.person)).find((s) =>
    s.space.slug == 'adas'
  )!
  let page = await k.at(k.host, managePath('apps', 'adas'), {
    headers: { cookie: ada.cookie },
  })
  let { document } = parseHTML(await page.text())
  let scripts = [...document.querySelectorAll('script[src]')]
    .map((s) => s.getAttribute('src')!)
  equal(scripts.some((src) => src.includes('/_apps.')), true)
  let view = document.querySelector<HTMLElement>('[data-view=apps]')!
  equal(
    (JSON.parse(view.dataset.appsView!) as AppsView).space,
    { eid: space.eid, slug: 'adas' },
  )
  let drawn = JSON.parse(
    view.querySelector('script[data-page-graph]')!.textContent!,
  ) as { person: string; rows: Bundle[] }
  let listed = (rows: Bundle[]) =>
    listedOf(rows, space.eid).map((a) => a.slug).sort()
  equal(listed(drawn.rows), ['lists', 'notes'])
  equal(
    [...view.querySelectorAll('#apps .Rows_Open')].map((a) => a.textContent)
      .sort(),
    ['lists', 'notes'],
  )
  // The tab reads the same, and nothing of a space its person holds no
  // seat in.
  equal(listed(await rowsOf(ada, spaceApps(space.eid))), ['lists', 'notes'])
  equal(await rowsOf(bea, spaceApps(space.eid)), [])
  equal(await rowsOf(ada, `.appBroken.space=${space.eid}`), [])
  equal(await rowsOf(bea, `.appBroken.space=${space.eid}`), [])
  equal(agentsOf(await rowsOf(ada, AGENTS)), [])
})

test('Agents and New app show connection state from the page or the graph door', async () => {
  let drawn = async (path: string) => {
    let page = await k.at(k.host, path, { headers: { cookie: ada.cookie } })
    equal(page.status, 200)
    let { document } = parseHTML(await page.text())
    let scripts = [...document.querySelectorAll('script[src]')]
      .map((s) => s.getAttribute('src')!)
    equal(scripts.some((src) => src.includes('/_agents.')), true)
    let view = document.querySelector<HTMLElement>('[data-view=agents]')!
    let rows = JSON.parse(
      view.querySelector('script[data-page-graph]')!.textContent!,
    ).rows as Bundle[]
    return { view: JSON.parse(view.dataset.agentsView!), rows, at: view }
  }
  let agents = await drawn(managePath('agents'))
  equal([agents.view.page, agents.view.space], ['agents', undefined])
  equal(agentsOf(agents.rows), [])
  equal(!!agents.at.querySelector('.Tabs_Panel-claude'), true)
  let made = await drawn(managePath('new', 'adas'))
  equal([made.view.page, made.view.space], ['new', 'adas'])
  let initial = agentsOf(made.rows)
  let connect = made.at.querySelector('[data-disconnected]')
  equal(connect?.hasAttribute('data-unsettled'), initial === undefined)
  equal(connect?.hasAttribute('hidden'), initial === undefined)
  equal(initial ?? agentsOf(await rowsOf(ada, AGENTS)), [])
  // A press the door does as the person: what it came to, and their agents
  // read again.
  let res = await door(ada, '/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: crypto.randomUUID() },
      disconnectAgent: { agent: 'claude' },
    }]),
  })
  equal(res.status, 200)
  let [said, ...rows] = await res.json() as Bundle[]
  equal(said.disconnectAgent, { agent: 'claude', said: 'Disconnected.' })
  equal(agentsOf(rows), [])
})
