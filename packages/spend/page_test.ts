// Plan limits lists each account once, with its own limits under its name.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import type { Io } from '@yaks/inspect'
import { equal, test } from '@yaks/testing'
import { inspectViews } from './page.ts'

test('plan limits are grouped by account, each limit named by what it covers', () => {
  let resets = new Date(Date.now() + 3_600_000).toISOString()
  let limit = (account: string, window: number, model?: string) => ({
    entity: { eid: `${account}${window}${model ?? ''}` },
    rate_limit: { provider: 'p', account, window, model, used: 40, resets },
  })
  let account = (eid: string, home: string) => ({
    entity: { eid },
    account: { home, provider: 'p' },
  })
  let rows = (...rows: object[]) => ({ rows, ready: true })
  let got = {
    limits: rows(
      limit('b', 10080),
      limit('a', 10080, 'm'),
      limit('a', 10080),
      limit('a', 300),
      limit('b', 300),
    ),
    providers: rows({ entity: { eid: 'p' }, provider: { name: 'claude' } }),
    accounts: rows(account('a', '/u/.claude'), account('b', '/u/.claude-work')),
    models: rows({ entity: { eid: 'm' }, model: { label: 'Fable 5.2' } }),
    days: rows(),
    history: rows(),
  }
  let io = { ask: () => ({}), get: () => undefined } as unknown as Io
  let { document } = parseHTML(
    `<main>${
      renderToStaticMarkup(
        h(inspectViews[0].Render, {
          e: { entity: { eid: 'x' } },
          got,
          io,
          ctx: {},
        } as never),
      )
    }</main>`,
  )
  equal(
    [...document.querySelectorAll('.Rows .Rows')].map((list) => [
      list.getAttribute('aria-label'),
      ...[...list.querySelectorAll('.Rows_Main > :first-child')].map((n) =>
        n.textContent
      ),
    ]),
    [
      ['.claude', 'five hours', 'week', 'Fable 5.2 week'],
      ['.claude-work', 'five hours', 'week'],
    ],
  )
  let [hours] = document.querySelectorAll('.Rows .Rows .Metrics')
  equal(
    [...hours.querySelectorAll('.Metrics_Label')].map((n) => n.textContent),
    ['used', 'against an even pace', 'resets'],
  )
  // Four of the five hours are gone, and 40% is used.
  equal(
    [...hours.querySelectorAll('.Metrics_Value')].slice(0, 2).map((n) =>
      n.textContent
    ),
    ['40%', '40 points behind'],
  )
})
