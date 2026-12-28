// A visitor's chat on an app's page: the Operator can alert the person in it,
// and the alert opens the app with that chat.
import { receive } from '@yaks/operator/operator-receive'
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Binding } from '@yaks/cloudflare-mail'
import type { Item, Request } from '@yaks/model'
import { CONTENT_CHAT } from '@yaks/operator/operator-panel'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { declared } from './testing.ts'
import { present } from './whereabouts.ts'

let operatorService = await hostedOperatorService()

let { env } = platform('app-chat-notice')
let dir = directoryOf(env.STORE)
let owner = crypto.randomUUID(), visitor = crypto.randomUUID()
let eid = crypto.randomUUID(), app = crypto.randomUUID()
await dir.apply({
  entities: [
    { entity: { eid: owner }, person: {} },
    {
      entity: { eid: visitor },
      person: {},
      email: { address: 'bo@bot.yak.sh' },
    },
    { entity: { eid }, space: { slug: 'ana', store: 'ana' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: owner, space: eid, role: 'owner' },
    },
    {
      entity: { eid: app },
      app: { slug: 'recipes', space: eid, store: 'ana/recipes', version: 1 },
    },
    {
      entity: { eid: crypto.randomUUID() },
      grant: { app, person: visitor, access: 'viewer' },
    },
  ],
}, { 'x-yak-person': owner, 'x-yak-role': 'owner' })
let space = (await dir.at(eid))!
await declared(env, space, (await dir.app(space, 'recipes'))!)

let letters: Parameters<Binding['send']>[0][] = []
env.MAIL = {
  send: (letter: Parameters<Binding['send']>[0]) => {
    letters.push(letter)
    return Promise.resolve({ messageId: `sent-${letters.length}` })
  },
}

let asked: Request[] = []
let answers: Item[][] = [
  [{
    kind: 'call',
    id: crypto.randomUUID(),
    name: 'notification_send',
    args: JSON.stringify({
      subject: 'Recipes: your answer',
      text: 'I found the soup you asked about.',
    }),
  }],
  [{ kind: 'assistant', text: 'It is the lentil soup.' }],
]
let service = operatorService(
  env,
  { person: visitor, space: eid, role: null },
  operatorModel((req) => {
    asked.push(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: answers.shift() ?? [{ kind: 'assistant', text: 'Done.' }],
      cost: 0.001,
    })
  }),
)
env.BUILDER = service.binding
await receive(
  service.store,
  { space: eid, person: visitor, channel: CONTENT_CHAT, about: app },
  'Which soup was it?',
)
await service.drain()

// Back on the chat and looking at it, they ask once more.
await present(env, {
  person: visitor,
  channel: 'operator',
  place: eid,
  state: 'here',
})
answers.push(
  [{
    kind: 'call',
    id: crypto.randomUUID(),
    name: 'notification_send',
    args: JSON.stringify({ subject: 'Recipes', text: 'The leek one too.' }),
  }],
  [{ kind: 'assistant', text: 'And the leek one.' }],
)
await receive(
  service.store,
  { space: eid, person: visitor, channel: CONTENT_CHAT, about: app },
  'Any other?',
)
await service.drain()

test('a notice to someone looking at the chat says it was not sent', () => {
  assertStringIncludes(
    JSON.stringify(asked.at(-1)!.items),
    'not sent: they are looking at this conversation',
  )
})

test("a visitor's app chat is heard as theirs, signed in", () => {
  let read = JSON.stringify(asked[0].items)
  assertStringIncludes(read, 'verified: signed in')
})

test("a visitor's app chat alerts them, opening the app with the chat", () => {
  assertEquals(letters.map((l) => [l.to, l.subject]), [
    ['bo@bot.yak.sh', 'Recipes: your answer'],
  ])
  let text = String(letters[0].text)
  assertStringIncludes(text, 'I found the soup you asked about.')
  assertStringIncludes(text, '/recipes/?_yak_chat=1')
  assertEquals(text.includes('/ana/updates'), false)
})
