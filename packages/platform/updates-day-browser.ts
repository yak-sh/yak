/**
 * The day's lines of a space's Updates shown in place of the chat
 * (./talk-views.ts), drawn in the browser (./updates-day.ts): the last day's
 * visits to the person's apps, from the page graph's `dayVisits` and the
 * side's apps, and, in their own space, the friends on yaks.app now, from
 * their friends' rows. Each is read once the view holding it shows, or, while
 * it stands hidden, once the page is idle: drawn as it showed, a line would
 * push every Update under it down. Then each is kept current. A line the
 * page drew stands until its rows answer, so a line said again the same is
 * never drawn twice.
 *
 * The slot is `[data-updates-day]`, saying what it draws for (`Day`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { fragment } from '@yaks/html/dom'
import type { Client, Watch } from '@yaks/client'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { accountWords, FRIENDS, friendsOf } from './account-rows.ts'
import { appsOf, sideApps, sideWords } from './side-rows.ts'
import { dayOf, dayVisits, visitWords } from './visit-counts.ts'
import {
  DAY,
  type Day,
  dayCards,
  dayLine,
  friendsLine,
  LINE,
  type Said,
} from './updates-day.ts'
import { VIEW, VIEWED } from './talk-views.ts'
import { pageGraph } from './page-graph.ts'

// When the page has nothing else to do.
let whenIdle = (run: () => void) =>
  'requestIdleCallback' in globalThis
    ? void requestIdleCallback(run, { timeout: 2000 })
    : void setTimeout(run, 500)

/** Draw the day's lines in the slot `root` from `graph`, once the view
 * holding it shows or the page is `idle`; the answer lets go. */
export let bindDay = (
  root: HTMLElement,
  graph: Pick<Client, 'watch'>,
  idle: (run: () => void) => void = whenIdle,
): () => void => {
  let { space, friends } = JSON.parse(root.getAttribute(DAY)!) as Day
  let view = root.closest<HTMLElement>(`[${VIEW}]`)
  let watched: Watch[] = []
  let gone = false
  let start = (hidden = false) => {
    if (gone || watched.length || view?.hidden && !hidden) return
    view?.removeEventListener(VIEWED, showing)
    let apps = graph.watch(sideApps(space))
    let day = graph.watch(dayVisits(space))
    let mates = friends ? graph.watch(FRIENDS) : undefined
    watched = [apps, day, ...mates ? [mates] : []]
    // What a line says on screen: as the page drew it, or as last said.
    let shown = (line: keyof Said) =>
      root.querySelector(`[${LINE}="${line}"]`)?.textContent ?? ''
    let draw = () => {
      let next = root.cloneNode(false) as HTMLElement
      next.append(fragment(
        root.ownerDocument,
        dayCards({
          visits: day.ready && apps.ready
            ? dayLine(appsOf(apps.value, space), dayOf(day.value, space))
            : shown('visits'),
          friends: mates?.ready
            ? friendsLine(friendsOf(mates.value))
            : shown('friends'),
        }),
      ))
      morph(root, next)
    }
    for (let w of watched) w.subscribe(draw)
    draw()
  }
  let showing = () => start()
  view?.addEventListener(VIEWED, showing)
  start()
  if (!watched.length) idle(() => start(true))
  return () => {
    gone = true
    view?.removeEventListener(VIEWED, showing)
    for (let w of watched) w.close()
  }
}

let begin = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(`[${DAY}]`)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.getAttribute(DAY)!) as Day
      let stop = bindDay(
        root,
        pageGraph([sideWords, visitWords, accountWords], person),
      )
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) begin()
