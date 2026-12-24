import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { nested, readBody, submission } from '@yaks/api/body'
import { Refused } from '@yaks/graph/errors'

let post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request('https://a.test/signup', { method: 'POST', headers, body })

test('native fields retain repeated values in order', async () => {
  let sent = await submission(
    post('pick=a+b&pick=c%2Bd', {
      'content-type': 'Application/X-Www-Form-Urlencoded; charset=UTF-8',
    }),
    32,
  )
  equal('fields' in sent && sent.fields.getAll('pick'), ['a b', 'c+d'])
})

test('a JSON object fits exactly at its UTF-8 byte count', async () => {
  let body = '{"a":"é"}'
  equal(await submission(post(body), 10), { json: { a: 'é' } })
  equal(await submission(post(body), 9), { error: 'too_large' })
  equal(await submission(post(''), 0), { json: {} })
  for (let bad of ['{', '[]', 'null']) {
    equal(await submission(post(bad), 10), { error: 'bad_request' })
  }
})

test('a declared excess is refused without reading', async () => {
  let req = post('{}', { 'content-length': '11' })
  equal(await submission(req, 10), { error: 'too_large' })
  equal(req.bodyUsed, false)
})

test('a stream crossing the byte limit is cancelled despite a short header', async () => {
  let cancelled = false
  let stream = new ReadableStream({
    start(c) {
      c.enqueue(Uint8Array.of(123))
      c.enqueue(Uint8Array.of(125))
    },
    pull(c) {
      c.close()
    },
    cancel() {
      cancelled = true
    },
  }, { highWaterMark: 0 })
  equal(await submission(post(stream, { 'content-length': '1' }), 1), {
    error: 'too_large',
  })
  equal(cancelled, true)
})

test('the submission reader propagates an unexpected stream failure', async () => {
  let stream = new ReadableStream({
    start: (c) => c.error(new SyntaxError('stream failure')),
  })
  await assertRejects(
    () => submission(post(stream), 10),
    SyntaxError,
    'stream failure',
  )
})

test('a body read after its request was answered is refused, not a failure', async () => {
  for (
    let said of [
      "Can't read from request stream after response has been sent.",
      "Can't read from request stream because client disconnected.",
    ]
  ) {
    let stream = new ReadableStream({
      start: (c) => c.error(new TypeError(said)),
    })
    await assertRejects(() => readBody(post(stream)), Refused)
  }
})

test('Deno BadResource while receiving a request body is an interruption', async () => {
  let stream = new ReadableStream({
    start: (c) => c.error(new DOMException('resource closed', 'BadResource')),
  })
  await assertRejects(() => readBody(post(stream)), Refused)
})

test('bracketed field names nest, and malformed ones stay whole', () => {
  let fields = new URLSearchParams()
  fields.append('account[people_attributes][0][first_name]', 'Alex')
  fields.append(
    'account[people_attributes][0][reply_attributes][attending]',
    'true',
  )
  fields.append('account[people_attributes][1][id]', '7')
  fields.append('login[email]', 'a@b.test')
  fields.append('login[email]', 'c@d.test')
  fields.append('_method', 'put')
  fields.append('broken[a', '1')
  fields.append('login', 'flat')
  equal(nested(fields), {
    account: {
      people_attributes: {
        0: { first_name: 'Alex', reply_attributes: { attending: 'true' } },
        1: { id: '7' },
      },
    },
    login: 'flat',
    _method: 'put',
    'broken[a': '1',
  })
})
