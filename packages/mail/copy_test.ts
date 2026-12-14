// The owner's Bcc: what goes out to somebody else is Bcc'd to him, and what
// comes back answering it is copied to him in the same thread. Mail with the
// graph's own side (`internal`), such as a test account's with the platform it
// checks, is neither.

import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { effects as registry } from '@yaks/effects'
import { docDoc, docs } from '@yaks/doc'
import { loadVocab } from '@yaks/vocab'
import { mailDoc } from './comp.ts'
import { mailbox } from './plugin.ts'
import { stash } from './stash.ts'
import { effects } from './effects.ts'
import { copyEid } from './copy.ts'

let vocab = loadVocab([docDoc, mailDoc])
let post = stash()
let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
fx.handle(effects({ vocab, senders: { post } }, {
  sender: { via: 'post' },
  bcc: ['jeff@yak.sh'],
  domain: 'books.example',
  internal: ['books.example', 'app.example'],
}))
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [fx, docs(), mailbox({ domain: 'books.example' })],
})
let get = async (eid: string) => (await g.get([eid]))[0] as Bundle | undefined
let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp
let sent = (subject: string) => post.sent.find((m) => m.subject == subject)

let out = (eid: string, to: string, from = 'hello@books.example'): Bundle => ({
  entity: { eid },
  doc: { title: eid, body: 'Proofs attached.' },
  mail: { from },
  deliver: { to },
})
let back = (eid: string, from: string, reply_to: string): Bundle => ({
  entity: { eid },
  doc: { title: `Re: ${reply_to}`, body: 'Looks good.' },
  mail: {
    from,
    to: 'hello@books.example',
    message_id: `${eid}@else.example`,
    reply_to,
  },
})

await g.apply([
  { entity: { eid: 'neal' }, email: { address: 'neal@else.example' } },
  { entity: { eid: 'jeff' }, email: { address: 'jeff@yak.sh' } },
  { entity: { eid: 'desk' }, email: { address: 'desk@app.example' } },
  out('to-neal', 'neal'),
  out('to-jeff', 'jeff'),
  out('to-desk', 'desk', 'probe@books.example'),
], { trusted: true })
await g.apply([
  back('neal-answers', 'neal@else.example', 'to-neal'),
  back('jeff-answers', 'jeff@yak.sh', 'to-neal'),
  back('neal-answers-jeff', 'neal@else.example', 'to-jeff'),
  back('desk-answers', 'desk@app.example', 'to-desk'),
  back('desk-answers-neal', 'desk@app.example', 'to-neal'),
], { trusted: true })

test('a letter to somebody else leaves Bcc’d to the owner', () => {
  equal(sent('to-neal')?.bcc, ['jeff@yak.sh'])
})

test('a letter to the owner himself is not doubled', () => {
  equal(sent('to-jeff')?.bcc, undefined)
})

test('a reply to it is copied to the owner, threaded on the letter he holds', async () => {
  let copy = await get(copyEid('neal-answers'))
  equal(comp(copy, 'deliver').to, 'jeff')
  equal(comp(copy, 'mail').reply_to, 'to-neal')
  equal(comp(copy, 'mail').from, 'hello@books.example')
  let m = sent('Re: to-neal')
  equal(m?.to, 'jeff@yak.sh')
  equal(m?.replyTo, comp(await get('to-neal'), 'mail').message_id)
  equal(m?.text.startsWith('neal@else.example replied'), true)
  equal(m?.bcc, undefined)
})

test('the owner’s own reply, or a reply on his thread, is not copied', async () => {
  equal(await get(copyEid('jeff-answers')), undefined)
  equal(await get(copyEid('neal-answers-jeff')), undefined)
})

test('a test account’s mail with the graph’s own side stays in the graph', async () => {
  equal(sent('to-desk')?.to, 'desk@app.example')
  equal(sent('to-desk')?.bcc, undefined)
  equal(await get(copyEid('desk-answers')), undefined)
  equal(await get(copyEid('desk-answers-neal')), undefined)
})
