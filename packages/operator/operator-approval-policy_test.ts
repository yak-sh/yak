// A tool whose calls each say what they wait for (`api_call`, by the service
// it reaches): one that waits runs on the account holder's own words and asks
// them on anyone else's, and one that waits for nothing runs.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'
import type { Tool, ToolContext } from '@yaks/session'
import {
  agreed,
  confirming,
  type Spending,
} from './operator-approval-policy.ts'

let ann = crypto.randomUUID(), bob = crypto.randomUUID()
let session = crypto.randomUUID()

let api: Tool & Spending = {
  name: 'api_call',
  description: 'Call an API',
  parameters: { type: 'object' },
  run: () => 'sent',
  spending: {
    name: 'api_call',
    spends: [],
    of: (args) =>
      Promise.resolve(
        args.start ? { say: 'Start an ad: POST /ads', by: ann } : undefined,
      ),
    run: () => 'sent with a yes',
  },
}

let said = (by: string, more = {}) =>
  [{
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq: 1 },
    content: { body: 'Start it' },
    created: { by },
    ...more,
  }] as unknown as Bundle[]

let run = async (person: string, args: object, entries = said(person)) => {
  let asked: { say: string; of?: string }[] = []
  let [tool] = confirming(
    [api],
    (act) => (asked.push(act), Promise.resolve('asked')),
    { known: () => Promise.resolve(true), person, role: 'owner' },
    () => undefined,
  )
  let answer = await tool.run({ ...args }, {
    entries: () => Promise.resolve(entries),
  } as unknown as ToolContext)
  return [answer, asked.map((a) => [a.say, a.of])]
}

test('a call that waits for nothing runs as it is', async () => {
  equal(await run(bob, {}), ['sent', []])
})

test('a call that waits runs on the account holder’s own words', async () => {
  equal(await run(ann, { start: true }), ['sent with a yes', []])
})

test('a call that waits asks its account holder on anyone else’s words', async () => {
  let ask = ['asked', [['Start an ad: POST /ads', ann]]]
  equal(await run(bob, { start: true }), ask)
  let agent = said(ann, { entry: { session, seq: 1, from: 'an agent' } })
  equal(await run(ann, { start: true }, agent), ask)
})

test('once approved, the call goes out with its yes', async () => {
  equal(await agreed(api).run({ start: true }), 'sent with a yes')
})

test('turning an app’s chat on waits for a yes even on the owner’s own words; turning it off runs', async () => {
  let asked: string[] = []
  let [set, request] = confirming(
    [{
      name: 'app_set',
      description: 'Set an app',
      parameters: { type: 'object' },
      run: () => 'ran',
    }],
    (act) => (asked.push(act.say), Promise.resolve('asked')),
    { known: () => Promise.resolve(true), person: ann, role: 'owner' },
    () => undefined,
  )
  let own = {
    entries: () => Promise.resolve(said(ann)),
  } as unknown as ToolContext
  let on = { app: 'notes', chat: 'signed-in' }
  equal(await set.run(on, own), 'asked')
  equal(
    await request.run({ tool: 'app_set', args: on, say: 'Turn it on' }, own),
    'asked',
  )
  let say =
    'Let signed-in people chat in the app notes using the space’s model budget'
  equal(asked, [say, say])
  equal(await set.run({ app: 'notes', chat: 'off' }, own), 'ran')
  equal(await set.run({ app: 'notes', access: 'public' }, own), 'ran')
  equal(asked.length, 2)
})

test('letting an Operator into another space asks even on the owner’s own words, naming who can then use it', async () => {
  let at = (title: string, operator: string) =>
    ({ eid: title, slug: title.toLowerCase(), title, operator }) as Space
  let admit = (others: boolean, args: object) => {
    let asked: string[] = []
    let [tool] = confirming(
      [{
        name: 'operator_admit',
        description: 'Let an Operator in',
        parameters: { type: 'object' },
        run: () => 'ran',
      }],
      (act) => (asked.push(act.say), Promise.resolve('asked')),
      {
        known: () => Promise.resolve(true),
        person: ann,
        role: 'owner',
        admitting: () =>
          Promise.resolve({
            space: at('Catering', 'Reed'),
            operator: at('Bakery', 'Hazel'),
            role: 'editor',
            others,
          }),
      },
      () => 'self',
    )
    return Promise.resolve(tool.run({ space: 'catering', ...args }, {
      entries: () => Promise.resolve(said(ann)),
    } as unknown as ToolContext)).then(
      (answer) => [answer, asked],
      (e: Error) => [e.message, asked],
    )
  }
  let why = 'to fix the spring menu.'
  let ask =
    'Let Hazel, Bakery’s Operator, make changes in Catering to fix the spring menu'
  equal(await admit(false, { why }), ['asked', [ask]])
  for (let said of ['Fix the spring menu', 'To fix the spring menu']) {
    equal(await admit(false, { why: said }), ['asked', [ask]])
  }
  equal(await admit(true, { why }), ['asked', [
    `${ask}, whenever anyone who can edit Bakery asks`,
  ]])
  equal(String((await admit(false, {}))[0]).startsWith('Say in why'), true)
  equal(await admit(false, { remove: true }), ['ran', []])
})
