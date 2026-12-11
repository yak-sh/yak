import { clock, equal, test } from '@yaks/testing'
import { blobAt, upload } from './file.ts'

test('file uploads resolve alongside the form, including other apps and origins', () => {
  let base = 'https://church.example/join/'
  equal(
    blobAt('../directory/api/form/kids%20club', 'resume', base),
    'https://church.example/directory/api/blob?form=kids+club&question=resume',
  )
  equal(
    blobAt(
      'https://other.example/app/api/form/signup?x=1#here',
      'photo',
      base,
    ),
    'https://other.example/app/api/blob?form=signup&question=photo',
  )
})

// A fake door: what it was sent, and its answer to each request.
let door = (answer: (sent: Request[]) => Response) => {
  let sent: Request[] = []
  let request = (at: string | URL | Request, init?: RequestInit) => {
    sent.push(new Request(at, init))
    return Promise.resolve(answer(sent))
  }
  return { sent, request: request as typeof fetch }
}
let FORM = 'https://other.example/app/api/form/signup'
let file = new File(['hello'], 'résumé.txt', { type: 'text/plain' })
let SHA = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
let receipt = {
  eid: SHA,
  attachment: 'use',
  url: '/private/file',
  mime: 'text/plain',
  bytes: 5,
}
// The parts door: asked at the file's address, it needs part 1, then has it.
let parts = (sent: Request[]) =>
  Response.json(
    sent.length == 1 ? { part: 8 * 1024 * 1024, need: [1] } : sent.at(-1)!
        .method == 'PUT'
      ? { n: 1 }
      : receipt,
  )

test('even a small file goes in parts, at its address, and returns the reference', async () => {
  let shares: number[] = []
  let { sent, request } = door(parts)
  let result = await upload(FORM, 'resume', file, {
    request,
    progress: (share) => shares.push(share),
  })
  equal(result, { eid: SHA })
  equal(shares.at(-1), 1)
  let at = 'https://other.example/app/api/blob/' + SHA
  let query = '?form=signup&question=resume'
  equal(sent.map((r) => `${r.method} ${r.url}`), [
    `POST ${at}${query}`,
    `PUT ${at}/1${query}`,
    `POST ${at}${query}`,
  ])
  equal(await sent[0].json(), {
    bytes: 5,
    name: encodeURIComponent('résumé.txt'),
    mime: 'text/plain',
  })
  equal(await sent[1].text(), 'hello')
})

test('a refusal is said in the door’s words and sent once', async () => {
  let { sent, request } = door(() =>
    Response.json({ error: { message: 'This form is closed or full.' } }, {
      status: 400,
    })
  )
  equal(
    await upload(FORM, 'resume', file, { request }),
    'This form is closed or full.',
  )
  equal(sent.length, 1)
})

// An upload on a test clock, its waits passed as they come, and when each
// request was sent.
let waited = async (request: typeof fetch) => {
  let time = clock()
  let times: number[] = []
  let done = false
  let result = upload(FORM, 'resume', file, {
    request: (at, init) => (times.push(time.now()), request(at, init)),
    clock: time,
  }).finally(() => done = true)
  while (!done) await time.advance(1000)
  return { result: await result, times }
}

test('a server failure is tried eight times, waiting longer each time, then said plainly', async () => {
  let { request } = door(() => new Response('', { status: 502 }))
  let { result, times } = await waited(request)
  equal(result, 'That file did not upload. Check the connection and try again.')
  equal(times.slice(1).map((t, i) => t - times[i]), [
    1000,
    2000,
    4000,
    8000,
    15000,
    15000,
    15000,
  ])
})

test('a busy door is asked again when it says, and the file goes up', async () => {
  let { request } = door((sent) =>
    sent.length == 1
      ? new Response('', { status: 429, headers: { 'retry-after': '60' } })
      : parts(sent.slice(1))
  )
  let { result, times } = await waited(request)
  equal(result, { eid: SHA })
  equal(times, [0, 60_000, 60_000, 60_000])
})

test('a request the connection stops answering is dropped and sent again', async () => {
  let { sent, request } = door(parts)
  let hung = false
  let stalls: typeof fetch = (at, init) => {
    if (hung) return request(at, init)
    hung = true
    return new Promise(() => {})
  }
  let { result } = await waited(stalls)
  equal(result, { eid: SHA })
  equal(sent.map((r) => r.method), ['POST', 'PUT', 'POST'])
})
