// App release notices reach the space's people through the Updates page.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { bearerFor, connector, kernel, seed, signIn, unique } from './probe.ts'
import { ADMIN as ADMIN_ACCOUNT } from '@yaks/platform/bots'
import {
  ADMIN,
  chatPath,
  dashboardPath,
  managePath,
  talkPath,
} from '@yaks/platform/routes'
import { REACH } from '@yaks/platform/page-graph'
import { UPDATE_WAITING, waitingCounts } from '@yaks/platform/update-waiting'
import { countAcross } from '@yaks/platform/side-browser'
import type { Bundle } from '@yaks/graph'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import type { Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import { updates } from './updates.ts'
import { AGAIN, AHEAD, FRAME, READY } from '@yaks/ui/navigate'
import type { Telling } from '@yaks/platform/operator-updates'
import { SPACE } from './build-door.ts'
import { updatesAt } from '@yaks/platform/updates-view'

let k = await kernel()
let slug = unique('told')
let { cookie, person, eids } = await seed(k, [{
  slug,
  apps: ['notes', 'meetings'],
}])
let other = await signIn(k)
let bot = await signIn(k, ADMIN_ACCOUNT)
await k.dir.apply({
  entities: [other, bot].map((member) => ({
    entity: { eid: crypto.randomUUID() },
    member: { space: eids[slug], person: member.person, role: 'editor' },
  })),
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })

let said = async (as: string) => {
  let page = await k.at('yaks.app', talkPath('updates', slug), {
    headers: { cookie: as },
  })
  return [
    ...parseHTML(await page.text()).document.querySelectorAll(
      '.Update:not(.Update-day) .Update_Words',
    ),
  ].map((p) => p.textContent)
}

let deploy = async (
  caller: ReturnType<typeof connector>,
  title: string,
  message: string,
  name = 'notes',
) => {
  let app = { space: slug, app: name }
  await caller.tool('app_files', {
    ...app,
    files: [{ path: 'index.html', content: `<h1>${title}</h1>` }],
  })
  let release = await caller.answer('app_deploy', { ...app, message })
  assertEquals(release.value?.deployed, true)
  await k.settled()
  return await said(other.cookie)
}

let agent = connector(k, undefined, await bearerFor(k, cookie))
let byAgent = await deploy(agent, 'Agent notes', 'Add an agent notes page.')
let byBot = await deploy(
  connector(k, bot.cookie),
  'Bot notes',
  'Add a bot notes page.',
)
let hand = connector(k, cookie)
await hand.tool('app_files', {
  space: slug,
  app: 'notes',
  path: 'index.html',
  content: '<h1>Notes without a release message</h1>',
})
let generated = await hand.call('tools/call', {
  name: 'app_deploy',
  arguments: { space: slug, app: 'notes' },
})
await k.settled()
let afterGenerated = await said(other.cookie)
let fileSummary = 'Changed index.html.'
let summary = 'Add the meeting notes.'
let described = await deploy(
  hand,
  'Meeting notes',
  `${summary}\n\nThese include attendance from both meetings.`,
  'meetings',
)

test('releases by an agent and by the fleet admin make no Update', () => {
  assertEquals(byAgent, [])
  assertEquals(byBot, [])
})

test('a person’s release tells other members what changed with or without a message', async () => {
  assert(!generated.isError, generated.content[0].text)
  assertEquals(afterGenerated, [fileSummary])
  assertEquals(described.sort(), [summary, fileSummary])
  assertEquals(await said(cookie), [])
})

test('an update’s words, and a question that needs the person, are drawn from their Markdown', () => {
  let at = new Date().toISOString()
  let space = { slug: 'told', operator: 'Elihu' } as Space
  let page = parseHTML(renderToString(updates(
    {} as Env,
    space,
    {
      person: '',
      friends: false,
      lists: null,
      news: {
        waiting: 1,
        updates: [
          {
            eid: 'n',
            needs: false,
            unread: false,
            dismissed: false,
            at,
            words: 'Fixed **Chores**:\n\n- `due` dates',
            space,
          },
          {
            eid: 'd',
            needs: true,
            unread: false,
            dismissed: false,
            at,
            words: 'Keep *both*?',
            choices: [],
            space,
          },
        ],
      },
    },
  ))).document
  let drawn = (eid: string, css: string) =>
    page.querySelector(`#u-${eid} .Update_Words ${css}`)?.textContent
  assertEquals(drawn('n', 'strong'), 'Chores')
  assertEquals(drawn('n', 'li code'), 'due')
  assertEquals(drawn('d', 'em'), 'both')
  assertEquals(page.querySelector('#u-n')!.textContent!.includes('**'), false)
})

// Someone in two spaces, the club's and their own: what each space's
// Operator writes them, read together and one space at a time.
let across = async () => {
  let own = (await k.dir.own(other.person))!
  let club = (await k.dir.at(eids[slug]))!
  let get = (path: string, accept = 'text/html', more = {}) =>
    k.at('yaks.app', path, {
      redirect: 'manual',
      headers: { cookie: other.cookie, accept, ...more },
    })
  let waiting = async () => {
    let res = await get(
      `${REACH}/query?q=${encodeURIComponent(UPDATE_WAITING)}`,
      'application/json',
    )
    assertEquals(res.status, 200)
    return Object.fromEntries(waitingCounts(await res.json() as Bundle[]))
  }
  // What the space's own Updates badge says beside its chat, once the side's
  // script counts it from the page graph's read. The badge paints once: a
  // streamed open draws it hidden until then (manage.ts, the opening frame
  // waits on no Builder), and a number the page drew is what that read says.
  let badge = async (space: Space) => {
    let opened = await get(chatPath(space.slug), 'text/html', {
      'sec-fetch-mode': 'navigate',
    })
    let d = parseHTML(await opened.text()).document
    let link = d.querySelector(`a[href="${talkPath('updates', space.slug)}"]`)
    let mark = () => link?.querySelector('[data-across]')
    let said = () => Number(mark()?.textContent || 0)
    let drawn = mark()?.hasAttribute('hidden') ? undefined : said()
    countAcross(d, new Map(Object.entries(await waiting())))
    if (drawn != undefined) {
      assertEquals(said(), drawn, 'the page drew what the page graph says')
    }
    return said()
  }
  // The Operator telling them, as the kernel brings it (updates.ts `tell`).
  let tell = async (space: Space, telling: Telling) => {
    let res = await k.builder(space.eid).fetch(
      new Request('https://builder/operator/tell', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yak-kernel': '1',
          [SPACE]: space.eid,
        },
        body: JSON.stringify(telling),
      }),
    )
    assertEquals(res.ok, true)
    await res.body?.cancel()
  }
  return { own, club, get, waiting, badge, tell }
}

test('every space’s Updates in one place: labelled, counted from each space’s own read, and read once seen', async () => {
  let { own, club, get, waiting, badge, tell } = await across()
  await tell(club, { to: other.person, words: 'The club met.' })
  await new Promise((r) => setTimeout(r, 2))
  await tell(own, { to: other.person, words: 'Your barn is up.' })
  let counted = await waiting()
  assertEquals(counted[club.slug] >= 1 && counted[own.slug] >= 1, true)
  assertEquals(counted[club.slug], await badge(club))
  assertEquals(counted[own.slug], await badge(own))
  let retired = await get(`${talkPath('updates')}?waiting`, 'application/json')
  assertEquals(retired.status, 410)
  assertEquals(await waiting(), counted)
  let ahead = await get(talkPath('updates'), 'text/html', {
    [AHEAD]: 'prefetch',
  })
  await ahead.body?.cancel()
  assertEquals(await waiting(), counted, 'a page fetched ahead reads nothing')
  assertEquals(ahead.headers.has(AGAIN), true, 'and asks to be read again')
  let page = parseHTML(await (await get(talkPath('updates'))).text())
    .document
  let cards = [...page.querySelectorAll('.Update')].map((c) => ({
    where: c.querySelector('.Update_Where')?.textContent,
    words: c.querySelector('.Update_Words')?.textContent?.trim(),
    back: c.querySelector('input[name=back]')?.getAttribute('value'),
  }))
  let of = (words: string) => cards.find((c) => c.words == words)
  assertEquals(of('The club met.')?.where?.startsWith(club.title || slug), true)
  assertEquals(of('Your barn is up.')?.where?.startsWith(own.title), true)
  assertEquals(of('Your barn is up.')?.back, talkPath('updates'))
  // The newer first.
  assertEquals(
    cards.findIndex((c) => c.words == 'Your barn is up.') <
      cards.findIndex((c) => c.words == 'The club met.'),
    true,
  )
  assertEquals(await waiting(), { [club.slug]: 0, [own.slug]: 0 })
})

test('All updates sits above the space picker and opens with that space still selected', async () => {
  let { own, club, get } = await across()
  let updates = talkPath('updates', club.slug)
  let page = await (await get(updates)).text()
  let { document } = parseHTML(page)
  let picker = document.querySelector('.Sidebar_Whose')!
  let group = picker.closest('.Sidebar_Space')!
  let badges = [...picker.querySelectorAll('[data-across]')]
    .map((b) => b.getAttribute('data-across'))
  assertEquals(badges.sort(), [club.slug, own.slug].sort())
  assert(page.includes('_inbox-actions'))
  assert(group.closest('[data-side-view]'))
  let all = group.previousElementSibling?.querySelector('a')
  assert(all?.querySelector('[data-across=""]'))
  let current = group.querySelector('[aria-current="page"]')
  assertEquals(current?.getAttribute('href'), updates)
  let links = [...group.querySelectorAll('a.SideNav_Link')].map((a) =>
    a.getAttribute('href')
  )
  assertEquals(links, [
    dashboardPath(club.slug),
    chatPath(club.slug),
    talkPath('tasks', club.slug),
    updates,
    // Manage, and the one page it lists for a member.
    managePath('operator', club.slug),
    managePath('operator', club.slug),
    `${chatPath(club.slug, 'new')}?app=notes`,
    `${chatPath(club.slug, 'new')}?app=meetings`,
  ])
  let acrossPage = parseHTML(
    await (await get(all!.getAttribute('href')!)).text(),
  ).document
  assertEquals(
    acrossPage.querySelector('#menu [aria-current="page"]')
      ?.getAttribute('href'),
    `${talkPath('updates')}?in=${club.slug}`,
  )
  assertEquals(
    acrossPage.querySelector('.Sidebar_Whose .Menu_Item[aria-current="true"]')
      ?.getAttribute('href'),
    `${talkPath('updates')}?in=${club.slug}`,
  )
})

test('Updates searches the inbox and archive, in one space or across spaces', async () => {
  let { own, club, get, waiting, tell } = await across()
  let archived = 'The rain date is Sunday.'
  let active = 'The rain date is Monday.'
  let privateWords = 'The rain date is Tuesday.'
  await Promise.all([
    tell(club, { to: other.person, words: archived, subject: 'Picnic change' }),
    tell(own, { to: other.person, words: active }),
    tell(club, { to: person, words: privateWords }),
  ])
  let base = talkPath('updates', club.slug)
  let all = `${talkPath('updates')}?in=${club.slug}`
  let search = { q: 'RAIN date' }
  let page = async (path: string) => {
    let r = await get(path)
    assertEquals(r.status, 200)
    return parseHTML(await r.text()).document.querySelector(
      '[data-talk-view]:not([hidden])',
    )!
  }
  let tabs = (root: Element) => {
    let nav = root.ownerDocument.querySelectorAll(
      '.Frame_Bar nav[aria-label="Updates views"]:not([hidden])',
    )
    assertEquals(nav.length, 1)
    return nav[0]
  }
  let list = (root: Element) =>
    [...root.querySelectorAll('.Update_List .Update_Words')]
      .map((card) => card.textContent?.trim())
  let inbox = await page(updatesAt(base, { q: 'picnic SUNDAY' }))
  assertEquals(list(inbox), [archived])
  let dismiss = inbox.querySelector('input[name=dismiss]')!
  let res = await k.at('yaks.app', base, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: other.cookie },
    body: new URLSearchParams({
      dismiss: dismiss.getAttribute('value')!,
      back: updatesAt(all, search),
    }),
  })
  assertEquals(res.status, 303)
  assertEquals(res.headers.get('location'), updatesAt(all, search))
  await res.body?.cancel()
  let counted = await waiting()
  let archive = await page(updatesAt(base, { archived: true }))
  assertEquals(
    tabs(archive).querySelector('[aria-current]')?.textContent,
    'Archived',
  )
  assertEquals(list(archive), [archived])
  // The other view is kept ready, for a press on it to draw at once.
  assertEquals(
    [...tabs(archive).querySelectorAll(`a[${READY}]`)].map((a) =>
      a.getAttribute('href')
    ),
    [base, updatesAt(base, { snoozed: true })],
  )
  assertEquals(list(await page(updatesAt(all, { archived: true }))), [archived])
  // History reads nothing when opened, so one fetched ahead is drawn as held.
  for (let at of [base, all]) {
    let ahead = await get(updatesAt(at, { archived: true }), 'text/html', {
      [AHEAD]: 'prefetch',
    })
    await ahead.body?.cancel()
    assertEquals(ahead.headers.has(AGAIN), false)
  }
  assertEquals(list(await page(updatesAt(base, search))), [archived])
  let found = await page(updatesAt(all, search))
  assertEquals(tabs(found).querySelector('[aria-current]'), null)
  assertEquals(
    [...tabs(found).querySelectorAll(`a[${READY}]`)].map((a) =>
      a.getAttribute('href')
    ),
    [
      all,
      updatesAt(all, { snoozed: true }),
      updatesAt(all, { archived: true }),
    ],
  )
  assertEquals(list(found).sort(), [active, archived].sort())
  let fields = found.ownerDocument.querySelectorAll(
    '.Frame_Bar form[role=search]:not([hidden])',
  )
  assertEquals(fields.length, 1)
  assertEquals(found.querySelector('form[role=search]'), null)
  let value = (name: string) =>
    fields[0].querySelector(`input[name=${name}]`)?.getAttribute('value')
  assertEquals(value('in'), club.slug)
  assertEquals(value('q'), search.q)
  assertEquals(
    found.querySelectorAll('.Update_List input[name=dismiss]').length,
    1,
  )
  assertEquals(await waiting(), counted, 'history leaves unread counts alone')
  let newest = 'A different date for the rain.'
  await tell(own, { to: other.person, words: newest })
  let ranked = list(await page(updatesAt(all, search)))
  assertEquals(ranked.at(-1), newest)
  let exact = await page(updatesAt(all, { q: '"RAIN date"' }))
  assertEquals(list(exact).sort(), [active, archived].sort())
})

test('the chat and All updates sidebars link to Admin, and hold its frame, only for the platform admin', async () => {
  // The link's name, and the heading a press on it draws at once.
  let link = async (path: string, cookie: string) => {
    let res = await k.at(k.host, path, { headers: { cookie } })
    let { document } = parseHTML(await res.text())
    assertEquals(res.status, 200, path)
    return [
      document.querySelector(`#menu a[href="${ADMIN}"]`)?.textContent?.trim(),
      document.querySelector<HTMLTemplateElement>(
        `template[${FRAME}="${ADMIN}"]`,
      )?.content.querySelector('.Desk_Head')?.textContent,
    ]
  }
  for (
    let [person, expected] of [
      [k.owner, ['Admin', 'Admin']],
      [other, [undefined, undefined]],
    ] as const
  ) {
    let own = (await k.dir.own(person.person))!
    for (let path of [chatPath(own.slug), talkPath('updates')]) {
      assertEquals(await link(path, person.cookie), [...expected], path)
    }
  }
})

test('an address from before the space was in the path still opens that space’s Updates', async () => {
  let { get } = await across()
  let sent = await get(`${talkPath('updates')}?space=${slug}`)
  await sent.body?.cancel()
  assertEquals(
    new URL(sent.headers.get('location')!).pathname,
    talkPath('updates', slug),
  )
})

test('a snoozed Update leaves the inbox for the Snoozed tab until it is brought back', async () => {
  let { club, get, tell } = await across()
  let words = 'The hall key is under the mat.'
  await tell(club, { to: other.person, words })
  let base = talkPath('updates', club.slug)
  let page = async (path: string) =>
    parseHTML(await (await get(path)).text()).document.querySelector(
      '[data-talk-view]:not([hidden])',
    )!
  let card = (root: Element) =>
    [...root.querySelectorAll('.Update_List .Update')].find((c) =>
      c.textContent?.includes(words)
    )
  let post = async (body: Record<string, string>) => {
    let res = await k.at('yaks.app', base, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie: other.cookie },
      body: new URLSearchParams({ ...body, back: base }),
    })
    assertEquals(res.status, 303)
    await res.body?.cancel()
  }
  let eid = card(await page(base))!.querySelector('input[name=snooze]')!
    .getAttribute('value')!
  await post({ snooze: eid, until: 'week' })
  assertEquals(card(await page(base)), undefined)
  let snoozed = card(await page(updatesAt(base, { snoozed: true })))!
  assertEquals(!!snoozed.querySelector('input[name=unsnooze]'), true)
  let all = `${talkPath('updates')}?in=${club.slug}`
  assertEquals(!!card(await page(updatesAt(all, { snoozed: true }))), true)
  await post({ unsnooze: eid })
  assertEquals(!!card(await page(base)), true)
})
