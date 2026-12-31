import { BLOCKER, BLOCKERS } from '@yaks/platform/routes'
import { inPage } from '@yaks/ui/in-page'
/**
 * A space's blockers in the browser: the side-car's Setup tab and pane
 * (./blockers-view.ts) drawn from the tab's page graph as the rows come and
 * move, for the space its page's slot names. A step that turns done while
 * the person looks, whether they pressed it or the provider said so, ticks
 * where it stands, and the next step that can be done opens by itself; a
 * connection, which leaves the rows once connected, stays checked until the
 * page goes. When the last step is done the pane says the space is set up,
 * and the tab goes a moment later.
 *
 * A press that does its step here (`NEED`) writes `need_request` through the
 * tab's graph, and the directory does it as the space's owner.
 *
 * What is open is in the address: opening the pane puts `?blockers` on it
 * and opening a step `?blocker=<request>` (./blockers.ts `blockersPath`),
 * replacing the address in place, so it can be copied and opened again to
 * the same view. A page opened at either opens the pane so. Each step's name
 * is a link to its own address, which a tap opens in place.
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import { mint } from '@yaks/graph'
import type { Client } from '@yaks/client'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { copying, shown as copiable } from '@yaks/ui/copy-browser'
import { type Change, sidecar } from '@yaks/ux/sidecar'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { spacePagesWords } from '@yaks/dashboard/space-pages'
import { EMAIL } from '@yaks/domains/email-view'
import { actionFailure } from '@yaks/dashboard/page-feedback'
import {
  type Blocker,
  blockers,
  blockersHeld,
  blockerWords,
  needRequest,
  opened,
} from './blockers.ts'
import {
  blockersSteps,
  type BlockersView,
  NEED,
  next,
  type Note,
  SETUP,
  setupCount,
  SLOT,
  stepId,
} from './blockers-view.ts'
import { SIDECAR } from '@yaks/platform/names'

/** The part of a window the pane keeps its address in. */
export type Addressed = Pick<Window, 'location' | 'history'>

/** How long the pane says the space is set up before the tab goes. */
export let FINISHED = 4000

/** Keep the side-car's Setup tab and pane drawn for the space `slot` names,
 * from `graph`, and the address of `win` saying what of it is open; the
 * answer lets go, putting the tab away. */
export let bindBlockers = (
  slot: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  win: Addressed | null = slot.ownerDocument.defaultView,
  wait: (go: () => void, ms: number) => unknown = setTimeout,
): () => void => {
  let doc = slot.ownerDocument
  let car = doc.getElementById(SIDECAR)
  let tab = car?.querySelector<HTMLElement>(`[data-item="${SETUP}"]`)
  let pane = car?.querySelector<HTMLElement>(`[data-pane="${SETUP}"]`)
  if (!car || !tab || !pane) return () => {}
  let side = sidecar(car)
  let view = JSON.parse(slot.getAttribute(SLOT)!) as BlockersView
  let rows = graph.watch(blockers(view.space))
  let open = win ? opened(win.location.href) : undefined
  // An address naming something open opens the pane once there are steps.
  let asked = open != undefined
  // Each step as last drawn, and whether the pane says it is all done.
  let last = new Map<string, Blocker>()
  let finished: string | undefined
  let gone = false
  let notes: Record<string, Note> = {}
  let paint = (all: Blocker[], fresh: Set<string>) => {
    let steps = gone
      ? null
      : blockersSteps(all, open, { fresh, finished, notes })
    let drawn = pane.cloneNode(false) as HTMLElement
    drawn.append(fragment(doc, steps))
    morph(pane, drawn)
    copiable(pane)
    let { done, of } = setupCount(all)
    tab.hidden = !steps
    tab.querySelector('.Sidecar_Of')!.textContent = `${done}/${of}`
    tab.setAttribute(
      'aria-label',
      done == of
        ? `${finished} is set up`
        : `Finish setting up, ${done} of ${of}`,
    )
    if (!steps && side.state().open == SETUP) side.move({ type: 'close' })
    if (steps && asked) {
      asked = false
      side.move({ type: 'open', name: SETUP })
    }
    // A browser shuts a fold put in open beside an open one of its name,
    // which a step moving up the list as it is done leaves for a moment;
    // opening it once in place shuts the other instead.
    let want = open === true ? next(all)?.request : open
    let step = want && doc.getElementById(stepId(want))
    if (step && !step.hasAttribute('open')) {
      step.setAttribute('open', '')
      reveal(step)
    }
  }
  // The open step in view, as much of it as the pane holds: all of it,
  // its button included, or from its top when it is taller than the pane.
  let reveal = (step: HTMLElement) => {
    let box = pane.firstElementChild as HTMLElement | null
    if (!box || pane.hidden) return
    let s = box.getBoundingClientRect()
    let r = step.getBoundingClientRect()
    if (r.top < s.top || r.height > s.height) box.scrollTop += r.top - s.top
    else if (r.bottom > s.bottom) box.scrollTop += r.bottom - s.bottom
  }
  let draw = () => {
    let held = blockersHeld(rows.value, view.space)
    let here = new Set(held.map((b) => b.request))
    // A step that left the rows while shown was done: it stays, checked.
    let left = [...last.values()].filter((b) => !here.has(b.request))
      .map((b): Blocker => ({ ...b, state: 'done', after: undefined }))
    let all = [
      ...held.filter((b) => b.state == 'done'),
      ...left,
      ...held.filter((b) => b.state != 'done'),
    ]
    let fresh = new Set(
      all.filter((b) =>
        b.state == 'done' && last.has(b.request) &&
        last.get(b.request)!.state != 'done'
      ).map((b) => b.request),
    )
    last = new Map(all.map((b) => [b.request, b]))
    // The step the person had open is done: the next one opens instead.
    if (fresh.size && (open === true || fresh.has(open as string))) {
      open = true
    }
    if (fresh.size && all.every((b) => b.state == 'done')) {
      finished = view.title ?? view.slug
      wait(() => {
        gone = true
        paint([], new Set())
      }, FINISHED)
    }
    paint(all, fresh)
  }
  // The step open in the pane, once one turned.
  let toggled = () => {
    if (side.state().open != SETUP) return
    let step = pane.querySelector<HTMLElement>('details[data-blocker][open]')
    open = step?.dataset.blocker ?? true
    if (step) reveal(step)
    address()
  }
  // The pane opened, on the next step that can be done unless one is named,
  // or shut.
  let moved = (e: Event) => {
    let { state, was } = (e as CustomEvent<Change>).detail
    if (state.open == SETUP && was.open != SETUP) {
      open ??= true
      paint([...last.values()], new Set())
      let step = pane.querySelector<HTMLElement>('details[data-blocker][open]')
      if (step) reveal(step)
    } else if (was.open == SETUP && state.open != SETUP) open = undefined
    else return
    address()
  }
  // The address saying what is open.
  let address = () => {
    if (!win) return
    let to = new URL(win.location.href)
    to.searchParams.delete(BLOCKERS)
    to.searchParams.delete(BLOCKER)
    if (open === true) to.searchParams.set(BLOCKERS, '')
    else if (open) to.searchParams.set(BLOCKER, open)
    let href = to.href.replace(`${BLOCKERS}=`, BLOCKERS).replace(/[?&]$/, '')
    if (href != win.location.href) {
      win.history.replaceState(win.history.state, '', href)
    }
  }
  // A press doing its step here: the rows say when it is done. A tap on a
  // step's name, its own address, opens the step in place, as a tap beside
  // it does.
  let pressed = async (e: Event) => {
    let name = (e.target as Element).closest<HTMLElement>('summary a[href]')
    let step = name?.closest<HTMLDetailsElement>('details[data-blocker]')
    if (step) {
      e.preventDefault()
      step.toggleAttribute('open')
      return
    }
    let go = (e.target as Element).closest<HTMLButtonElement>(`[${NEED}]`)
    if (!go || go.disabled) return
    go.disabled = true
    let said = go.parentElement?.querySelector('[role=alert]')
    said?.remove()
    try {
      await graph.mutate([
        needRequest(mint(), view.space, go.getAttribute(NEED)!),
      ], { optimistic: false })
    } catch (error) {
      let alert = doc.createElement('p')
      alert.setAttribute('role', 'alert')
      alert.textContent = actionFailure(
        error,
        'That did not go through. Try again.',
      )
      go.after(alert)
    }
    go.disabled = false
  }
  // A press on a domain's email choice. What came of it is said beside it, and
  // the rows say how it stands.
  let submitted = async (e: Event) => {
    let form = (e.target as Element).closest<HTMLFormElement>(`[${EMAIL}]`)
    if (!form) return
    e.preventDefault()
    let held = (name: string) =>
      form.querySelector<HTMLInputElement>(`[name=${name}]`)!.value
    let name = held('email_domain')
    let button = form.querySelector('button')!
    if (button.disabled) return
    button.disabled = true
    let note: Note
    try {
      let [done] = await graph.mutate([{
        entity: { eid: mint() },
        emailDomain: {
          space: view.space,
          name,
          use: held('use'),
          on: held('on') == 'true',
        },
      }], { optimistic: false })
      note = {
        words: (done?.emailDomain as { said?: string } | undefined)?.said ??
          'Saved.',
      }
    } catch (error) {
      let failed = 'That did not go through. Try again.'
      note = { words: actionFailure(error, failed), refused: true }
    }
    button.disabled = false
    notes = { ...notes, [name]: note }
    paint([...last.values()], new Set())
  }
  // A fold's toggle does not bubble, so the pane hears it on the way down.
  pane.addEventListener('toggle', toggled, true)
  pane.addEventListener('click', pressed)
  pane.addEventListener('submit', submitted)
  car.addEventListener('sidecar', moved)
  let uncopy = copying(pane)
  let off = rows.subscribe(draw)
  draw()
  return () => {
    pane.removeEventListener('toggle', toggled, true)
    pane.removeEventListener('click', pressed)
    pane.removeEventListener('submit', submitted)
    car.removeEventListener('sidecar', moved)
    uncopy()
    off()
    rows.close()
    if (side.state().open == SETUP) side.move({ type: 'close' })
    tab.hidden = true
    pane.replaceChildren()
  }
}

/** Bind each slot a page brings, once, and let it go as its page leaves. */
export let start = (
  doc: Document = document,
  graphOf: (person: string) => Pick<Client, 'watch' | 'mutate'> = (person) =>
    pageGraph([blockerWords, spacePagesWords], person),
): void => {
  let bound = new Set<Element>()
  let each = () => {
    for (let slot of doc.querySelectorAll<HTMLElement>(`[${SLOT}]`)) {
      if (bound.has(slot)) continue
      bound.add(slot)
      let { person } = JSON.parse(slot.getAttribute(SLOT)!) as BlockersView
      let stop = bindBlockers(slot, graphOf(person))
      leaving(doc).addEventListener('abort', () => {
        bound.delete(slot)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
