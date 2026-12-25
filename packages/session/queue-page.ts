/**
 * The page the browsing app's sidebar offers as Queue: the work waiting for
 * capacity, in the order it starts, why each goes where it does and what it
 * waits for (./queue.ts).
 *
 * @module
 */
import { createElement as h, type JSX, useEffect, useState } from 'react'
import {
  type Bundle,
  type Io,
  mention,
  type Props,
  useNamed,
  type View,
} from '@yaks/inspect'
import { Head, Loading, Rows, Section } from '@yaks/ui'
import { because, lineup } from './waits.ts'

let asks = (_e: Bundle, io: Io): Record<string, string> =>
  io.vocab.comp('room_wait')
    ? { waits: '.room_wait&?room_wait&?session&.limit=200' }
    : {}

// Which waits still count moves with the clock, whatever else changes.
let useNow = (every = 15_000) => {
  let [now, set] = useState(() => Date.now())
  useEffect(() => {
    let timer = setInterval(() => set(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return Math.max(now, Date.now())
}

/** The page. */
export let QueuePage = ({ got, io }: Props): JSX.Element => {
  let now = useNow()
  let rows = got.waits?.rows ?? []
  let waits = lineup(rows, now)
  let task = new Map(rows.map((b) => [
    b.entity.eid,
    (b.session as { task?: string } | undefined)?.task,
  ]))
  useNamed(io, waits.flatMap((w) => [w.session, task.get(w.session)]))
  let body = got.waits?.error
    ? h(Section.Sub, { role: 'alert' }, got.waits.error)
    : got.waits && !got.waits.ready
    ? h(Loading, {}, 'Loading the queue…')
    : !waits.length
    ? h(Section.Sub, { role: 'status' }, 'Nothing is waiting for capacity.')
    : h(
      Rows,
      {},
      waits.map((w, i) => {
        let on = task.get(w.session)
        return h(
          Rows.Item,
          { key: w.session, 'data-wait': w.session },
          h(
            Rows.Main,
            {},
            h(
              Rows.Name,
              { mod: 'wrap' },
              `${i + 1}. `,
              mention(io, on ?? w.session),
            ),
            h(
              Rows.Meta,
              { mod: 'wrap' },
              `${because(w.urgency)} · needs ${w.lane} · waiting since `,
              io.when(new Date(w.at).toISOString()),
              ...on ? [' · ', mention(io, w.session)] : [],
            ),
            h(Rows.Meta, { mod: 'wrap' }, w.reason),
          ),
        )
      }),
    )
  return h(
    'article',
    { 'data-queue': '' },
    h(
      Head,
      {},
      h(Head.Title, {}, 'Queue'),
      h(
        Head.Sub,
        {},
        'Work waiting for capacity, the next to start first. Bugs a person met go first, then replies a person is waiting on, then tasks by priority. Work goes ahead of anything above it that needs something else. After a day, waiting work goes back to its task for the operator to decide again.',
      ),
    ),
    body,
  )
}

/** The view this page is drawn by. */
export let queueViews: View[] = [
  { view: 'Queue.Page', match: true, asks, Render: QueuePage },
]
