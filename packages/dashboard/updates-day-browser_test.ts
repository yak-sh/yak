import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import type { Bundle } from '@yaks/graph'
import { bindDay } from './updates-day-browser.ts'
import { DAY, type Day, dayCards, type Said } from './updates-day.ts'
import { fragment } from '@yaks/html/dom'
import { VIEW, VIEWED } from '@yaks/platform/names'
import { appRows, sideApps } from './side-rows.ts'
import { dayRows, dayVisits } from '@yaks/platform/visit-counts'
import { friendRows, FRIENDS } from '@yaks/platform/account-rows'
import { graph } from './page-graph_fixture_test.ts'

// A chat page holding its space's Updates hidden, their day's slot, holding
// the lines the page drew (`drew`), bound to a page graph standing in for
// the tab's.
let page = (friends: boolean, drew: Said = {}) => {
  let day: Day = { person: 'ada', space: 'club', friends }
  let { document } = parseHTML(`<html><body>
<section ${VIEW}="{}"><p>chat</p></section>
<section ${VIEW}="{}" hidden><div ${DAY}='${
    JSON.stringify(day)
  }'></div></section>
</body></html>`)
  let doc = document as unknown as Document
  let views = [...doc.querySelectorAll<HTMLElement>(`[${VIEW}]`)]
  let slot = doc.querySelector<HTMLElement>(`[${DAY}]`)!
  slot.append(fragment(doc, dayCards(drew)))
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  let idle: (() => void)[] = []
  bindDay(slot, g, (run) => idle.push(run))
  let cards = () => [...doc.querySelectorAll('.Update-day')]
  let said = () => cards().map((c) => c.textContent)
  return {
    g,
    said,
    cards,
    updates: () => {
      views[1].hidden = false
      views[1].dispatchEvent(new (doc.defaultView ?? globalThis).Event(VIEWED))
    },
    idle: () => idle.splice(0).forEach((run) => run()),
  }
}

let FIVE = 'In the last day, your apps had 5 visits. Recipes was the busiest.'
let bo = friendRows('ada', [{
  person: 'bo',
  name: 'Bo',
  shared: [],
  seen: { state: 'online', spaces: [], apps: [] },
}])

let apps = appRows('ada', 'club', [
  { eid: 'r', slug: 'recipes', title: 'Recipes' },
  { eid: 'c', slug: 'chores', title: 'Chores' },
])

test('Updates shown in place say the last day’s visits and the friends here, read once they show', () => {
  let { g, said, updates } = page(true)
  updates()
  equal(g.open, [sideApps('club'), dayVisits('club'), FRIENDS])
  g.set(sideApps('club'), apps)
  g.set(dayVisits('club'), dayRows('club', new Map([['r', 4], ['c', 1]])))
  g.set(FRIENDS, bo)
  equal(said(), [FIVE, 'Friends on yaks.app now: Bo is online.'])
})

test('Updates held hidden read their day once the page is idle, so they show with it said', () => {
  let { g, said, updates, idle } = page(true)
  equal(g.open, [], 'nothing is read before the page is idle')
  idle()
  equal(g.open, [sideApps('club'), dayVisits('club'), FRIENDS])
  g.set(sideApps('club'), apps)
  g.set(dayVisits('club'), dayRows('club', new Map([['r', 4], ['c', 1]])))
  equal(said(), [FIVE])
  updates()
  equal(g.open.length, 3, 'showing them reads nothing again')
  equal(said(), [FIVE])
})

test('a line the page drew stands until its rows answer, and is the same card when they say it again', () => {
  let { g, said, cards, updates } = page(true, { visits: FIVE })
  let [drawn] = cards()
  updates()
  equal(said(), [FIVE])
  g.set(sideApps('club'), apps)
  equal(said(), [FIVE], 'the apps alone say nothing of visits')
  g.set(dayVisits('club'), dayRows('club', new Map([['r', 4], ['c', 1]])))
  equal(said(), [FIVE])
  equal(cards()[0] === drawn, true)
  g.set(FRIENDS, bo)
  equal(said(), [FIVE, 'Friends on yaks.app now: Bo is online.'])
})

test('outside their own space, Updates say no friends, and nothing of visits not counted', () => {
  let { g, said, updates } = page(false)
  updates()
  equal(g.open, [sideApps('club'), dayVisits('club')])
  g.set(sideApps('club'), apps)
  g.set(dayVisits('club'), dayRows('club', null))
  equal(said(), [])
})
