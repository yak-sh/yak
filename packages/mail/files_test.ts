// A letter with files, from the tool that writes it to the sender it leaves by.
import { equal, match, ok, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, graph, mint, type Taken } from '@yaks/graph'
import { effects as registry } from '@yaks/effects'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docs } from '@yaks/doc'
import { artifactDoc, encode, memoryBlobs } from '@yaks/blob'
import { filed } from '@yaks/blob/upload'
import { filesFrom, MOST } from './files.ts'
import { mailbox } from './plugin.ts'
import { runs } from './tools.ts'
import { stash } from './stash.ts'
import { club, noon } from './testing.ts'

let vocab = loadVocab([...club.docs, artifactDoc])
let pdf = encode('%PDF-1.4 a signed form')

let office = async () => {
  let blobs = memoryBlobs()
  let post = stash()
  let fx = registry(vocab, {
    write: (b) => g.apply(b, { trusted: true }),
    report: () => {},
  })
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [
      fx,
      docs(),
      mailbox({
        sender: post,
        effects: fx,
        now: noon,
        files: filesFrom(blobs),
      }),
    ],
  })
  let file = await filed(
    (q) => g.read(q as Taken),
    { store: blobs },
    pdf,
    'application/pdf',
    'Form 3372.pdf',
  )
  await g.apply(file.bundles, { trusted: true })
  let run = async (tool: string, args: Comp) =>
    await runs()[tool]({
      entity: { eid: mint() },
      call: { args },
      created: { by: 'desk' },
    }, g) as Bundle[]
  let send = (args: Comp) =>
    run('mail_send', {
      to: 'ana@elsewhere.example',
      from: 'hello@books.example',
      subject: 'The form',
      body: 'Attached.',
      ...args,
    })
  return { g, blobs, post, file, run, send }
}

let sent = await office()
let link = `/blob/${sent.file.path}`
let landed = await sent.g.apply(await sent.send({ attachments: [link] }))
let letter = landed.find((b) => b.mail)!

test('a letter leaves with the files it was given, by name, type and bytes', () => {
  equal(sent.post.last()?.attachments, [
    { name: 'Form 3372.pdf', type: 'application/pdf', bytes: pdf },
  ])
})

test('its thread shows each file', async () => {
  let shown = await sent.run('mail_show', { letter: letter.entity.eid })
  let words = shown.map((b) => (b.content as Comp)?.body ?? '').join('')
  match(words, /attached Form 3372\.pdf \(22 B\) \/blob\/[0-9a-f]{64}/)
})

let plain = await office()
test('a letter with no files carries none', async () => {
  await plain.g.apply(await plain.send({}))
  equal(plain.post.last()?.attachments, undefined)
})

let answering = await office()
await answering.g.apply([{
  entity: { eid: 'ana' },
  email: { address: 'a@b.c' },
}, {
  entity: { eid: 'first' },
  doc: { title: 'Hi' },
  mail: { from: 'hello@books.example' },
  deliver: { to: 'ana' },
}])
test('a reply carries files too', async () => {
  let args = {
    letter: 'first',
    body: 'Here.',
    attachments: [answering.file.sha],
  }
  let held = await answering.run('mail_reply', args)
  let seen = /seen[^0-9a-f]+([0-9a-f]{8,})/.exec(JSON.stringify(held))?.[1]
  await answering.g.apply(
    held.some((b) => b.mail)
      ? held
      : await answering.run('mail_reply', { ...args, seen }),
  )
  equal(answering.post.last()?.attachments?.length, 1)
})

let refusing = await office()
test('a file that is not kept, or files past the limit, are refused before anything is written', async () => {
  await throws(() => refusing.send({ attachments: ['form.pdf'] }), 'no file')
  let eid = 'c'.repeat(64)
  await refusing.g.apply([{
    entity: { eid },
    artifact: { address: eid, media_type: 'application/zip', size: MOST + 1 },
  }], { trusted: true })
  await throws(() => refusing.send({ attachments: [eid] }), 'at most')
})

let lost = await office()
test('a letter whose file is gone bounces, and never leaves without it', async () => {
  let rows = await lost.send({ attachments: [lost.file.sha] })
  await lost.blobs.drop?.([lost.file.sha], [])
  await lost.blobs.remove?.(lost.file.sha)
  await lost.g.apply(rows)
  let [row] = await lost.g.read('.mail&*')
  ok(String((row.bounced as Comp)?.reason).includes('is gone'))
  equal(lost.post.sent.length, 0)
})
