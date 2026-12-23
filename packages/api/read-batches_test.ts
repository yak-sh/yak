// One HTTP request carries both reads, with each caller's answer unchanged.
import { equal, test } from '@yaks/testing'
import { EPOCH, gatherReads, readBatch, READS } from './read-batches.ts'

test('a read batch preserves revision, refusal, and request headers', async () => {
  let scope = {}, sent: string[] = []
  let timed = <T>(_name: string, work: () => Promise<T>) => work()
  let via = gatherReads({
    elapsed: timed,
    waiting: timed,
    invocationKey: () => scope,
    turn: () => Promise.resolve(),
  })({
    fetch: (request) => {
      sent.push(new URL(request.url).pathname)
      return readBatch(request, (line) => {
        let q = new URL(line.url).searchParams.get('q')
        return new Response(`${line.headers.get('x-test')}:${q}`, {
          status: q == 'refused' ? 403 : 200,
          headers: { [EPOCH]: '3' },
        })
      })
    },
  })
  let responses = await Promise.all(
    ['first', 'refused'].map((q) =>
      via.fetch(
        new Request(`http://example/query?q=${q}`, {
          headers: { 'x-test': 'caller' },
        }),
      )
    ),
  )
  equal(sent, [READS])
  equal(
    await Promise.all(
      responses.map(async (
        r,
      ) => [r.status, r.headers.get(EPOCH), await r.text()]),
    ),
    [[200, '3', 'caller:first'], [403, '3', 'caller:refused']],
  )
})

test('a batch never substitutes another caller’s authorization headers', async () => {
  let scope = {}, sent: string[] = []
  let timed = <T>(_name: string, work: () => Promise<T>) => work()
  let via = gatherReads({
    elapsed: timed,
    waiting: timed,
    invocationKey: () => scope,
    turn: () => Promise.resolve(),
  })({
    fetch: (request) => {
      let path = new URL(request.url).pathname
      sent.push(path)
      let query = (line: Request) =>
        new Response(line.headers.get('authorization'))
      return path == READS
        ? readBatch(request, query)
        : Promise.resolve(query(request))
    },
  })
  let answers = await Promise.all(
    ['first', 'second'].map((authorization) =>
      via.fetch(
        new Request('http://example/query?q=rows', {
          headers: { authorization },
        }),
      ).then((r) => r.text())
    ),
  )
  equal(answers, ['first', 'second'])
  equal(sent, ['/query', '/query'])
})
