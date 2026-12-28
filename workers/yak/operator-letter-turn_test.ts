// A member who writes to their space's Operator is answered by a letter with
// the turn's answer, never a line it said on the way (T-7587); and their
// emailed yes to an approval it asked them is their tap, where a text is not.
import { receive } from '@yaks/operator/operator-receive'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Binding } from '@yaks/cloudflare-mail'
import type { Item, Request } from '@yaks/model'
import { line } from '@yaks/query'
import { mailFrom } from '@yaks/platform/host'
import { directoryOf } from './directory.ts'
import { platform } from './testing.ts'
import {
  operatorModel,
  overheard,
  promptOf,
} from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { arrived, reading } from './mail-arrivals.ts'
import type { Inbound } from './env.ts'

let operatorService = await hostedOperatorService()

let { env } = platform('operator-letter-turn')
let dir = directoryOf(env.STORE)
let [person, eid] = [crypto.randomUUID(), crypto.randomUUID()]
await dir.apply({
  entities: [
    {
      entity: { eid: person },
      person: {},
      doc: { title: 'Ada' },
      email: { address: 'ada@example.com' },
    },
    { entity: { eid }, space: { slug: 'hall', store: 'hall' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'editor' },
    },
  ],
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })

let letters: Parameters<Binding['send']>[0][] = []
env.MAIL = {
  send: (letter) => {
    letters.push(letter)
    return Promise.resolve({ messageId: `sent-${letters.length}` })
  },
} satisfies Binding

let call = (name: string, args: unknown): Item => ({
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
})
let said = (text: string): Item => ({ kind: 'assistant', text })
let theirs = (r: Request) => {
  let words = r.items.findLast((i) => i.kind == 'user')
  return words?.kind == 'user' ? words.text : ''
}
// The decision the note beside their words lists as `title`.
let idOf = (r: Request, title: string) =>
  promptOf(r).match(new RegExp(`- (\\S+): ${title}`))?.[1]

// Each turn on a notice says a line beside its call, then its answer: asked
// to post one, it reads the notice someone else wrote, then asks their
// approval; told yes, it records their answer.
let turn = (r: Request): Item[] => {
  let [, yes, notice] = theirs(r).match(/(Yes, )?[Pp]ost (\w+) notice/) ?? []
  let results = r.items.slice(r.items.findLastIndex((i) => i.kind == 'user'))
    .filter((i) => i.kind == 'result').length
  let title = `Post ${notice}`
  return !notice ? [said('Done.')] : yes
    ? results ? [said('Done.')] : [
      said('Recording your answer.'),
      call('decision_relay', { decision: idOf(r, title), choice: 'Approve' }),
    ]
    : [
      [said("I'll check the notice first."), call('graph_query', written)],
      [
        call('approval_request', {
          tool: 'task_new',
          args: { title },
          say: title,
        }),
      ],
      [said('Tap Approve on it.')],
    ][results]
}
let service = operatorService(
  env,
  { person, role: 'editor', space: eid },
  operatorModel((req) =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: turn(req),
      cost: 0.001,
    })
  ),
)
env.BUILDER = service.binding
let { store } = service
let written = await overheard(store)

// A letter from Ada that her domain vouches for, to the space's address.
let to = mailFrom('hall', null, env)
let letter = (words: string): Inbound => {
  let headers = new Headers({
    From: 'Ada <ada@example.com>',
    To: to,
    Subject: words,
    'Message-ID': `<${crypto.randomUUID()}@example.com>`,
    'Content-Type': 'text/plain',
    'Authentication-Results':
      'mx.cloudflare.net; dmarc=pass header.from=example.com; dkim=pass',
  })
  return {
    from: 'ada@example.com',
    to,
    headers,
    raw: new Response(
      [...headers].map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n' +
        words,
    ).body!,
    setReject: () => {},
  }
}
let write = async (words: string) => {
  let before = letters.length
  await arrived(await reading(letter(words), env), env)
  await service.drain()
  return letters.slice(before).filter((l) =>
    l.to == 'ada@example.com' && /^Re: /.test(l.subject ?? '')
  ).map((l) => l.text!.split('\n\n')[0])
}
let task = async (title: string) =>
  (await store.g.read(line`.task .doc.title=${title}`)).length

let asked = await write('Post brush notice')
let answered = await write('Yes, post brush notice')
// Asked by letter, then answered yes by a text from their number.
await write('Post leaf notice')
await receive(
  store,
  { space: eid, person, channel: 'text', address: '+15555550100' },
  'Yes, post leaf notice',
)
await service.drain()
let [leaf] = (await store.g.read('.operator_approval&*')).filter((b) =>
  (b.operator_approval as { args: { title: string } }).args.title ==
    'Post leaf'
)

test("a member's letter is answered with its turn's answer, not a line said beside a call", () => {
  assertEquals([asked, answered], [['Tap Approve on it.'], ['Done.']])
})

test('their emailed yes to an approval is their tap: its act runs', async () => {
  assertEquals(await task('Post brush'), 1)
})

test('a text answers no approval: its act waits for the tap', async () => {
  assertEquals([await task('Post leaf'), !!leaf.decided], [0, false])
})
