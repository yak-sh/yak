/**
 * What a query answered, drawn the same on every screen: `Loading` until its
 * first answer arrives, `Empty` when it answered none, `ErrorNotice` with the
 * refusal when it was refused, and otherwise its rows, drawn by the caller. A
 * screen draws only its rows; the other three states are this component's.
 *
 * It draws from an `Answered`: `useAnswered` (./rows.ts) reads one off a
 * query's watch, and a host with its own subscriptions hands its state over in
 * that shape.
 *
 * @module
 */

import { createElement as h, Fragment, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Empty } from '@yaks/ui/Empty'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Loading } from '@yaks/ui/Loading'
import type { Bundle } from '@yaks/graph'

/** A query's state: the rows it answered so far, whether its first answer
 * has arrived, and why it was refused. A refused query is not ready. */
export type Answered<T = Bundle> = {
  rows: T[]
  ready: boolean
  refused?: string
}

/** What `Answer` takes. */
export type AnswerProps<T> = {
  answered: Answered<T>
  /** what fills `Empty` when the query answered none: words become its
   * title; nodes are drawn as given (an `Empty.Title` and a line saying how
   * to start) */
  empty: ReactNode
  /** what is awaited, in words; `Loading…` */
  loading?: ReactNode
  /** a diagnostic name for the read, on its `Loading` */
  name?: string
  /** what could not load, as a person reads it; the refusal follows */
  failed?: string
  /** ask again, offered beside the refusal */
  retry?: () => unknown
  /** the rows, drawn */
  children: (rows: T[]) => ReactNode
}

/** What `Refused` takes. */
export type RefusedProps = Pick<AnswerProps<never>, 'failed' | 'retry'> & {
  refused: string
}

/** Say a read was refused: what could not load, the refusal's words, and a
 * way to ask again. `Answer` says it of a query; a read of one entity says
 * it alone. */
export let Refused = ({ failed, refused, retry }: RefusedProps): ReactNode =>
  h(
    ErrorNotice,
    null,
    [failed ?? 'This could not load.', refused].filter(Boolean).join(' '),
    retry && ' ',
    retry &&
      h(Button, { type: 'button', mod: 'quiet', onClick: retry }, 'Try again'),
  )

/** Draw a query's rows, or say it is loading, empty or could not load. Rows
 * already on screen stay while the next answer is awaited. */
export let Answer = <T>(
  { answered, empty, loading, name, failed, retry, children }: AnswerProps<
    T
  >,
): ReactNode => {
  let { rows, ready, refused } = answered
  if (refused !== undefined) return h(Refused, { failed, refused, retry })
  let pending = !ready && h(Loading, { state: name }, loading)
  if (!rows.length) {
    return pending || h(
      Empty,
      null,
      typeof empty == 'string' ? h(Empty.Title, null, empty) : empty,
    )
  }
  return h(Fragment, null, children(rows), pending)
}
