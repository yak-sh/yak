// The HTTP embedder: two servers, one sentence — and what a fault does.

import { clock, equal, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { batched, cut, type Fetch, remote, retrying } from './remote.ts'
import { Refused, Unanswered, Withheld } from './embedder.ts'
import { failed } from './outage.ts'
import { ModelError } from '@yaks/model'

// Float32 stores what it can: compare a vector at the precision it has.
let round = (v: Float32Array) => [...v].map((n) => Math.round(n * 1e6) / 1e6)

let answered = (body: unknown, ok = true, status = 200) => {
  let seen: { url: string; init: Parameters<Fetch>[1] }[] = []
  let go: Fetch = (url, init) => {
    seen.push({ url, init })
    return Promise.resolve({
      ok,
      status,
      text: () => Promise.resolve(JSON.stringify(body)),
    })
  }
  return { go, seen }
}

test('ollama: /api/embed, and the vector out of `embeddings`', async () => {
  let { go, seen } = answered({ embeddings: [[3, 4]] })
  let e = remote({
    api: 'ollama',
    model: 'qwen3',
    base: 'https://box/',
    fetch: go,
  })
  assertEquals(e.model, 'qwen3')
  assertEquals([...await e.embed('hello')], [3, 4])
  assertEquals(seen[0].url, 'https://box/api/embed')
  // Ollama unloads an idle model unless told otherwise, and loading it back
  // costs the next search more than it has.
  assertEquals(JSON.parse(seen[0].init!.body!), {
    model: 'qwen3',
    input: ['hello'],
    keep_alive: -1,
  })
  assert(!seen[0].init?.headers?.authorization)
})

test('a text longer than the model reads is sent as its opening', async () => {
  let { go, seen } = answered({ embeddings: [[1]] })
  let e = remote({ api: 'ollama', model: 'm', base: 'b', chars: 3, fetch: go })
  await e.embed('abcdef')
  assertEquals(JSON.parse(seen[0].init!.body!).input, ['abc'])
})

test('openai: /v1/embeddings, the vector out of `data`, and the key as a bearer', async () => {
  let { go, seen } = answered({ data: [{ embedding: [1, 0] }] })
  let e = remote({
    api: 'openai',
    model: 'text-embedding-3-small',
    base: 'https://api.example',
    key: 'sk-x',
    fetch: go,
  })
  assertEquals([...await e.embed('hi')], [1, 0])
  assertEquals(seen[0].url, 'https://api.example/v1/embeddings')
  assertEquals(seen[0].init?.headers?.authorization, 'Bearer sk-x')
})

test('a dim keeps the leading coordinates, renormalized', async () => {
  let { go } = answered({ embeddings: [[3, 4, 99]] })
  let e = remote({
    api: 'ollama',
    model: 'm',
    base: 'https://box',
    dim: 2,
    fetch: go,
  })
  assertEquals(round(await e.embed('x')), [0.6, 0.8])
})

test('a model narrower than the dim asked for is a refusal, not a pad', () => {
  assertEquals(round(cut(Float32Array.from([3, 4, 0]), 2)), [0.6, 0.8])
  assertThrows(() => cut(Float32Array.from([1]), 2), Error, 'fewer than the 2')
})

test('a status and a shapeless answer both throw, with the body in the words', async () => {
  let bad = answered({ error: 'no such model' }, false, 404)
  let e = remote({
    api: 'ollama',
    model: 'gone',
    base: 'https://box',
    fetch: bad.go,
    waits: [],
  })
  let cause = (p: Promise<unknown>) =>
    p.then(() => '', (e) => String((e as Error).cause))
  assert(
    (await cause(e.embed('x'))).includes('404 — {"error":"no such model"}'),
  )
  let empty = answered({ embeddings: [] })
  let f = remote({
    api: 'ollama',
    model: 'm',
    base: 'https://box',
    fetch: empty.go,
    waits: [],
  })
  assert((await cause(f.embed('x'))).includes('no vector'))
})

test('calls made together ride together, split by count and in order', async () => {
  let seen: string[][] = []
  let e = remote({
    api: 'openai',
    model: 'm',
    base: 'b',
    count: 2,
    fetch: (_, init) => {
      let input: string[] = JSON.parse(init!.body!).input
      seen.push(input)
      // an OpenAI server says which input each vector is for
      let data = input.map((t, index) => ({ index, embedding: [t.length] }))
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ data: data.reverse() })),
      })
    },
  })
  let got = await Promise.all(['a', 'bb', 'ccc'].map((t) => e.embed(t)))
  assertEquals(got.map((v) => v[0]), [1, 2, 3])
  assertEquals(seen, [['a', 'bb'], ['ccc']])
})

test('a refused input is Refused; an unreachable server is not', async () => {
  let at = (status: number) =>
    remote({
      api: 'ollama',
      model: 'm',
      base: 'b',
      fetch: answered({}, false, status).go,
      waits: [],
    })
  await assertRejects(() => Promise.resolve(at(413).embed('x')), Refused)
  let down = await Promise.resolve(at(503).embed('x')).catch((e) => e)
  assert(!(down instanceof Refused))
})

test('a text refused past the model context is asked again as its opening half', async () => {
  let sent: number[] = []
  let e = remote({
    api: 'ollama',
    model: 'm',
    base: 'b',
    fetch: (_, init) => {
      let [text]: string[] = JSON.parse(init!.body!).input
      sent.push(text.length)
      let fits = text.length <= 300
      let body = fits ? { embeddings: [[1]] } : { error: 'exceeds the context' }
      return Promise.resolve({
        ok: fits,
        status: fits ? 200 : 400,
        text: () => Promise.resolve(JSON.stringify(body)),
      })
    },
  })
  assertEquals([...await e.embed('x'.repeat(1000))], [1])
  assertEquals(sent, [1000, 500, 250])
})

test('a failing embedder is asked again on its clock, after each pause', async () => {
  let time = clock()
  let sent = 0
  let down = retrying(
    'workers-ai',
    '@cf/m',
    () => {
      sent++
      return Promise.reject(Error('3040: Capacity temporarily exceeded'))
    },
    [500, 2_000],
    time,
  )
  let outcome = down(['x']).then(() => 'answered', (e) => e)
  let at = async (ms: number) => {
    await time.advance(ms)
    return sent
  }
  equal([await at(0), await at(499), await at(1)], [1, 1, 2])
  equal([await at(1_999), await at(1)], [2, 3])
  assert(await outcome instanceof Unanswered)
})

test('a refusal that never passes is asked once, thrown as itself and reported at once', async () => {
  let asks = async (error: Error) => {
    let sent = 0
    let ask = retrying('workers-ai', '@cf/m', () => {
      sent++
      return Promise.reject(error)
    }, [0, 0])
    return [sent, await ask(['x']).catch((e) => e), sent]
  }
  let unpriced = new ModelError('model', 'No published price for @cf/m', false)
  equal(await asks(unpriced), [0, unpriced, 1])
  let busy = await asks(new ModelError('busy', 'busy', {}))
  equal([busy[1] instanceof Unanswered, busy[2]], [true, 3])
  equal(failed(unpriced)(null, 0).report, unpriced)
})

test('a withheld batch does not submit the remaining batches', async () => {
  let sent: string[][] = []
  let spent = new Withheld('the budget is spent')
  let model = batched('m', (input) => {
    sent.push(input)
    return Promise.reject(spent)
  }, { count: 1 })
  let errors = await Promise.all(
    ['first', 'second'].map((text) => model.embed(text).catch((e) => e)),
  )
  equal([sent, errors.every((e) => e === spent)], [[['first']], true])
})

test('a server that is down is asked once and again after each wait, each failure heard', async () => {
  let sent = 0, heard = 0
  let e = remote({
    api: 'ollama',
    model: 'm',
    base: 'b',
    waits: [0, 0],
    observe: () => void heard++,
    fetch: () => (sent++, Promise.reject(new TypeError('reset'))),
  })
  await assertRejects(() => e.embed('x'), Unanswered)
  equal([sent, heard], [3, 3])
})
