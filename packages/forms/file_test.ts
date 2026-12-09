import { equal, test } from '@yaks/testing'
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

// A fake door: what it was sent, and the answer it gives.
let door = (answer: Response) => {
  let sent: Request[] = []
  let request = (at: string | URL | Request, init?: RequestInit) => {
    sent.push(new Request(at, init))
    return Promise.resolve(answer.clone())
  }
  return { sent, request: request as typeof fetch }
}
let FORM = 'https://other.example/app/api/form/signup'
let file = new File(['hello'], 'résumé.txt', { type: 'text/plain' })

test('the file door receives bytes, mime and its encoded name, and returns the reference', async () => {
  let shares: number[] = []
  let { sent, request } = door(Response.json({
    eid: 'a'.repeat(64),
    attachment: 'use',
    url: '/private/file',
    mime: 'text/plain',
    bytes: 5,
  }))
  let result = await upload(FORM, 'resume', file, {
    request,
    progress: (share) => shares.push(share),
  })
  equal(result, { eid: 'a'.repeat(64) })
  equal(shares, [1])
  let [req] = sent
  equal(
    [req.url, req.method, req.headers.get('x-yak-name')],
    [
      'https://other.example/app/api/blob?form=signup&question=resume',
      'POST',
      encodeURIComponent('résumé.txt'),
    ],
  )
  equal([req.headers.get('content-type'), await req.text()], [
    'text/plain',
    'hello',
  ])
})

test('a refusal is said in the door’s words and sent once', async () => {
  let { sent, request } = door(
    Response.json({ error: { message: 'This form is closed or full.' } }, {
      status: 400,
    }),
  )
  equal(
    await upload(FORM, 'resume', file, { request }),
    'This form is closed or full.',
  )
  equal(sent.length, 1)
})

test('a server failure is tried three times, then said plainly', async () => {
  let { sent, request } = door(new Response('', { status: 502 }))
  equal(
    await upload(FORM, 'resume', file, { request }),
    'That file did not upload. Check the connection and try again.',
  )
  equal(sent.length, 3)
})
