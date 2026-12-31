import { markOf } from '@yaks/mail/sent'
import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail'
import { ram } from '@yaks/ram'
import { ramVault } from '@yaks/secrets'
import { CallError } from '@yaks/tools/errors'
import { loadVocab } from '@yaks/vocab'
import { gmailTools } from './gmail-outbox.ts'
import gmail from './vocab/gmail-mailbox.vocab.json' with { type: 'json' }

let vocab = loadVocab([docDoc, mailDoc, {
  $defs: {
    gmail_outbox: gmail.$defs.gmail_outbox,
    space: { component: true, type: 'object', properties: {} },
    app: { component: true, type: 'object', properties: {} },
  },
}])
let g = graph({ vocab, storage: ram(vocab) })
let ctx = {
  graph: {
    read: g.read,
    apply: (patch: Parameters<typeof g.apply>[0]) =>
      g.apply(patch, { trusted: true }),
  },
  vault: ramVault(),
}
let owner = { writer: mint(), space: mint() }
let send = {
  connection: {
    entity: { eid: mint() },
    connection: { account: 'sender@example.org' },
  },
  sign: (text: string) => Promise.resolve(text),
}
let run = async (
  tools: ReturnType<typeof gmailTools>,
  name: string,
  args: Record<string, unknown>,
) => JSON.parse(String(await tools.find((t) => t.name == name)!.run(args)))
let letter = { to: ['one@example.org'], text: 'My draft', subject: 'Hi' }
let sent = await run(gmailTools(ctx, owner, send), 'gmail_send', letter)
let id = { letter: sent.letter }

// An Operator's turn lends where else its recipients were written to.
let earlier = mint()
let other = {
  read: () => [],
  messages: () =>
    Promise.resolve([{
      entity: { eid: earlier },
      mail: { from: 'percy@x.example', at: '2026-12-01T00:00:00.000Z' },
      doc: { title: 'From the Operator', body: 'Shall we say Tuesday?' },
    }]),
}
let lent = gmailTools(ctx, owner, { ...send, heard: [other] })
  .find((t) => t.name == 'gmail_send')!
let shown = String(await lent.run(letter))
let resent = JSON.parse(
  String(await lent.run({ ...letter, seen: markOf(shown) })),
)

test('a lent send shows its recipient’s Gmail and other letters, then sends once they are read', () => {
  assertEquals(
    [letter.text, 'Shall we say Tuesday?'].map((w) => shown.includes(w)),
    [true, true],
  )
  // The earlier letter, and the draft.
  assertEquals(shown.split(letter.text).length, 3)
  assertEquals(!!resent.letter && resent.letter != sent.letter, true)
})

test('a disconnected writer can still check and withdraw their queued Gmail letter', async () => {
  let offline = gmailTools(ctx, owner)
  assertEquals(await run(offline, 'gmail_delivery', id), sent)
  let kept = await run(offline, 'gmail_unsend', id)
  assertEquals(kept.draft.text, letter.text)
  assertEquals(await run(offline, 'gmail_delivery', id), kept)
})

test('a letter id grants no access to another writer, space, app or connection', async () => {
  for (
    let other of [{ writer: mint() }, { space: mint() }, { app: mint() }, {
      only: mint(),
    }]
  ) {
    let tools = gmailTools(ctx, { ...owner, ...other })
    await assertRejects(() => run(tools, 'gmail_unsend', id), CallError)
  }
})
