import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { spark, sparkDoor } from './spark.ts'

let unused = (): never => {
  throw Error('Unexpected call')
}

test('only samples show earlier ideas to their writer, before drawing fresh cues', async () => {
  let events: string[] = []
  let samples = () => {
    events.push('history')
    return Promise.resolve(['A bear knits a hammock.'])
  }
  let send = () => {
    events.push('today')
    return Promise.resolve(new Response(null, { status: 503 }))
  }
  let books = { query: unused, apply: unused }
  let sample = await spark(books, unused, send, samples)({})
  equal(events, ['history', 'today'])
  ok('cues' in sample && sample.cues.includes('hammock'))
  let customer = await spark(books, unused, send)({})
  equal(events, ['history', 'today', 'today'])
  ok('cues' in customer && !customer.cues.includes('A bear knits'))
})

test('the spark command validates the caller and plot batch before using the app', async () => {
  let call = (args: unknown, headers: Record<string, string>) =>
    sparkDoor(
      new Request('https://books.example/service/spark', {
        method: 'POST',
        headers,
        body: JSON.stringify(args),
      }),
      { fetch: unused },
      unused,
    )
  let signed = { 'x-yak-person': mint() }
  equal((await call({}, {})).status, 403)
  equal(
    (await call({}, { ...signed, origin: 'https://other.example' })).status,
    403,
  )
  for (
    let args of [
      null,
      { chosen: ' ' },
      { premises: ['One idea'] },
      { chosen: 'A story', premises: [] },
      { photos: ['private'] },
    ]
  ) equal((await call(args, signed)).status, 400)
})
