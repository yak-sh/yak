// What a request to a space's Operator may do, by what the kernel marked on it
// and what a viewer there may ask.
import { equal, test } from '@yaks/testing'
import { operatorSearch } from './operator-search.ts'
import { operatorTasks, taskAdd, tasksAsked } from './operator-tasks-page.ts'
import { ownTurn } from './operator-arrival.ts'
import { viewing } from './operator-api.ts'
import { workerAsked } from './operator-worker-door.ts'
import {
  everyoneAsked,
  INSPECT,
  KEPT,
  marked,
  TASKS,
} from './operator-kernel-marks.ts'

let kernel = new Headers({ [KEPT]: '1', [INSPECT]: '1' })
let browser = new Headers()

test('a request acts only at the kernel’s mark, and inspects only for its admin', () => {
  let acts = { send: 1 }, admins = { inspect: 2 }
  equal(marked(kernel, true, acts, admins), {
    whole: true,
    kept: true,
    send: 1,
    inspect: 2,
  })
  equal(marked(kernel, false, acts, admins), { kept: true, send: 1 })
  equal(marked(browser, true, acts, admins), {})
})

test('everyone’s conversations are read only where the kernel asked', () => {
  equal(
    [kernel, browser].map((h) => everyoneAsked(true, h)),
    [true, false],
  )
  equal(everyoneAsked(undefined, kernel), false)
})

test('a space’s workers are served at the kernel’s word alone', () => {
  let ask = (path: string, headers: Record<string, string> = {}) =>
    workerAsked(new Request('https://builder' + path, { headers }))
  let word = { 'x-yak-kernel': '1' }
  equal(
    [ask('/query', word), ask('/effects/claim', word), ask('/wake', word)],
    [true, true, false],
  )
  equal([ask('/query'), ask('/effects/claim')], [false, false])
})

let asks = (path: string, said: unknown) =>
  new Request('https://builder' + path, {
    method: 'POST',
    body: JSON.stringify(said),
  })
let q = (line: string) => asks('/api/query', { q: line })
let add = taskAdd({ id: crypto.randomUUID(), title: 'Print the bulletin' })
let change = { entity: { eid: 'task' }, doc: { title: 'Changed' } }

test('a viewer searches and uses the Tasks page, and asks nothing else', async () => {
  let search = operatorSearch({ space: 'ada', q: 'bulletin' })
  let page = operatorTasks({ space: 'ada' })
  equal(!!tasksAsked(page), true)
  equal(await viewing(q(search)), true)
  equal(await viewing(q(page)), true)
  equal(await viewing(asks('/api/apply', [add])), true)
  equal(await viewing(q('.task')), false)
  equal(await viewing(q(search + '; .task')), false)
  equal(await viewing(asks('/api/apply', [add, change])), false)
  equal(await viewing(asks('/api/apply', [change])), false)
})

test('only the kernel can vouch for a Tasks request', async () => {
  let ask = (headers: Record<string, string>) =>
    viewing(
      new Request(
        'https://builder/api/query',
        { method: 'POST', headers, body: JSON.stringify({ q: '.task' }) },
      ),
    )
  equal(await ask({ [TASKS]: '1' }), false)
  equal(await ask({ [TASKS]: '1', 'x-yak-kernel': '1' }), true)
})

test('a chat line is its own person’s, and nobody else’s words are', () => {
  let row = {
    entity: { eid: 'line' },
    operator_arrival: { person: 'ada', channel: 'chat' },
  }
  equal(
    [ownTurn(row, 'ada'), ownTurn(row, 'bea'), ownTurn(undefined, 'ada')],
    [true, false, false],
  )
})
