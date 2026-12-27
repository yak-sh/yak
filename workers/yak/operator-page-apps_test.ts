// The app beside the Operator's chat, drawn again as the Operator works on it,
// which a page opens as their Operator starts making it.

import { test, tick, until } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { directoryOf } from './directory.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { TOOLS } from './tools.ts'
import { operatorPages } from './operator-draft-probe.ts'

let {
  who,
  p,
  person,
  eid,
  storage,
  load,
  apps,
  begun,
  changing,
  working,
  files,
} = await operatorPages('operator-page-apps')
let road = await begun('Post the road millage notice')

test('the app beside the chat loads again when the Operator changes it, and only then', async () => {
  let page = await load(storage(), false, 'new', apps, 'notes')
  await page.hear(changing('x', { space: '', app: 'club' }))
  await page.hear(changing('x', { space: 'mill', app: 'notes' }))
  await page.hear(changing('x', { space: 'clerk', app: 'notes' }))
  await page.hear(changing('x', { space: '', app: 'notes' }))
  assertEquals(page.loads, { app: 2, page: 0 })
  page.leave()
})

test('a chat with no app beside it stays as it is when the Operator changes one', async () => {
  let page = await load(storage(), false, road, apps)
  let task = page.document.querySelector('[data-task]')!.getAttribute(
    'data-task',
  )!
  await page.hear(changing(task, { space: '', app: 'club' }))
  assertEquals(page.loads, { app: 0, page: 0 })
  page.leave()
})

// A newcomer (@yaks/directory/newcomer), whose Operator is making them an app.
let newcomer = crypto.randomUUID()
await directoryOf(p.env.STORE).apply({
  entities: [
    {
      entity: { eid: newcomer },
      person: {},
      newcomer: { at: new Date().toISOString() },
    },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: newcomer, space: eid, role: 'owner' },
    },
  ],
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })
await TOOLS.find((t) => t.name == 'app_new')!.run(
  { env: p.env, dir: directoryOf(p.env.STORE), person: newcomer },
  { slug: 'recipes', title: 'Recipe box' },
)

// What is open beside the chat is what its address names, and only that:
// the page goes to an app the Operator is making by its address, so a
// reload, Back or a shared link all agree with it.
test("a newcomer's chat goes to the app their Operator is making, by its address, and opens it there", async () => {
  let as = { person: newcomer, role: 'owner' as const }
  let page = await load(storage(), false, 'new', {}, undefined, undefined, as)
  Object.defineProperty(page.document, 'hasFocus', { value: () => false })
  assertEquals(page.document.querySelector('[data-app]'), null)
  await files(newcomer, 'recipes', ['vocab.json', {
    $defs: { recipe: { properties: { serves: { type: 'number' } } } },
  }])
  let task = rootOf(eid, newcomer)
  await page.hear(working(task, 'recipes', 'worked'))
  let link = await until(() => page.document.querySelector('.Toast a'))
  assertEquals(
    new URL(link.getAttribute('href')!).searchParams.get('app'),
    'recipes',
  )
  assertEquals(page.document.querySelector('[data-app]'), null)
  page.leave()
  let apps = [{ eid: '', slug: 'recipes', title: 'Recipe box' }]
  let there = await load(
    storage(),
    false,
    'new',
    { apps },
    'recipes',
    undefined,
    as,
  )
  let { document } = there
  // What it is made of is the page graph's (operator-made_test.ts).
  assertEquals(
    document.querySelector('[data-app]')?.getAttribute('data-app'),
    'recipes',
  )
  assert(document.querySelector('.Talk')!.classList.contains('Talk-app'))
  there.leave()
})

test('a signed-in person’s chat goes to an app their Operator starts there, and not one it only works on', async () => {
  let page = await load(storage())
  Object.defineProperty(page.document, 'hasFocus', { value: () => false })
  let task = rootOf(eid, person)
  await page.hear(working(task, 'notes', 'worked'))
  await tick()
  assertEquals(page.document.querySelector('.Toast a'), null)
  await page.hear(working(task, 'recipes', 'started'))
  let link = await until(() => page.document.querySelector('.Toast a'))
  assertEquals(
    new URL(link.getAttribute('href')!).searchParams.get('app'),
    'recipes',
  )
  assertEquals(page.document.querySelector('[data-app]'), null)
  page.leave()
})

test('a recovered app move that cannot be drawn reports its cause and leaves one link', async () => {
  let reports: [Error, string, Record<string, string>][] = []
  let page = await load(
    storage(),
    false,
    'new',
    {},
    undefined,
    undefined,
    who,
    {
      report: (...report) => void reports.push(report),
    },
  )
  let operator = working(rootOf(eid, person), 'recipes', 'started').operator
  try {
    let reset = { ready: true as const, standing: page.standing()!, operator }
    await page.hear(reset)
    await until(() => reports.length > 0)
    await page.hear(reset)
    assertEquals(
      reports.map(([error, place, tags]) => [
        error.message,
        place,
        tags.delivery,
      ]),
      [[
        'Navigation missed (navigator unavailable)',
        'Operator navigation',
        'replay',
      ]],
    )
    assertEquals(page.document.querySelectorAll('.Toast a').length, 1)
  } finally {
    page.leave()
  }
})
