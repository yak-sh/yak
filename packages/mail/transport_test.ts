// A transport's choice of sender, per letter, by the domain it is from.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { Unsent } from '@yaks/host/senders'
import type { Sender } from './send.ts'
import { stash } from './stash.ts'
import { post } from './transport.ts'

let waits = (why: string): Sender => ({
  send: () => Promise.reject(new Error('sent while waiting')),
  waiting: () => why,
})

// The transport that sends books.example's letters through `cloudflare`.
let routed = (senders: Record<string, Sender>) =>
  post({ via: 'resend', domains: { 'Books.example': 'cloudflare' } }, {
    senders,
  })

let from = (sender: Sender | undefined, address: string) =>
  sender!.send({
    from: address,
    to: 'a@b.example',
    subject: 's',
    text: 't',
    html: '',
  })

test('a letter leaves through the sender its From domain names, else via', async () => {
  let resend = stash(), cloudflare = stash()
  let { sender } = routed({ resend, cloudflare })
  for (
    let address of [
      'hello@books.example',
      'ops@bot.example',
      'HELLO@BOOKS.EXAMPLE',
    ]
  ) await from(sender, address)
  assertEquals(resend.sent.map((m) => m.from), ['ops@bot.example'])
  assertEquals(cloudflare.sent.map((m) => m.from), [
    'hello@books.example',
    'HELLO@BOOKS.EXAMPLE',
  ])
})

test('a letter whose own sender waits is unsent; the rest still send', async () => {
  let resend = stash()
  let { sender } = routed({ resend, cloudflare: waits('no token yet') })
  await assertRejects(
    () => from(sender, 'hello@books.example'),
    Unsent,
    'no token yet',
  )
  await from(sender, 'ops@bot.example')
  assertEquals(resend.sent.length, 1)
})

test('letters wait as a whole only when no sender can send', () => {
  assertEquals(
    routed({ resend: waits('no key'), cloudflare: waits('no token') }),
    { waiting: 'no key' },
  )
})
