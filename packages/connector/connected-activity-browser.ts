import { groupBy } from '@yaks/fp'
import { createElement as h } from 'react'
import { fragment } from '@yaks/html/dom'
import type { Frame } from '@yaks/sync'
import {
  ACTIVITY_AGE,
  ACTIVITY_LINE,
  ACTIVITY_LINK,
  activityAgent,
  activityAt,
  type ActivityStep,
  activityStep,
  recentActivity,
  RUNNING_AGE,
  runningActivity,
  stepFailure,
  stepOutcome,
} from './connected-activity.ts'
import { pretty } from '@yaks/ui/relative'
import {
  ConnectedAction,
  ConnectedCall,
  ConnectedConversation,
} from './connected-activity-view.ts'
import { pageGraph, REACH } from '@yaks/dashboard/page-graph'

/** Mount a live browser in the initiating call's slot. The disposer stops
 * streaming when the fold closes, the page hides, or the run ends. */
export type MountViewer = (slot: HTMLElement, ref: string) => () => void

let place = (parent: Element, child: Element, at: number) => {
  let next = parent.children[at] ?? null
  if (next !== child) parent.insertBefore(child, next)
}

let field = <T extends HTMLElement>(node: Element, name: string): T =>
  node.querySelector<T>(`[data-connected-${name}]`)!

let clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

let targetOf = (step: ActivityStep) =>
  step.operator ? 'Operator conversation' : step.app?.name

let relative = (at: number, now: number) => {
  let ms = Math.max(0, now - at)
  let [unit, size] = ms < 60_000
    ? ['s', 1000] as const
    : ms < 3_600_000
    ? [' min', 60_000] as const
    : ['h', 3_600_000] as const
  let n = Math.floor(ms / size)
  return { text: `${n}${unit} ago`, next: at + (n + 1) * size }
}

let stepIn = (doc: Document, id: string) => {
  let node = fragment(doc, h(ConnectedCall)).firstElementChild as HTMLElement
  let time = field<HTMLTimeElement>(node, 'time')
  let icon = field(node, 'icon')
  let action = field(node, 'action')
  let target = field<HTMLAnchorElement>(node, 'target')
  let status = field(node, 'status')
  let result = field(node, 'result')
  let summary = node.querySelector('summary')!
  let details = field(node, 'details')
  let tool = field(node, 'tool')
  let slot = field(node, 'viewer')
  let href = `${REACH}${ACTIVITY_LINK}?call=${encodeURIComponent(id)}`
  let ref: string | undefined
  let stop: (() => void) | undefined
  let drawn: ActivityStep | undefined
  let outcome: string | undefined
  let clear = () => {
    stop?.()
    stop = undefined
    ref = undefined
    slot.replaceChildren()
  }
  let render = (step: ActivityStep, now: number) => {
    let said = stepOutcome(step, now)
    if (drawn === step && outcome == said) return
    let kind = step.icon ?? 'tool'
    if (!drawn || kind != (drawn.icon ?? 'tool')) {
      icon.replaceChildren(fragment(doc, h(ConnectedAction, { icon: kind })))
    }
    let failed = stepFailure(step)
    let name = targetOf(step)
    time.dateTime = new Date(step.at).toISOString()
    time.dataset.tip = pretty(time.dateTime)
    time.textContent = clock.format(step.at)
    action.textContent = step.summary
    action.dataset.tip = step.summary
    target.textContent = name ?? ''
    target.dataset.tip = name ?? ''
    target.hidden = !name
    if (name) target.href = href
    else target.removeAttribute('href')
    if (failed) node.dataset.failed = failed
    else delete node.dataset.failed
    result.textContent = failed == 'refused'
      ? 'Refused'
      : said.replace(/^(\d+ rows?) returned$/, '$1')
    result.dataset.tip = said
    status.hidden = !said
    tool.textContent = step.tool
    details.textContent = [step.summary, said].filter(Boolean).join(' · ')
    summary.dataset.tip = details.textContent
    drawn = step
    outcome = said
  }
  return {
    node,
    clear,
    update(
      step: ActivityStep,
      now: number,
      open: boolean,
      viewer?: MountViewer,
    ) {
      render(step, now)
      let next = open ? step.viewer?.ref : undefined
      if (ref == next) return
      clear()
      if (next && viewer) {
        stop = viewer(slot, next)
        ref = next
      }
    },
  }
}

let foldIn = (doc: Document, draw: () => void) => {
  let item = fragment(doc, h(ConnectedConversation)).firstElementChild!
  let node = item.querySelector('details')!
  let name = field(node, 'name')
  let latest = field(node, 'latest')
  let age = field<HTMLTimeElement>(node, 'age')
  let summary = node.querySelector('summary')!
  let at = 0, working = false
  let last: ActivityStep | undefined
  node.addEventListener('toggle', draw)
  return {
    node,
    item,
    list: field<HTMLOListElement>(node, 'steps'),
    update(step: ActivityStep, active: boolean) {
      working = active
      if (last === step) return
      last = step
      at = activityAt(step)
      name.textContent = [activityAgent(step.agent), step.machine].filter(
        Boolean,
      ).join(' · ')
      name.dataset.tip = name.textContent
      latest.textContent = [
        targetOf(step),
        stepFailure(step) ? stepOutcome(step, at) : step.summary,
      ]
        .filter(Boolean).join(' · ')
      latest.dataset.tip = latest.textContent
      summary.dataset.tip = latest.textContent
      age.dateTime = new Date(at).toISOString()
      age.dataset.tip = pretty(age.dateTime)
    },
    tick(now: number) {
      node.toggleAttribute('data-idle', !working && at + RUNNING_AGE <= now)
      age.toggleAttribute('data-working', working)
      let { text, next } = relative(at, now)
      text = working ? 'Now' : text
      if (age.textContent != text) age.textContent = text
      return working ? Infinity : next
    },
    destroy() {
      node.removeEventListener('toggle', draw)
      item.remove()
    },
  }
}

type Feed = {
  subscribe: (receive: (frame: Frame) => void) => () => void
  onConnection?: (listen: (open: boolean) => void) => () => void
  now: () => number
}

let feedOf = (person: string): Feed => {
  let wire = pageGraph([], person).wire!
  return {
    now: wire.now,
    onConnection: wire.onConnection,
    subscribe: (receive) => {
      let id = wire.subscribe(ACTIVITY_LINE, undefined, { receive })
      return () => wire.unsubscribe(id)
    },
  }
}

/** Read the account's snapshot and updates while its Connected agents fold
 * is visible. Use the Operator page's existing socket and reconnects. */
export let mountConnected = (
  root: HTMLElement,
  person: string,
  { viewer, feed = feedOf(person) }: { viewer?: MountViewer; feed?: Feed } = {},
): () => void => {
  let doc = root.ownerDocument
  let panel = root.closest<HTMLDetailsElement>('details')!
  let frame = root.closest('[data-site-frame]')
  let aside = root.closest('aside')
  let shell = root.closest('.Shell')
  let rows = new Map<string, ActivityStep>()
  let folds = new Map<string, ReturnType<typeof foldIn>>()
  let calls = new Map<string, ReturnType<typeof stepIn>>()
  let message = root.querySelector('p') ??
    root.appendChild(doc.createElement('p'))
  let stop: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let received = false
  let fresh = false
  let unavailable = false
  let expanded = new Set<string>()
  let shown = () =>
    panel.open && !doc.hidden &&
    !root.closest('[hidden], [inert]') &&
    (panel.checkVisibility?.() ?? panel.getClientRects().length > 0)

  let expiry = Infinity
  let tick = (now = feed.now()) => {
    clearTimeout(timer)
    if (now >= expiry) return draw()
    let next = expiry
    for (let fold of folds.values()) next = Math.min(next, fold.tick(now))
    if (stop && shown() && Number.isFinite(next)) {
      timer = setTimeout(tick, Math.max(1, next - now))
    }
  }
  let draw = () => {
    let now = feed.now()
    let steps = recentActivity(rows.values(), now)
    let groups = groupBy(steps, (step) => step.group)
    let live = !!stop && shown() && fresh
    let kept = new Set(steps.map((step) => step.id))
    for (let [id, row] of calls) {
      if (kept.has(id)) continue
      row.clear()
      row.node.remove()
      calls.delete(id)
    }
    for (let [id, fold] of folds) {
      if (groups.has(id)) continue
      fold.destroy()
      folds.delete(id)
    }
    message.hidden = groups.size > 0
    message.textContent = unavailable
      ? 'Activity is temporarily unavailable.'
      : received
      ? 'No recent connector calls.'
      : 'Loading activity…'
    expiry = Infinity
    let i = 1
    for (let [id, group] of groups) {
      let fold = folds.get(id)
      if (!fold) folds.set(id, fold = foldIn(doc, draw))
      if (expanded.delete(id)) fold.node.open = true
      fold.update(
        group[0],
        live && group.some((step) => runningActivity(step, now)),
      )
      place(root, fold.item, i++)
      for (let [index, step] of group.entries()) {
        let row = calls.get(step.id)
        if (!row) calls.set(step.id, row = stepIn(doc, step.id))
        place(fold.list, row.node, index)
        row.update(step, now, live && fold.node.open, viewer)
        expiry = Math.min(expiry, step.at + ACTIVITY_AGE)
        if (runningActivity(step, now)) {
          expiry = Math.min(expiry, step.at + RUNNING_AGE)
        }
      }
    }
    tick(now)
  }
  let receive = (changed: Frame) => {
    unavailable = !!changed.refused
    if (unavailable) fresh = false
    if (changed.reset) {
      rows.clear()
      fresh = true
    }
    for (let id of changed.gone ?? []) rows.delete(id)
    for (let row of changed.bundles ?? []) {
      let step = activityStep(row)
      let before = rows.get(step.id)?.group
      if (before && before != step.group && folds.get(before)?.node.open) {
        expanded.add(step.group)
      }
      rows.set(step.id, step)
    }
    received ||= !unavailable
    draw()
  }
  let showing = () => {
    if (shown()) {
      stop ??= feed.subscribe(receive)
    } else {
      stop?.()
      stop = undefined
      fresh = false
    }
    draw()
  }
  // A closing aside keeps its layout until it slides out. Recheck then,
  // including a close interrupted by reopening, without redrawing on every
  // transition inside the activity list.
  let settled = (e: Event) => {
    if (e.target == aside && !!stop != shown()) showing()
  }
  let linked = feed.onConnection?.((open) => {
    if (open) return
    fresh = false
    draw()
  })
  let Observer = doc.defaultView?.MutationObserver ?? MutationObserver
  let changes = new Observer(showing)
  for (let element of [aside, frame, shell]) {
    if (element) {
      changes.observe(element, {
        attributes: true,
        attributeFilter: ['class', 'hidden', 'inert'],
      })
    }
  }
  panel.addEventListener('toggle', showing)
  aside?.addEventListener('transitionend', settled)
  aside?.addEventListener('transitioncancel', settled)
  doc.addEventListener('visibilitychange', showing)
  doc.defaultView?.addEventListener('resize', showing)
  doc.defaultView?.addEventListener('hashchange', showing)
  showing()
  return () => {
    changes.disconnect()
    panel.removeEventListener('toggle', showing)
    aside?.removeEventListener('transitionend', settled)
    aside?.removeEventListener('transitioncancel', settled)
    doc.removeEventListener('visibilitychange', showing)
    doc.defaultView?.removeEventListener('resize', showing)
    doc.defaultView?.removeEventListener('hashchange', showing)
    linked?.()
    stop?.()
    clearTimeout(timer)
    for (let row of calls.values()) row.clear()
    for (let fold of folds.values()) fold.destroy()
  }
}
