// What the chat is doing now, in the browser: the aside's cards, the summary
// the bar's button to it wears and the pip in a helper's title, drawn over
// what the server drew (./operator-aside.ts) from one state, as part of
// `_talk.js` (./operator-rows.ts).
import { type Aside, type HelperLine, ordered } from '@yaks/session/now'
import { Mark } from '@yaks/session/ui'
import { createElement as h, type ReactNode } from 'react'
import { render } from '@yaks/react/draw'
import {
  Glance,
  type OperatorAside,
  workGlance,
  WorkingOn,
} from './operator-aside.ts'
import type { ActiveWork } from './operator-tool-work.ts'

/** The aside of the page `doc`, drawn from `given` and again at each change:
 * the turn under way, a helper's line (its `own` page's, or one it lists),
 * or all of it as a read answered. */
export let mountAside = (
  doc: Document,
  given: OperatorAside,
): {
  now: () => OperatorAside
  set: (change: Partial<OperatorAside>) => void
  turn: (turn?: Aside['turn']) => void
  helper: (line: HelperLine, own?: boolean) => void
  work: (active: ActiveWork) => void
  close: () => void
} => {
  let now = given
  let all = (at: string) => [...doc.querySelectorAll<HTMLElement>(at)]
  let cards = all('[data-aside] > [data-happening]')
  let glances = all('[data-glance]').map((glance) => glance.parentElement!)
  let marks = all('[data-title] [data-mark]')
  let put = (roots: HTMLElement[], node: ReactNode) => {
    for (let root of roots) render(node, root)
  }
  let draw = () => {
    put(cards, h(WorkingOn, { aside: now, now: Date.now() }))
    put(glances, h(Glance, { aside: now }))
    if (now.self) put(marks, h(Mark, { standing: now.self.standing }))
    let { label } = workGlance(now)
    for (let glance of glances) {
      let open = glance.closest('[data-aside-open]')
      open?.setAttribute('aria-description', label)
      open?.setAttribute('data-tip', label)
    }
  }
  let set = (change: Partial<OperatorAside>) => {
    now = { ...now, ...change }
    draw()
  }
  draw()
  return {
    now: () => now,
    set,
    work: (active) => {
      let next = { ...now.active }
      for (let [id, steps] of Object.entries(active)) {
        if (steps.length) next[id] = steps
        else delete next[id]
      }
      set({ active: next })
    },
    turn: (turn?: Aside['turn']) => {
      if (!now.self) set({ turn: turn ?? null })
    },
    helper: (line: HelperLine, own = false) =>
      set(
        own ? { self: line } : {
          helpers: ordered([
            line,
            ...now.helpers.filter((one) => one.session != line.session),
          ]),
        },
      ),
    /** Let go of the page, whose bar and pane may outlive the conversation:
     * what was drawn stays as it stands. */
    close: () => {
      for (let root of [...cards, ...glances, ...marks]) {
        let left = [...root.childNodes].map((node) => node.cloneNode(true))
        render(null, root)
        root.replaceChildren(...left)
      }
    },
  }
}
