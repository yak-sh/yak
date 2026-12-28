// The Adopted page and an adoption's own page, drawn through the inspector
// contract browse uses: a line for each adoption, newest first, with its
// verdict and a revert that calls `trial_revert`; the page shows the diff
// and each attempt on either side of the round.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { querySearch } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import type { Answer, Asks, Bundle, Io } from '@yaks/inspect'
import { toolEid } from '@yaks/tools/result'
import { inspectViews, revert } from './adopted-page.ts'

let rows = (...rows: Bundle[]): Answer => ({ rows, ready: true })
let adoption = (eid: string, at: string, o: Record<string, unknown> = {}) => ({
  entity: { eid },
  adoption: {
    what: 'persona',
    round: 'r',
    target: 'k',
    from: 'now',
    to: 'short',
    before: 'Run the tests.\nA gate takes ten minutes.\nLand it.',
    after: 'Run the tests.\nLand it.',
    verdict: {
      passes: { arm: [9, 10], against: [8, 10] },
      rise: -0.12,
      size: [2900, 3100],
    },
    at,
    by: 'jeff',
    ...o,
  },
  doc: { title: `short, for standing (${eid})` },
})
let names: Record<string, string> = { jeff: 'Jeff', r: 'R', now: 'now' }

let drawn = (view: number, e: Bundle, given: Record<string, Answer>) => {
  let io = {
    ask: (asks: Asks) =>
      Object.fromEntries(
        Object.keys(asks).map((k) => [k, given[k] ?? rows()]),
      ),
    get: () => undefined,
    link: (id: string) => `/${id}`,
    find: (q: string) => `/${querySearch(q)}`,
    name: (id: string) => names[id] ?? id,
    when: (at: string) => at.slice(0, 10),
    edits: true,
  } as unknown as Io
  let page = inspectViews[view]
  let got = io.ask(page.asks!(e, io, {}))
  let html = renderToStaticMarkup(h(page.Render, { e, got, io, ctx: {} }))
  return {
    main: parseHTML(`<main>${html}</main>`).document.querySelector('main')!,
  }
}
let text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim()
let lines = (main: Element) =>
  [...main.querySelectorAll('.Table_Body .Table_Row')].map((row) =>
    [...row.querySelectorAll('.Table_Cell')].map(text).join(' | ')
  )

test('each adoption is a line, newest first, and a reverted one says so', () => {
  let { main } = drawn(0, { entity: { eid: 'adopted' } }, {
    adoptions: rows(
      adoption('a1', '2026-12-01T00:00:00Z'),
      adoption('a2', '2026-12-05T00:00:00Z'),
      adoption('a3', '2026-12-06T00:00:00Z', { reverts: 'a1', verdict: null }),
    ),
  })
  equal(lines(main), [
    '2026-12-06 | short, for standing (a3) persona |  | Jeff | ',
    '2026-12-05 | short, for standing (a2) persona | passes 9/10 (up to 39% may miss), was 8/10 (up to 51% may miss) · tokens -12% · instructions 2900 tokens (was 3100) | Jeff | Revert',
    '2026-12-01 | short, for standing (a1) persona reverted | passes 9/10 (up to 39% may miss), was 8/10 (up to 51% may miss) · tokens -12% · instructions 2900 tokens (was 3100) | Jeff | ',
  ])
})

test('revert calls trial_revert on the adoption', () => {
  let applied: Bundle[][] = []
  revert({ apply: (b: Bundle[]) => void applied.push(b) } as never, 'a2')
  equal(applied, [[{
    entity: { eid: '$revert' },
    call: { to: toolEid('trial_revert'), args: { adoption: 'a2' } },
  }]])
})

test("an adoption's page shows the diff and each attempt on either side", () => {
  let w = (eid: string, variant: string, said: string) => ({
    entity: { eid },
    writing: { round: 'r', variant, model: 'sol', output: { behavior: said } },
  })
  let { main } = drawn(1, adoption('a2', '2026-12-05T00:00:00Z'), {
    runs: rows(
      w('w1', 'now', 'pass'),
      w('w2', 'now', 'missing read'),
      w('w3', 'short', 'pass'),
      w('w4', 'other', 'pass'),
    ),
  })
  equal(
    [...main.querySelectorAll('.Diff_Line')].map(text),
    ['Run the tests.', '- A gate takes ten minutes.', 'Land it.'],
  )
  equal(lines(main), ['short | sol | 1/1 | ✓', 'now | sol | 1/2 | ✓ ✗'])
  ok(text(main.querySelector('.Head_Sub'))!.includes('by Jeff'))
})
