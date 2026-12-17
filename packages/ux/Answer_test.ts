/** A query's state says loading, empty or could not load the same everywhere. */
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { createElement as h } from 'react'
import { actNow } from '@yaks/react/testing'
import { mount } from '../react/test-dom.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { Answer, type Answered } from './Answer.ts'
import { useAnswered } from './rows.ts'

let drawn = (answered: Answered<string>, more = {}) => {
  let { document } = parseHTML(
    '<main>' + renderToStaticMarkup(
      h(Answer<string>, {
        answered,
        empty: 'No signatures yet',
        failed: 'The book could not load.',
        children: (rows) => rows.map((r) => h('p', { key: r }, r)),
        ...more,
      }),
    ) + '</main>',
  )
  let main = document.querySelector('main')!
  let says = (q: string) => main.querySelector(q)?.textContent ?? null
  return {
    loading: says('[role=status]'),
    empty: says('.Empty_Title'),
    error: says('[role=alert]'),
    rows: [...main.querySelectorAll('p')].map((p) => p.textContent),
  }
}

let none = { loading: null, empty: null, error: null, rows: [] }

test('Answer draws each state of a query', () => {
  let cases: [Answered<string>, Partial<ReturnType<typeof drawn>>][] = [
    [{ rows: [], ready: false }, { loading: 'Loading…' }],
    [{ rows: [], ready: true }, { empty: 'No signatures yet' }],
    [{ rows: ['Ada'], ready: true }, { rows: ['Ada'] }],
    // rows already on screen stay while the next answer is awaited, and
    // what is awaited is said over them
    [{ rows: ['Ada'], ready: false }, { rows: ['Ada'], loading: 'Updating…' }],
    // an earlier answer that was empty is known to be empty
    [{ rows: [], ready: false, status: 'cached' }, {
      empty: 'No signatures yet',
    }],
    // nothing known and no way to ask: never "empty"
    [{ rows: [], ready: false, status: 'loading', offline: true }, {
      loading: 'Waiting for a connection…',
    }],
    [{ rows: ['Ada'], ready: false, status: 'cached', offline: true }, {
      rows: ['Ada'],
      loading: 'Offline: showing what was here last',
    }],
    [{ rows: ['Ada'], ready: true, status: 'live', offline: false }, {
      rows: ['Ada'],
    }],
    [
      { rows: ['Ada'], ready: false, refused: 'unknown component sig' },
      { error: 'The book could not load. unknown component sig' },
    ],
  ]
  for (let [answered, want] of cases) {
    equal(drawn(answered), { ...none, ...want }, JSON.stringify(answered))
  }
  // a list growing says what it awaits over the rows it shows
  equal(
    drawn({ rows: ['Ada'], ready: false }, { updating: 'Loading more…' })
      .loading,
    'Loading more…',
  )
})

test('Answer offers to ask again beside a refusal', () => {
  let asked = 0
  let { root, free } = mount(h(Answer, {
    answered: { rows: [], ready: false, refused: 'busy' },
    empty: 'None',
    retry: () => asked++,
    children: () => null,
  }))
  root.querySelector<HTMLButtonElement>('.ErrorNotice button')!.click()
  equal(asked, 1)
  free()
})

// A watch as @yaks/client's: its rows, readiness and refusal, and a way to be
// told they changed.
let front = () => {
  let heard = new Set<(rows: Bundle[]) => void>()
  let w = {
    value: [] as Bundle[],
    ready: false,
    refused: undefined as string | undefined,
    closed: false,
    subscribe: (fn: (rows: Bundle[]) => void) => (
      heard.add(fn), () => void heard.delete(fn)
    ),
    close: () => void (w.closed = true),
  }
  let set = (next: Partial<typeof w>) => {
    Object.assign(w, next)
    for (let fn of heard) fn(w.value)
  }
  return { watch: () => w, w, set }
}

test('useAnswered follows a watch from loading to its answer', () => {
  let f = front()
  let seen: Answered[] = []
  let Probe = () => (seen.push(useAnswered(f, '.sig')), null)
  let { free } = mount(h(Probe))
  actNow(() => f.set({ value: [{ entity: { eid: 'a' } }], ready: true }))
  actNow(() => f.set({ refused: 'unknown component sig' }))
  equal(seen.map((a) => [a.rows.length, a.ready, a.refused]), [
    [0, false, undefined],
    [1, true, undefined],
    [1, false, 'unknown component sig'],
  ])
  free()
  equal(f.w.closed, true)
})
