// The early buffer as a page runs it, inline before the reporter arrives.
import { equal, test } from '@yaks/testing'
import { EARLY_REPORT } from './early-report.ts'

let KEY = Symbol.for('yaks.early-report')

// A window whose server answers nothing: each fetch rejects with `said`.
let page = (said = 'Failed to fetch') => {
  let win: Record<string | symbol, unknown> = {
    fetch: () => Promise.reject(new TypeError(said)),
  }
  new Function(
    'globalThis',
    'addEventListener',
    'removeEventListener',
    EARLY_REPORT,
  )(win, () => {}, () => {})
  let take = (judge?: unknown) =>
    (win[KEY] as (judge?: unknown) => unknown[])(judge)
  let fetch = (url: string) =>
    (win.fetch as (url: string) => Promise<unknown>)(url).then(
      () => null,
      (e: Error) => e.message,
    )
  return { take, fetch }
}

test('a fetch that rejected before the reporter took over is handed to it', async () => {
  let p = page()
  equal(await p.fetch('/ada/operator'), 'Failed to fetch')
  let judged: unknown[] = []
  p.take((input: string, _: unknown, e: Error) =>
    judged.push([input, e.message])
  )
  equal(judged, [['/ada/operator', 'Failed to fetch']])
})

test('a fetch begun before the reporter took over that rejects after is handed to it', async () => {
  let p = page()
  let judged: unknown[] = []
  let asked = p.fetch('/ada/operator')
  p.take((input: string) => judged.push(input))
  equal(await asked, 'Failed to fetch')
  equal(judged, ['/ada/operator'])
})

test('a fetch begun after the reporter took over is its own wrapper’s', async () => {
  let p = page()
  let judged: unknown[] = []
  p.take((input: string) => judged.push(input))
  await p.fetch('/ada/operator')
  equal(judged, [])
})
