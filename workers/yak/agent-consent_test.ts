import { parseHTML } from 'linkedom'
import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import {
  AGENT_PREFIX,
  agentApproval,
  agentOf,
} from '@yaks/connector/agent-token'
import { sign } from '@yaks/identity/token'
import { hostCookie } from '@yaks/identity/browser-cookie'
import { answer } from './apex.ts'
import { seeded } from './serving-data-probe.ts'
import { ADA, SECRET } from '../../packages/identity/testing.ts'
import { declared } from './directory-fixture.ts'
import { platform } from './testing.ts'

test('an app reader must approve a scope on the platform before an agent gets a token', async () => {
  await using p = platform(SECRET)
  let { env } = p
  let { app, dir, space } = await seeded(env, 'private')
  let other = mint()
  await dir.stamp({ entities: [{ entity: { eid: other }, person: {} }] })
  let url = new URL(agentApproval(app.eid), 'https://yaks.app')
  let browser = async (person: string, via = 'phone') =>
    hostCookie(
      await sign({
        person,
        via,
        space: null,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }, SECRET),
      3600,
    ).split(';')[0]
  let open = (cookie = '', consent?: string) =>
    answer(
      new Request(url, {
        headers: { cookie },
        ...consent != null
          ? { method: 'POST', body: new URLSearchParams({ consent }) }
          : {},
      }),
      env,
    )

  let login = await open()
  equal(login.status, 303)
  equal(
    new URL(login.headers.get('location')!).searchParams.get('return'),
    url.href,
  )
  equal((await open(await browser(other))).status, 404)
  await declared(env, space, app, {
    vocab: {},
    tools: {
      quote: {
        description: 'Quote',
        input: {},
        floor: 'person',
        worker: '/quote',
      },
    },
  })
  let customer = await open(await browser(other))
  equal(customer.status, 200)
  let customerPage = parseHTML(await customer.text()).document
  equal(customerPage.querySelectorAll('input[name=consent]').length, 1)
  let cookie = await browser(ADA)
  let offered = await open(cookie)
  equal(offered.status, 200)
  let html = await offered.text()
  ok(!html.includes(AGENT_PREFIX))
  let { document } = parseHTML(html)
  let choices = document.querySelectorAll<HTMLInputElement>(
    'input[name=consent]',
  )
  equal(choices.length, 2)
  for (let [index, choice] of [...choices].entries()) {
    let res = await open(cookie, choice.value)
    equal(res.status, 200)
    ok(res.headers.get('cache-control')?.includes('no-store'))
    let { document } = parseHTML(await res.text())
    let token = document.querySelector('.Copy_Text')!.textContent!
    let grant = await agentOf(SECRET, token, app.eid)
    equal(grant?.person, ADA)
    equal(grant?.write, index == 1)
  }
  equal((await open(cookie, '')).status, 403)
  equal(
    (await open(await browser(ADA, 'laptop'), choices[1].value)).status,
    403,
  )
})
