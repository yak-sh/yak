// Which provider a letter leaves through, and the address a place writes from,
// over a host's lent vault, directory and senders.
import { equal, test, throws } from '@yaks/testing'
import type { Message, Sender } from '@yaks/host/senders'
import type { Vault } from '@yaks/secrets'
import { sending } from './sending.ts'

type Env = { vault?: Vault; sink?: string; via?: string }

let memory = (): Vault => {
  let rows = new Map<string, { value: string }>()
  return {
    read: (eid: string) => Promise.resolve(rows.get(eid)),
    seal: (eid: string, row: { value: string }) => {
      rows.set(eid, row)
    },
    drop: (eid: string) => {
      rows.delete(eid)
    },
    lock: (_eid: string, run: () => unknown) => run(),
  } as unknown as Vault
}

// Ada's domain is carried by Resend, and Ben's by the host's own account.
let carried: Record<string, string> = {
  'ada.example': 'resend',
  'ben.example': 'binding',
}
let dir = {
  serves: (name: string) =>
    Promise.resolve(
      carried[name] ? { host: { mail: { name, via: carried[name] } } } : null,
    ),
}

let hosting = () => {
  let sent: { by: string; token?: string; m: Message }[] = []
  let mail = sending<Env, { via: string }>({
    apex: () => 'books.example',
    sink: (env) => env.sink,
    spared: '@bot.example',
    printed: () => false,
    via: (env) => env.via,
    vault: (env) => env.vault,
    kinds: { platform: { via: 'cloudflare' }, apps: { via: 'binding' } },
    senders: (_env, _kind, { token }) => {
      let by = (name: string): Sender => ({
        send: (m) => {
          sent.push({ by: name, ...token ? { token } : {}, m })
          return Promise.resolve({})
        },
      })
      return Promise.resolve({
        cloudflare: by('cloudflare'),
        binding: by('binding'),
        resend: by('resend'),
      })
    },
    directory: () => dir,
    connected: () =>
      Promise.resolve({
        send: (m) => {
          sent.push({ by: 'connection', m })
          return Promise.resolve({})
        },
      }),
  })
  return { mail, sent }
}

let letter = (from: string, more: Partial<Message> = {}): Message => ({
  from,
  to: 'reader@example.com',
  subject: 'Hi',
  text: 'Hi',
  html: '<p>Hi</p>',
  ...more,
})

test("the host's own letters and its places' leave by their own posts", async () => {
  let { mail, sent } = hosting()
  let post = mail.platformPost({})
  await post.send(letter('hello@bot.example'))
  await post.send(letter('ada@books.example'))
  await post.send(letter('ada@gmail.example', { connection: 'c' }))
  equal(sent.map((s) => s.by), ['cloudflare', 'binding', 'connection'])
})

test('a letter from an attached domain waits for its scoped key', async () => {
  let { mail, sent } = hosting()
  let env = { vault: memory() }
  let from = letter('clerk@ada.example')
  await throws(() => mail.outgoing(env).send(from), 'verified sender')
  await mail.setMailSender(env, 'ada.example', false, 'key')
  equal(await mail.hasMailSender(env, 'ada.example'), true)
  equal(await mail.sendsFrom(env, dir, from.from), false)
  await mail.setMailSender(env, 'ada.example', true)
  equal(await mail.sendsFrom(env, dir, from.from), true)
  await mail.outgoing(env).send(from)
  await mail.outgoing(env).send(letter('clerk@ben.example'))
  equal(sent.map(({ by, token }) => [by, token]), [
    ['resend', 'key'],
    ['binding', undefined],
  ])
  await mail.dropMailSender(env, 'ada.example')
  equal(await mail.hasMailSender(env, 'ada.example'), false)
})

test('a sink takes every letter but one to the spared addresses alone', async () => {
  let { mail, sent } = hosting()
  let post = mail.outgoing({ sink: 'owner@example.com' })
  await post.send(letter('ada@books.example', { bcc: ['cy@example.com'] }))
  await post.send(letter('ada@books.example', { to: 'one@bot.example' }))
  await post.send(
    letter('ada@books.example', {
      to: 'one@bot.example',
      cc: 'cy@example.com',
    }),
  )
  equal(sent.map(({ m }) => [m.to, m.cc, m.bcc]), [
    ['owner@example.com', undefined, undefined],
    ['one@bot.example', undefined, undefined],
    ['owner@example.com', undefined, undefined],
  ])
})

test('an Operator writes from its verified domain, apart from an app of its name', async () => {
  let { mail } = hosting()
  let env = { vault: memory() }
  let ada = { eid: 'a', slug: 'ada' }
  let reads = (app: unknown) => ({
    sendingMail: () =>
      Promise.resolve({ slug: 'cookbook', domains: ['ada.example'] }),
    answeringApp: () => Promise.resolve(app),
  })
  equal(await mail.operatorAddress(env, reads(null), ada), 'ada@books.example')
  await mail.setMailSender(env, 'ada.example', true, 'key')
  equal(await mail.operatorAddress(env, reads(null), ada), 'ada@ada.example')
  equal(
    await mail.operatorAddress(env, reads({}), ada),
    'ada+operator@ada.example',
  )
  equal(
    await mail.appAddress(env, reads(null), 'a', 'c'),
    'cookbook@ada.example',
  )
})
