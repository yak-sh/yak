import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { mint } from '@yaks/graph'
import { managePath, taskEntityPath } from '@yaks/platform/routes'
import { SEARCH } from '@yaks/dashboard/site-nav'
import { test } from '@yaks/testing'
import type { Choice, Destination } from '@yaks/ux/jump'
import { parseHTML } from 'linkedom'
import { connector, kernel, plainPage } from './probe.ts'

let k = await kernel()
let owner = await k.account(),
  neighbor = await k.account(),
  guest = await k.account()
let { slug: space } = await k.dir.own(owner.person)
let agent = connector(k, owner.cookie)
let app = 'ledger'
let title = 'November ledger'
let ledger = await agent.answer('app_new', {
  space,
  slug: app,
  title,
  access: 'private',
  blank: true,
})
await agent.tool('app_files', {
  space,
  app,
  path: 'index.html',
  content: plainPage(title),
})
await agent.tool('app_deploy', { space, app })
await k.dir.apply({
  entities: [{
    entity: { eid: mint() },
    grant: {
      app: String(ledger.value?.eid),
      person: guest.person,
      access: 'viewer',
    },
  }],
}, { 'x-yak-person': owner.person, 'x-yak-role': 'owner' })
let { rows: [task] } = await agent.answer('task_new', {
  space,
  title: 'Prepare the invoice',
  body: 'Check line items against November receipts.',
})

let get = (path: string, cookie?: string) =>
  k.at(k.host, path, { headers: cookie ? { cookie } : {} })
let search = async (
  source: string,
  cookie?: string,
  q = '',
): Promise<Destination[]> => {
  let response = await get(
    SEARCH + '?' + new URLSearchParams({ source, q }),
    cookie,
  )
  assertEquals(response.status, 200)
  assert(!response.headers.has('x-yak-partial'))
  assertStringIncludes(response.headers.get('cache-control') ?? '', 'no-store')
  return response.json()
}
let open = async (href: string, cookie?: string) => {
  let response = await k.at(k.host, href, {
    headers: { accept: 'text/html', ...cookie ? { cookie } : {} },
  })
  assertEquals(response.status, 200, href)
  let { document } = parseHTML(await response.text())
  assert(document.querySelector('script[src$="/_jump.js"]'), href)
  return document
}

test('a visitor can search from guide pages and a signed-in person from a Profile section', async () => {
  let pages = await search('pages')
  let profile = managePath('profile')
  assert(!pages.some((d) => d.href.startsWith(profile)))
  for (let path of ['/', '/docs/querying', '/agent']) {
    let result = pages.find((d) => d.href == path)
    assert(result, path)
    await open(result.href)
  }
  let signed = await search('pages', owner.cookie)
  let section = signed.find((d) => d.href == profile + '#passkeys')
  assert(section)
  let doc = await open(section.href, owner.cookie)
  assert(doc.querySelector('#passkeys'))
  assert(doc.querySelector('.Frame_Bar [data-jump]'))
  assert(doc.querySelector('.Desk_Head [data-jump]'))
  await search('connections', owner.cookie)
})

test('a task found by body text opens for the owner and stays private from app guests', async () => {
  let href = taskEntityPath(space, task.entity.eid)
  let found = async (cookie?: string) =>
    (await search('work', cookie, 'receipts')).some((d) => d.href == href)
  assert(await found(owner.cookie))
  assert(!await found(guest.cookie))
  assert(!await found())
  let detail = await open(href, owner.cookie)
  assertStringIncludes(detail.body.textContent!, 'Prepare the invoice')
})

test('a private app and its data are visible to its readers and absent from public listings', async () => {
  let ledgerLinks = async (cookie?: string, source = 'directory') =>
    (await search(source, cookie, title)).filter((d) => d.title.includes(title))
  assert((await ledgerLinks(owner.cookie)).length)
  assertEquals(await ledgerLinks(neighbor.cookie), [])
  assertEquals(await ledgerLinks(), [])
  assertEquals(await ledgerLinks(undefined, 'listings'), [])

  let links = await ledgerLinks(guest.cookie)
  let paths = links.map(({ href }) => new URL(href).pathname)
  assertEquals(paths.sort(), ['/ledger/', '/ledger/_web/data'])
  let data = new URL(links.find((d) => d.href.endsWith('/_web/data'))!.href)
  let response = await k.at(data.host, data.pathname, {
    headers: { cookie: guest.cookie },
  })
  assertEquals(response.status, 200)
  await response.body?.cancel()
})

test('search choices follow a person across sign-ins, never another account', async () => {
  let other = await k.account(owner.email)
  let choices = async (cookie?: string): Promise<Choice[]> => {
    let answer = await get(SEARCH + '?source=choices', cookie)
    assertEquals(answer.status, 200)
    assertStringIncludes(answer.headers.get('cache-control') ?? '', 'no-store')
    return answer.json()
  }
  let choose = async (q: string, cookie?: string) => {
    let answer = await k.at(k.host, SEARCH, {
      method: 'POST',
      headers: cookie ? { cookie } : {},
      body: new URLSearchParams({
        q,
        href: '/updates',
        person: neighbor.person,
        at: 'forged',
      }),
    })
    assertEquals(answer.status, 204)
  }
  await choose('ignored')
  await Promise.all([
    choose('  "All  Updates" ', owner.cookie),
    choose('upd', other.cookie),
  ])
  let rows = await choices(other.cookie)
  assertEquals(rows.length, 2)
  assertEquals(rows.map((r) => r.q).sort(), ['all updates', 'upd'])
  for (let row of rows) {
    assertEquals(row.href, '/updates')
    assert(Number.isFinite(Date.parse(row.at)))
  }
  assertEquals(await choices(owner.cookie), rows)
  assertEquals(await choices(neighbor.cookie), [])
  assertEquals(await choices(), [])
})
