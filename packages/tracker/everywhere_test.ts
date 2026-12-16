// A bug read's refusal of what was asked is the caller's; any other failure
// is ours.
import { equal, ok, test } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import { bugsIn } from './everywhere.ts'

let options = { remote: { url: 'https://tracker.test', secret: 'test-only' } }
let answering = (status: number, body: unknown) =>
  (() => Promise.resolve(Response.json(body, { status }))) as typeof fetch
let thrown = (go: typeof fetch) =>
  bugsIn(options, 'platform', 'tiles.json', 50, go).then(
    () => undefined,
    (e: Error) => e,
  )
let words =
  'Unsupported: @yaks/sql cannot compile words: "tiles.json" needs a search index, which this store keeps none of; match a property with ~= instead'

test("a query the tracker cannot compile is the caller's refusal, with its reason", async () => {
  let error = await thrown(answering(400, { error: words }))
  ok(error instanceof CallError)
  equal(error?.message, `Remote tracker refused the read (400): ${words}`)
})

test('a tracker that cannot answer is not a refusal', async () => {
  let error = await thrown(answering(500, { error: 'boom' }))
  ok(error instanceof Error)
  ok(!(error instanceof CallError))
})
