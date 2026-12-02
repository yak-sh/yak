// A newcomer watching their Operator build their app (D-146737): the app
// their address names opens beside the conversation on Preview, with Data,
// Commands, and Workflow when it has one. Its
// preview is the draft until it is released, then the app itself. An
// address naming no app opens none, whatever the chat has made. The page
// draws the app from the side's row of it, and what it is made of from the
// page graph's read of it (canvas-read.ts), as the browser draws it
// (@yaks/platform/app-canvas-browser).

import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import type { Item } from '@yaks/model'
import { appStore, directoryOf } from './directory.ts'
import { toolEid } from '@yaks/tools'
import { platform } from './testing.ts'
import { operatorModel, operatorService } from './operator-testing.ts'
import { receive } from './operator-channels.ts'
import { chatPage } from './operator-page.ts'
import { making } from './canvas-read.ts'
import { drawCanvas } from '@yaks/platform/app-canvas-browser'
import { DRAWN } from '@yaks/platform/page-graph'

let p = platform('operator-made')
let person = crypto.randomUUID(), eid = crypto.randomUUID()
let dir = directoryOf(p.env.STORE)
await dir.apply({
  entities: [
    {
      entity: { eid: person },
      person: {},
      newcomer: { at: new Date().toISOString() },
    },
    { entity: { eid }, space: { slug: 'plum', store: 'plum' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
  ],
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })
let space = (await dir.at(eid))!
let who = { person, role: 'owner' as const, space: eid }

let call = (name: string, args: object): Item => ({
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
})
let file = (path: string, content: unknown) => ({
  path,
  content: typeof content == 'string' ? content : JSON.stringify(content),
})
// What the Operator does for each message: a step a turn, then its reply.
let turns: Item[][] = []
let service = operatorService(
  p.env,
  who,
  operatorModel((req) =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: turns.shift() ?? [{ kind: 'assistant', text: 'Done.' }],
      cost: 0.001,
    })
  ),
)
p.env.BUILDER = service.binding

// The newcomer's chat, at an address naming `chosen`, once the Operator has
// taken `steps`.
let at = (chosen: string | null) => async (...steps: Item[]) => {
  turns.push(...steps.map((s) => [s]))
  await receive(service.store, { space: eid, person, channel: 'chat' }, 'Go on')
  await service.drain()
  let apps = (await dir.apps(space)).map((a) => ({
    eid: a.eid,
    slug: a.slug,
    title: a.title,
    source: a.source,
  }))
  let { document } = parseHTML(
    await (await chatPage(p.env, space, who, 'new', { apps }, chosen))
      .text(),
  )
  let canvas = document.querySelector<HTMLElement>('[data-canvas-view]')
  if (canvas) {
    let app = apps.find((a) => a.slug == chosen)!
    drawCanvas(canvas, {
      apps: JSON.parse(document.querySelector(DRAWN)!.textContent!).rows,
      making: await making(p.env, dir, who, app.eid),
    })
  }
  let part = (id: string) => document.querySelector(`[data-part=${id}]`)
  let names = (id: string) =>
    [...part(id)?.querySelectorAll('.Rows_Name') ?? []].map((e) =>
      e.textContent
    )
  return {
    app: document.querySelector('.Talk_App')?.getAttribute('data-app'),
    open: document.querySelector('[name=made][checked]')?.getAttribute(
      'value',
    ),
    keeps: names('keeps'),
    does: names('does'),
    // The steps of how it runs, each with what it waits for, stage by stage.
    runs: [...part('runs')?.querySelectorAll('.Notice, .Rows_Item') ?? []]
      .map((e) => e.textContent),
    preview: part('preview')?.querySelector('iframe')?.getAttribute('src') ??
      part('preview')?.textContent,
    // Its frames by which they are, and the radios that switch them and
    // which is on.
    frames: Object.fromEntries(
      [...part('preview')?.querySelectorAll('iframe') ?? []].map((f) => [
        f.getAttribute('data-frame'),
        f.getAttribute('src'),
      ]),
    ),
    switch: [...part('preview')?.querySelectorAll('.Check') ?? []].map((
      c,
    ) => [c.textContent, c.querySelector('input')?.hasAttribute('checked')]),
    // Anything said beside the frames: an address or a line about them.
    said: [...part('preview')?.querySelectorAll('a, p') ?? []].length,
    // Where each page listed in Commands is shown.
    pages: [...part('does')?.querySelectorAll('[data-shows]') ?? []].map((
      a,
    ) => [a.getAttribute('target'), a.getAttribute('href')]),
    asks: document.querySelector('#ask [name=app]')?.getAttribute('value'),
  }
}

let after = at('recipes')

let words = {
  $defs: {
    recipe: { properties: { serves: { type: 'number' } } },
    plan_week: {
      tool: true,
      description: 'Picks seven dinners.',
      query: '.recipe',
    },
  },
}
let started = await after(
  call('app_new', { slug: 'recipes', title: 'Recipe box' }),
  call('app_files', { app: 'recipes', files: [file('vocab.json', words)] }),
)
let drawn = await after(
  call('app_files', {
    app: 'recipes',
    files: [file('index.html', '<h1>Recipes</h1>')],
  }),
)
let live = await after(
  call('app_deploy', { app: 'recipes', message: 'Release the recipes page.' }),
)
let changing = await after(
  call('app_files', {
    app: 'recipes',
    files: [file('index.html', '<h1>Every recipe</h1>')],
  }),
)
let again = await after(
  call('app_deploy', { app: 'recipes', message: 'Release the recipes page.' }),
)

test('beside a newcomer’s chat, what their app keeps and can do as their Operator decides them, before any page', () => {
  equal(started, {
    app: 'recipes',
    open: 'preview',
    keeps: ['Recipe'],
    does: ['Plan week', 'Add and find app records'],
    runs: [],
    preview:
      `No preview for Recipe box yet. The preview opens when ${space.operator} writes the draft.`,
    frames: {},
    switch: [],
    said: 1,
    pages: [],
    asks: 'recipes',
  })
})

test('its preview opens once its first page is drawn: the draft, following each write', () => {
  equal(drawn.open, 'preview')
  ok(
    /^https:\/\/plum\.yaks\.app\/recipes\/~[a-z0-9]{12}\/$/.test(
      String(drawn.preview),
    ),
    String(drawn.preview),
  )
  // Commands lists the page, which its draft shows.
  equal(drawn.does.at(-1), 'Recipes')
  equal(drawn.pages, [['preview-draft', drawn.preview ?? null]])
  equal([drawn.switch, drawn.said], [[], 0])
})

test('once released, its preview is the app itself, live', () => {
  equal(live.open, 'preview')
  equal(live.preview, 'https://plum.yaks.app/recipes/')
  equal([live.switch, live.said], [[], 0])
  equal(live.pages, [['preview-live', 'https://plum.yaks.app/recipes/']])
})

test('while a live app has changes not yet released, its preview shows the draft, named for its last edit, with a switch to live and nothing else above them', () => {
  equal(changing.open, 'preview')
  equal(changing.switch, [['Edited just now', true], ['Live', false]])
  equal(changing.said, 0)
  equal(Object.keys(changing.frames), ['draft', 'live'])
  ok(
    /^https:\/\/plum\.yaks\.app\/recipes\/~[a-z0-9]{12}\/$/.test(
      String(changing.frames.draft),
    ),
    String(changing.frames.draft),
  )
  equal(changing.frames.live, 'https://plum.yaks.app/recipes/')
  // Released, they are the app itself again.
  equal(again.frames, { live: 'https://plum.yaks.app/recipes/' })
})

// They keep it: with an address, they are signed in like anyone.
await dir.apply({
  entities: [{
    entity: { eid: person },
    email: { address: 'kept@example.com' },
  }],
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })
test('an address naming no app opens none beside the chat, whatever its Operator made there', async () => {
  equal(
    (await at(null)(call('app_files', { app: 'recipes', op: 'list' }))).app,
    undefined,
  )
  equal((await at(null)(call('app_new', { slug: 'shelf' }))).app, undefined)
})

// A workflow in its store: two steps reading a text that arrived, and a third
// reading both, each saying what it reads with a `requires` edge.
let recipes = (await dir.apps(space)).find((a) => a.slug == 'recipes')!
let [heard, priced, answered] = ['Heard', 'Priced', 'Answered'].map((
  title,
) => ({
  entity: { eid: crypto.randomUUID() },
  doc: { title },
  builder: { query: '$t .text', to: toolEid('plan_week'), immediate: true },
}))
let needs = (from: { entity: { eid: string } }, to: typeof from) => ({
  entity: { eid: crypto.randomUUID() },
  edge: { from: from.entity.eid, to: to.entity.eid },
  requires: {},
})
let wrote = await appStore(p.env.STORE, space, recipes)('/apply', {
  method: 'POST',
  body: JSON.stringify([
    heard,
    priced,
    answered,
    needs(answered, heard),
    needs(answered, priced),
  ]),
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })
equal(wrote.status, 200, await wrote.text())
let running = await after()

test('how an app runs: its builders stage by stage, side by side where none requires another', () => {
  equal(running.runs, [
    'First, side by side',
    'HeardFor each new row it watches for',
    'PricedFor each new row it watches for',
    'Then',
    'AnsweredAfter Heard and Priced',
  ])
})
