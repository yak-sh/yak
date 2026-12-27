import { type Comp, mint } from '@yaks/graph'
import { equal, ok, test, throws } from '@yaks/testing'
import { valueIn } from '@yaks/tools/value'
import { extensionRun } from './managed-identity.ts'
import { extensionSite } from './managed-sites.ts'
import { type Browsing, runs } from './tools.ts'

let person = mint(), connection = mint(), eid = mint()
let space = { slug: 'browser', eid }
let principal = { person, space: eid, agent: 'agent', conversation: 'chat' }
let fixture = (mode = 'agent') => {
  let act: unknown[] = []
  let ids: string[] = []
  let browsers: Browsing = {
    person,
    apex: 'example.test',
    call: mint(),
    available: true,
    agent: () => principal.agent,
    conversation: principal.conversation,
    pages: () => ({ connections: '/connections', operator: '/chat' }),
    enrolled: () => Promise.resolve([]),
    migrate: () => Promise.resolve(),
    login: (id) =>
      Promise.resolve(
        id == connection
          ? {
            connection,
            name: 'example',
            row: { entity: { eid: id } },
            site: extensionSite('example.test'),
          }
          : undefined,
      ),
    logins: () => Promise.resolve([]),
    machine: () => Promise.resolve({ id: mint(), relay: 'relay' }),
    start: ({ id }) => {
      ids.push(id)
      return Promise.resolve({ value: { mode }, refusal: null })
    },
    act: (...args) => {
      act.push(args)
      return Promise.resolve({ value: { mode: 'closed' }, refusal: null })
    },
    watched: () => Promise.resolve(),
    keep: () => Promise.reject(new Error('Unexpected download')),
  }
  let tools = runs(null, {
    reach: { space: () => Promise.resolve({ space }), browsers },
  })
  let call = (tool: string, args: Record<string, unknown>) =>
    tools[tool]({ entity: { eid: mint() }, call: { args } }, {} as never)
  return { call, act, ids }
}

for (let mode of ['agent', 'challenge', 'extension']) {
  test(`browser_start names the connection and browser_act routes by run alone (${mode})`, async () => {
    let { call, act, ids } = fixture(mode == 'extension' ? 'agent' : mode)
    let answer = await call(
      'browser_start',
      mode == 'extension'
        ? { extension: 'https://example.test/build.zip' }
        : { connection },
    )
    let run = valueIn(answer)?.run as string
    let expected = mode == 'extension' ? extensionRun(principal) : connection
    ok(
      String((answer[0].content as Comp)?.body).includes(
        `Connection: ${expected}`,
      ),
    )
    ok(String((answer[0].content as Comp)?.body).includes(run))
    await call('browser_act', { run, action: { kind: 'close' } })
    equal(act, [[expected, principal, ids[0], { kind: 'close' }, true]])
    await throws(
      () =>
        call('browser_act', {
          run,
          connection: mint(),
          action: { kind: 'close' },
        }),
      /does not match/,
    )
    equal(act.length, 1)
  })
}

test('an older browser run reference still accepts its explicit connection', async () => {
  let { call, act } = fixture()
  let run = mint()
  await call('browser_act', { run, connection, action: { kind: 'close' } })
  equal(act, [[connection, principal, run, { kind: 'close' }, true]])
})
