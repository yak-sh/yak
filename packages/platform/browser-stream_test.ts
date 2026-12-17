// A visit whose result outgrows the wire's header still answers.
import { clock, equal, ok, test } from '@yaks/testing'
import type { BrowseFrame, Result } from './browser-visit.ts'
import { streamBrowse } from './browser-stream.ts'
import { fitted, frames } from './browser-wire.ts'

let rendered = (evaluated: string[]): Result => ({
  text: 'page',
  console: [],
  dialogs: [],
  errors: [],
  status: 200,
  duration: 10,
  evaluated,
})

let resultOf = async (response: Response) => {
  let last: BrowseFrame | undefined
  for await (let { head } of frames<BrowseFrame>(response.body)) last = head
  return last?.kind == 'result' ? last.result : undefined
}

test('a result past the header limit arrives with its long text cut', async () => {
  let huge = 'x'.repeat(5 * 1024 * 1024)
  let result = await resultOf(
    streamBrowse(false, clock(), () => Promise.resolve(rendered([huge, 'ok']))),
  )
  ok(result && 'evaluated' in result)
  let said = result as Result & { evaluated: string[]; errors: string[] }
  equal(said.evaluated[1], 'ok')
  ok(said.evaluated[0].length < huge.length)
  ok(said.evaluated[0].endsWith('characters left out'))
  equal(said.errors, [
    'The browse result was too large for the browse wire, so long text in evaluated was cut.',
  ])
  equal(said.faults?.length, 1)
})

test('a result that fits the header is sent as it is', () => {
  let head = rendered(['small'])
  let fit = fitted(head)
  equal(fit.cut, [])
  ok(fit.head === head)
})
