import type { ReactNode } from 'react'
/** How a piece of the Operator's work stands, wherever it is drawn: the
 * aside's helpers (workers/yak operator-aside.ts), the Activity list beside
 * the chat (./operator-activity-view.ts), and a call's voice. A word for it,
 * the tone a summary's dot wears, and the kit's `Dot` whose shape says it.
 * @module
 */
import { createElement as h } from 'react'
import { Dot } from '@yaks/ui/parts'

/** How a piece of work stands. */
export type Standing = 'running' | 'waiting' | 'done' | 'failed' | 'stopped'

let WORD: Record<Standing, [string, (string | string[])?]> = {
  running: ['Running', 'active'],
  waiting: ['Waiting', 'caution'],
  done: ['Done', 'positive'],
  failed: ['Failed', 'negative'],
  stopped: ['Stopped'],
}

// How each stands beside its title: a pip whose shape says it.
let MARK: Record<Standing, string[]> = {
  running: ['active'],
  waiting: ['ring', 'caution'],
  done: ['check', 'positive'],
  failed: ['cross', 'negative'],
  stopped: ['dashed'],
}

/** Whether a piece of work is still at it. */
export let going = ({ standing }: { standing?: Standing }) =>
  standing == 'running' || standing == 'waiting'

/** How a piece of work stands as a summary's dot: its word's tone, what is
 * at work filled. */
export let tone = (standing: Standing) => WORD[standing][1]

/** How a piece of work stands, in a word, wherever it is said. */
export let word = (standing: Standing) => WORD[standing][0]

/** How a piece of work stands as a pip beside its title, whose shape says
 * it, and its word to a screen reader. */
export let Mark = ({ standing }: { standing: Standing }): ReactNode =>
  h(Dot, { mod: MARK[standing], role: 'img', 'aria-label': word(standing) })
