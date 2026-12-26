import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import PostalMime from 'postal-mime'
import { fromBase64url, toBase64url } from '@yaks/fp'
import { AwaitingSender } from '@yaks/host/senders'
import {
  gmailLetter,
  gmailPoll,
  gmailSend,
  gmailSender,
  gmailStart,
} from './gmail.ts'

let primary = 'mailer@workspace.example'
let mailFrom = 'tester@example.net'
let as = { sendAs: [{ sendAsEmail: primary, isPrimary: true }] }
let raw = toBase64url(new TextEncoder().encode(
  `From: ${mailFrom}\r\nTo: ${primary}\r\nSubject: Test\r\n\r\nBody\r\n`,
))
let at = (days: number) => new Date(Date.UTC(2026, 11, days)).toISOString()

test('Gmail includes one-click unsubscribe alongside automatic reply headers', () => {
  let raw = gmailLetter({
    from: primary,
    to: mailFrom,
    subject: 'Guide',
    text: 'Welcome',
    html: '<p>Welcome</p>',
    automatic: true,
    replyTo: ' prior@example.net\r\n',
    unsubscribe: 'https://books.example/leave',
  })
  let headers =
    new TextDecoder().decode(fromBase64url(raw)).split('\r\n\r\n')[0]
  assertStringIncludes(headers, 'In-Reply-To: <prior@example.net>')
  assertStringIncludes(headers, 'Auto-Submitted: auto-replied')
  assertStringIncludes(
    headers,
    'List-Unsubscribe: <https://books.example/leave>',
  )
  assertStringIncludes(
    headers,
    'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
  )
})

test('Gmail recovers expired history without reading mail from before activation', async () => {
  let calls: string[] = []
  let history = '100'
  let fetched = async (req: Request): Promise<Response> => {
    await Promise.resolve()
    let u = new URL(req.url)
    let path = u.pathname.replace('/gmail/v1/users/me', '')
    calls.push(path + u.search)
    if (path == '/profile') {
      return Response.json({ emailAddress: primary, historyId: history })
    }
    if (path == '/history') return new Response(null, { status: 404 })
    if (path == '/messages' && !u.searchParams.has('pageToken')) {
      assertEquals(
        u.searchParams.get('q'),
        `after:${Date.parse(at(3)) / 1000 - 1}`,
      )
      return Response.json({
        messages: [{ id: 'old' }],
        nextPageToken: 'page-2',
      })
    }
    if (path == '/messages') {
      assertEquals(u.searchParams.get('pageToken'), 'page-2')
      return Response.json({ messages: [{ id: 'new' }] })
    }
    if (path == '/settings/sendAs') return Response.json(as)
    let id = u.pathname.split('/').at(-1)
    if (u.searchParams.get('format') == 'raw') {
      assertEquals(id, 'new')
      return Response.json({ raw })
    }
    return Response.json({
      internalDate: String(Date.parse(at(id == 'new' ? 4 : 1))),
    })
  }
  let cursor = await gmailStart(fetched, primary, at(2))
  assertEquals(calls, ['/profile'])
  history = '200'
  let kept: unknown[] = []
  let end = await gmailPoll(
    fetched,
    primary,
    { ...cursor, through: at(3) },
    at(4),
    (id, mail) => {
      kept.push([id, mail.from, mail.to, mail.text.trim()])
      return Promise.resolve()
    },
  )
  assertEquals(end, { since: at(2), through: at(4), history: '200' })
  assertEquals(kept, [['new', mailFrom, primary, 'Body']])
})

test('Gmail never submits from an unverified alias', async () => {
  let calls: string[] = []
  let sender = gmailSender((req) => {
    calls.push(new URL(req.url).pathname)
    return Promise.resolve(Response.json(as))
  }, primary)
  await assertRejects(
    () =>
      sender.send({
        from: 'other@workspace.example',
        to: mailFrom,
        subject: 'Should stay here',
        text: 'Body',
        html: '<p>Body</p>',
      }),
    Error,
    'This mailbox can’t send as that address.',
  )
  assertEquals(calls, ['/gmail/v1/users/me/settings/sendAs'])
})

test('Gmail waits for reconnection when a personal grant is refused', async () => {
  await assertRejects(
    () =>
      gmailSend(
        () => Promise.resolve(new Response(null, { status: 401 })),
        {
          from: primary,
          to: mailFrom,
          subject: 'Hello',
          text: 'Body',
          html: '<p>Body</p>',
        },
      ),
    AwaitingSender,
  )
})

test('a Gmail send with no answer may have left', async () => {
  let message = {
    from: primary,
    to: mailFrom,
    subject: 'Hello',
    text: 'Body',
    html: '<p>Body</p>',
  }
  let dropped = () => Promise.reject(new TypeError('connection closed'))
  let refused = () =>
    Promise.reject(new TypeError('client error (Connect): refused'))
  let status = (n: number) => () =>
    Promise.resolve(new Response(null, { status: n }))
  let failed = (error: Error) => error.name
  let mailbox = (post: () => Promise<Response>) =>
    gmailSender(
      (req) =>
        req.method == 'POST' ? post() : Promise.resolve(Response.json(as)),
      primary,
    ).send(message).catch(failed)
  let connection = (post: () => Promise<Response>) =>
    gmailSend(post, message).catch(failed)
  for (let send of [mailbox, connection]) {
    assertEquals(
      await Promise.all([dropped, status(503), refused, status(403)].map(send)),
      ['Unsure', 'Unsure', 'Unsent', 'Error'],
    )
  }
})

test('Gmail carries files beside the words', async () => {
  let bytes = new Uint8Array(200).map((_, i) => i)
  let read = await PostalMime.parse(fromBase64url(gmailLetter({
    from: primary,
    to: mailFrom,
    subject: 'Form',
    text: 'Attached.',
    html: '<p>Attached.</p>',
    attachments: [{ name: 'Reçu (1).pdf', type: 'application/pdf', bytes }],
  })))
  assertEquals(read.text?.trim(), 'Attached.')
  assertEquals(read.html?.trim(), '<p>Attached.</p>')
  let [file] = read.attachments
  assertEquals([file.filename, file.mimeType], [
    'Reçu (1).pdf',
    'application/pdf',
  ])
  assertEquals(new Uint8Array(file.content as ArrayBuffer), bytes)
})
