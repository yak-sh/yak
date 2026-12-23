import { talkPath } from '@yaks/platform/routes'
import { REACH } from '@yaks/platform/names'
import { mint } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { assert } from '@std/assert'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { accepted, connector, kernel, plainPage } from './probe.ts'
import { reachDoor } from './reach-door.ts'
import { clock } from '@yaks/workerd/timing'

let k = await kernel()
let owner = await k.account()
let reviewer = await k.account()
let author = await k.account()
let admin = connector(k, owner.cookie)
let propose = connector(k, author.cookie)
let review = connector(k, reviewer.cookie)
let space = (await k.dir.own(owner.person))!.slug
let app = 'church'
let at = { space, app }
let initial = plainPage('Kids Sunday')
let proposed = plainPage('Kids Sunday at nine')
let path = 'kids/index.html'
let request = 'Please post the Kids Sunday time.'

await admin.tool('app_new', {
  space,
  slug: app,
  title: 'Church',
  access: 'public',
  blank: true,
})
await admin.tool('app_files', {
  ...at,
  files: [
    { path: 'index.html', content: '<h1 data-copy="welcome"></h1>' },
    { path: 'copy.json', content: '{"welcome":"Welcom to church"}' },
    { path, content: initial },
  ],
})
await admin.tool('app_deploy', at)
await admin.tool('member_add', { space, email: reviewer.email, role: 'editor' })
await accepted(k, reviewer.email, reviewer.cookie)
await admin.tool('role_set', {
  ...at,
  name: 'kids',
  title: 'Kids ministry',
  level: 'editor',
  reviewer: reviewer.email,
  abilities: [{ act: 'write', query: '.doc' }],
})
await admin.tool('member_add', { ...at, email: author.email, roles: ['kids'] })
await accepted(k, author.email, author.cookie)

let live = async () => {
  let page = await k.at(`${space}.yaks.app`, `/${app}/kids/`)
  equal(page.status, 200)
  return parseHTML(await page.text()).document.querySelector('h1')?.textContent
}
let offered = async () => {
  let { value } = await propose.answer('app_propose', {
    ...at,
    request,
    files: [{ path, content: proposed }],
  })
  let id = value?.proposal
  assert(typeof id == 'string')
  equal(value?.reviewer, reviewer.person)
  return id
}
let updates = async () => {
  let response = await k.at('yaks.app', talkPath('updates', space), {
    headers: { cookie: reviewer.cookie },
  })
  equal(response.status, 200)
  return parseHTML(await response.text()).document
}
let press = async (
  page: Document,
  proposal: string,
  action: string,
  reason?: string,
) => {
  let form = page.querySelector(
    `input[name="${action}"][value="${proposal}"]`,
  )?.closest('form')
  assert(form, `The reviewer can ${action}`)
  let fields = new URLSearchParams()
  for (let field of form.querySelectorAll('input[type=hidden]')) {
    fields.set(field.getAttribute('name')!, field.getAttribute('value')!)
  }
  if (reason) fields.set('answer', reason)
  let response = await k.at('yaks.app', form.getAttribute('action')!, {
    method: 'POST',
    headers: { cookie: reviewer.cookie },
    body: fields,
    redirect: 'manual',
  })
  equal(response.status, 303, await response.text())
}

test('a church guest proposes source text and the reviewer releases it from Updates', async () => {
  let id = await offered()
  equal(await live(), 'Kids Sunday')
  let refused = await propose.call('tools/call', {
    name: 'app_proposal_review',
    arguments: { ...at, proposal: id, act: 'publish' },
  })
  ok(refused.isError)
  let page = await updates()
  let card = page.querySelector(`[data-key="${id}"]`)
  equal(card?.querySelector('.Update_ProposalWords')?.textContent, request)
  equal(card?.querySelector('pre code')?.textContent, proposed)
  await press(page, id, 'approveProposal')
  equal(await live(), 'Kids Sunday at nine')
  await review.tool('app_rollback', at)
  equal(await live(), 'Kids Sunday')
})

test('a returned church proposal keeps the reviewer’s reason and the live page', async () => {
  let id = await offered()
  let reason = 'Wait until the volunteer rota is confirmed.'
  await press(await updates(), id, 'returnProposal', reason)
  let answer = await propose.answer('app_proposals', { ...at, proposal: id })
  let [saved] = answer.value?.proposals as { returned?: { reason: string } }[]
  equal(saved.returned?.reason, reason)
  equal(await live(), 'Kids Sunday')
})

test('an Updates release stays held after the browser leaves and acknowledges a replay', async () => {
  let id = await offered()
  let church = (await k.dir.space(space))!
  let entity = { eid: mint() }
  let body = JSON.stringify([{
    entity,
    inboxAction: {
      space: church.eid,
      kind: 'approveProposal',
      target: id,
      answer: '',
    },
  }])
  let headers = { cookie: reviewer.cookie, 'content-type': 'application/json' }
  let kept = new Set<Promise<void>>()
  let reading = Promise.withResolvers<Promise<void>[]>()
  let proceed = Promise.withResolvers<void>()
  let bucket = k.env.BLOBS
  let env = {
    ...k.env,
    BLOBS: {
      ...bucket,
      get: async (...args: Parameters<typeof bucket.get>) => {
        reading.resolve([...kept])
        await proceed.promise
        return await bucket.get(...args)
      },
    },
  }
  let browser = new AbortController()
  let reply = within(
    env,
    {},
    () =>
      reachDoor(
        new Request(`https://yaks.app${REACH}/apply`, {
          method: 'POST',
          headers,
          body,
          signal: browser.signal,
        }),
        env,
        k.dir,
        { person: reviewer.person, role: null },
        clock(),
      ),
    undefined,
    {
      retain: (work) => {
        kept.add(work)
        let done = () => kept.delete(work)
        void work.then(done, done)
      },
    },
  )
  try {
    let retained = await Promise.race([reading.promise, reply.then(() => [])])
    equal(retained.length, 1)
    browser.abort()
    proceed.resolve()
    await Promise.all(retained)
    equal(await live(), 'Kids Sunday at nine')
    let version = (await k.dir.app(church, app))?.version
    let replay = await k.at('yaks.app', `${REACH}/apply`, {
      method: 'POST',
      headers,
      body,
    })
    equal(replay.status, 200)
    equal(await replay.json(), [{
      entity,
      inboxReceipt: { label: 'Approved and released' },
    }])
    equal((await k.dir.app(church, app))?.version, version)
  } finally {
    proceed.resolve()
    await (await reply).body?.cancel()
    await review.tool('app_rollback', at)
  }
})

test('the content pencil proposes wording and the role reviewer releases it', async () => {
  let host = `${space}.yaks.app`
  let base = `/${app}/`
  let pageAs = async (cookie?: string) => {
    let res = await k.at(host, base, { headers: cookie ? { cookie } : {} })
    equal(res.status, 200)
    return parseHTML(await res.text()).document
  }
  let draft = await pageAs(author.cookie)
  ok(draft.querySelector('script[data-yak-edit][data-yak-propose]'))
  equal((await pageAs()).querySelector('h1')?.textContent, 'Welcom to church')
  let save = await k.at(host, `${base}api/save`, {
    method: 'POST',
    headers: { cookie: author.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      copy: { welcome: 'Welcome to church' },
      message: 'Fix the welcome heading typo.',
    }),
  })
  equal(save.status, 200)
  let { proposal, reviewer: assigned, keys, version } = await save.json()
  assert(typeof proposal == 'string')
  equal(assigned, reviewer.person)
  equal(keys, ['welcome'])
  equal(version, undefined)
  equal((await pageAs()).querySelector('h1')?.textContent, 'Welcom to church')
  let pending = await updates()
  let source = pending.querySelector(`[data-key="${proposal}"] pre code`)
  equal(JSON.parse(source?.textContent ?? ''), { welcome: 'Welcome to church' })
  await press(pending, proposal, 'approveProposal')
  equal((await pageAs()).querySelector('h1')?.textContent, 'Welcome to church')
})
