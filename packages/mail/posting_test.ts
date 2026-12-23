import { docDoc } from '@yaks/doc'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { mailDoc } from './mod.ts'
import { type Desk, posting } from './posting.ts'

let own = 'ada.shop@books.example'
let books = (over: Partial<Desk> = {}, trusted = () => false) => {
  let vocab = loadVocab([docDoc, mailDoc])
  let desk: Desk = {
    account: () => Promise.resolve(undefined),
    preferred: () => Promise.resolve(undefined),
    holds: (a) => Promise.resolve(a.endsWith('@shop.example')),
    sends: (a) => Promise.resolve(!a.startsWith('unready')),
    ...over,
  }
  return graph({
    storage: ram(vocab),
    vocab,
    plugins: [posting({ own: () => own, desk: () => desk, trusted })],
  })
}
let from = async (g: ReturnType<typeof books>, ...letters: Bundle[]) => {
  await g.apply(letters, { trusted: true })
  let rows = await g.get(letters.map((b) => b.entity.eid))
  return (rows.at(-1)!.mail as { from: string }).from
}
let ana = { entity: { eid: '11111111-1111-4111-8111-111111111111' } }
let letter = (mail: Record<string, unknown>): Bundle => ({
  entity: { eid: '22222222-2222-4222-8222-222222222222' },
  mail,
  deliver: { to: ana.entity.eid },
})
let to = { ...ana, email: { address: 'ana@example.com' } }

test('a letter keeps the address it names only when the store may use it', async () => {
  let cases = [
    ['hello@shop.example', 'hello@shop.example'],
    ['unready@shop.example', own],
    ['forged@bank.example', own],
  ]
  for (let [asked, sent] of cases) {
    equal(await from(books(), to, letter({ from: asked })), sent, asked)
  }
  let preferred = () => Promise.resolve('shop@shop.example')
  equal(await from(books({ preferred }), to, letter({})), 'shop@shop.example')
  let account = () =>
    Promise.resolve({
      address: 'ada@gmail.example',
      connection: ana.entity.eid,
    })
  equal(await from(books({ account }), to, letter({})), 'ada@gmail.example')
})

test('an arrival keeps its sender, and its answer leaves from the address it reached', async () => {
  let host = true
  let g = books({}, () => host)
  let arrival = {
    entity: { eid: '33333333-3333-4333-8333-333333333333' },
    mail: {
      from: 'ana@example.com',
      to: 'help@shop.example',
      message_id: '<1@example.com>',
    },
  }
  equal(await from(g, to, arrival), 'ana@example.com')
  host = false
  equal(
    await from(g, letter({ reply_to: arrival.entity.eid })),
    'help@shop.example',
  )
})
