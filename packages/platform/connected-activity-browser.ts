import { createElement as h } from 'react'
import { fragment } from '@yaks/html/dom'
import type { Frame } from '@yaks/sync'
import {
  ACTIVITY_AGE,
  ACTIVITY_LINE,
  ACTIVITY_LINK,
  type ActivityStep,
  activityStep,
  recentActivity,
  RUNNING_AGE,
  stepOutcome,
} from './connected-activity.ts'
import { ConnectedConversation } from './connected-activity-view.ts'
import { pageGraph, REACH } from './page-graph.ts'

/** Mount a live browser in the initiating call's slot. The disposer stops
 * streaming when the fold closes, the page hides, or the run ends. */
export type MountViewer = (slot: HTMLElement, ref: string) => () => void

type Step = ReturnType<typeof stepIn>
type Fold = {
  node: HTMLDetailsElement
  name: HTMLElement
  list: HTMLOListElement
  steps: Map<string, Step>
  destroy: () => void
}

let labels = {
  conversation: 'Conversation',
  operator: 'Operator conversation',
  session: 'Connector session',
  unavailable: 'Conversation unavailable',
}

let place = (parent: Element, child: Element, at: number) => {
  let next = parent.children[at] ?? null
  if (next !== child) parent.insertBefore(child, next)
}

let stepIn = (doc: Document, id: string) => {
  let node = doc.createElement('li')
  node.className = 'Rows_Item'
  let line = doc.createElement('p')
  let tool = doc.createElement('code')
  let words = doc.createTextNode('')
  line.append(tool, words)
  let link = doc.createElement('a')
  link.href = `${REACH}${ACTIVITY_LINK}?call=${encodeURIComponent(id)}`
  link.textContent = 'Open the conversation'
  let slot = doc.createElement('div')
  node.append(line, link, slot)
  let ref: string | undefined
  let stop: (() => void) | undefined
  let clear = () => {
    stop?.()
    stop = undefined
    ref = undefined
    slot.replaceChildren()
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
      tool.textContent = step.tool
      words.data = ` · ${step.summary} · ${stepOutcome(step, now)}`
      link.hidden = !step.operator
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

let foldIn = (doc: Document, draw: () => void): Fold => {
  let node = fragment(doc, h(ConnectedConversation))
    .firstElementChild as HTMLDetailsElement
  let steps = new Map<string, Step>()
  node.addEventListener('toggle', draw)
  return {
    node,
    name: node.querySelector('[data-connected-name]')!,
    list: node.querySelector('[data-connected-steps]')!,
    steps,
    destroy: () => {
      node.removeEventListener('toggle', draw)
      for (let step of steps.values()) step.clear()
      node.remove()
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
  let folds = new Map<string, Fold>()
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
    !root.closest('[hidden], [inert]') && panel.getClientRects().length > 0

  let draw = () => {
    clearTimeout(timer)
    let now = feed.now()
    let steps = recentActivity(rows.values(), now)
    let groups = Map.groupBy(steps, (step) => step.group)
    let live = !!stop && shown()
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
    let next = Infinity
    let i = 1
    for (let [id, group] of groups) {
      let fold = folds.get(id)
      if (!fold) folds.set(id, fold = foldIn(doc, draw))
      if (expanded.delete(id)) fold.node.open = true
      fold.name.textContent = `${group[0].agent} · ${labels[group[0].kind]}`
      place(root, fold.node, i++)
      let remaining = new Set(fold.steps.keys())
      for (let [index, step] of group.entries()) {
        let row = fold.steps.get(step.id)
        if (!row) fold.steps.set(step.id, row = stepIn(doc, step.id))
        remaining.delete(step.id)
        row.update(step, now, live && fresh && fold.node.open, viewer)
        place(fold.list, row.node, index)
        next = Math.min(next, step.at + ACTIVITY_AGE)
        if (!step.outcome && step.at + RUNNING_AGE > now) {
          next = Math.min(next, step.at + RUNNING_AGE)
        }
      }
      for (let id of remaining) {
        let row = fold.steps.get(id)!
        row.clear()
        row.node.remove()
        fold.steps.delete(id)
      }
    }
    if (live && Number.isFinite(next)) {
      timer = setTimeout(draw, Math.max(1, next - now))
    }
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
  doc.addEventListener('visibilitychange', showing)
  doc.defaultView?.addEventListener('resize', showing)
  doc.defaultView?.addEventListener('hashchange', showing)
  showing()
  return () => {
    changes.disconnect()
    panel.removeEventListener('toggle', showing)
    doc.removeEventListener('visibilitychange', showing)
    doc.defaultView?.removeEventListener('resize', showing)
    doc.defaultView?.removeEventListener('hashchange', showing)
    linked?.()
    stop?.()
    clearTimeout(timer)
    for (let fold of folds.values()) fold.destroy()
  }
}
