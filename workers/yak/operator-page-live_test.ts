// The Operator's chat page as its conversation moves on: read once, redrawn as
// lines land, and let go of when it is left.

import {
  operatorReading,
  readingAsked,
  readingOf,
} from '@yaks/operator/operator-reading'
import { test, tick, until } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { directoryOf } from './directory.ts'
import type { Who } from '@yaks/platform/caller'
import { talking } from '@yaks/operator/testing-conversations'
import { openedOf, operatorFrames } from '@yaks/operator/operator-host'
import { operatorStore } from './operator-store.ts'
import { inputOf } from '@yaks/session'
import { sources, stays, swap } from '@yaks/ui/navigate'
import { operatorPages } from './operator-draft-probe.ts'

let {
  who,
  p,
  person,
  eid,
  space,
  base,
  serve,
  storage,
  load,
  net,
  begun,
  opened,
  SCREEN,
} = await operatorPages('operator-page-live')
let road = await begun('Post the road millage notice')
let park = await begun('Book the park pavilion for June')

test('swapping between conversations and leaving for Manage lets go of each chat', async () => {
  let stash = storage()
  // Leave with timers still pending, regardless of when the runner would
  // have fired them. The renderer's after-paint callbacks belong to the tab.
  let visit = (chat: string, view?: Awaited<ReturnType<typeof load>>['view']) =>
    load(stash, false, chat, {}, undefined, undefined, who, {
      view,
      holdTimers: true,
    })
  let first = await visit(road)
  let doc = first.document as unknown as Document
  let menu = doc.getElementById('menu')
  await first.heard()
  let field = () =>
    doc.querySelector<HTMLInputElement>(
      '.Frame_Bar form[role=search]:not([hidden]) input[type=search]',
    )!
  let search = field()
  let matches = doc.getElementById(search.getAttribute('aria-controls')!)!
  search.value = 'millage'
  search.dispatchEvent(new doc.defaultView!.Event('input', { bubbles: true }))
  assertStringIncludes(matches.textContent!, 'Post the road millage notice')
  assert(!stays(doc), 'the navigator can leave the conversation in place')
  first.leave()
  // The tab's page graph stays open, holding no page's drafts or
  // conversation, and the page's own socket is closed.
  assertEquals([opened(first), first.conversing()], [[], 0])
  assertEquals(first.drafting(), 0)
  assertEquals(first.intervals.size, 0)
  assertEquals(first.timeouts(), 0)
  assert(!doc.querySelector('#ask'))
  // Its lines stay standing, let go of, for the page laid over next to keep
  // (operator-talk-browser.ts `close`).
  assertEquals(doc.querySelectorAll('[data-task]').length, 1)

  let second = await visit(park, first.view)
  await second.heard()
  assertEquals(field().value, '')
  assertEquals([opened(second), second.conversing()], [SCREEN, 1])
  assertEquals(second.stores.length, 1)
  assertEquals(second.intervals.size, 1)
  assertEquals(doc.querySelectorAll('#ask').length, 1)
  assert(doc.getElementById('menu') == menu)
  assertStringIncludes(
    doc.querySelector('[data-conversation]')!.textContent!,
    'Book the park pavilion',
  )
  assertEquals(doc.querySelectorAll('[data-task]').length, 1)

  // Where the tab is goes on its page graph's socket.
  let tabs = () =>
    second.stores.flatMap((s) => s.sent).filter((d) => 'tab' in JSON.parse(d))
      .length
  let before = tabs()
  second.focus()
  assertEquals(tabs(), before + 1)
  // A line's menu is the page's to answer, and only the page shown answers.
  let link = doc.querySelector<HTMLElement>('[data-entry-link]')!
  second.press(link)
  await until(() => second.copied.length)
  assertStringIncludes(second.copied[0], '#row-' + link.dataset.entryLink)
  assertEquals(first.copied, [])

  second.leave()
  let manage = parseHTML(
    '<html><head><script data-navigate src="/_navigate.js"></script></head><body><main>Manage</main></body></html>',
  ).document
  swap(doc, manage as unknown as Document, sources(doc, base), () => {}, base)
  assertEquals(doc.querySelector('main')?.textContent, 'Manage')
  assertEquals([opened(second), second.conversing()], [[], 0])
  assertEquals(second.drafting(), 0)
  assertEquals(second.intervals.size, 0)
  assertEquals(second.timeouts(), 0)

  let back = await visit(road, second.view)
  await back.heard()
  assertEquals([opened(back), back.conversing()], [SCREEN, 1])
  assertEquals(back.stores.length, 1)
  assertStringIncludes(
    doc.querySelector('[data-conversation]')!.textContent!,
    'Post the road millage notice',
  )
  back.leave()
})

test('a tab watching its conversation is where its person is on that Operator, until it is left', async () => {
  let { seen } = await import('./whereabouts.ts')
  // Someone of their own, so no other test's tab of theirs is open.
  let cy = crypto.randomUUID()
  await directoryOf(p.env.STORE).apply({
    entities: [
      { entity: { eid: cy }, person: {} },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person: cy, space: eid, role: 'editor' },
      },
    ],
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
  let tab = async () => (await seen(p.env, cy, eid))?.tab
  let page = await load(storage(), false, 'new', {}, undefined, undefined, {
    person: cy,
    role: 'editor',
    space: eid,
  } as Who)
  await page.heard()
  page.focus()
  await until(async () => await tab() == 'here', { label: 'here' })
  page.leave()
  await until(async () => await tab() == undefined, { label: 'gone' })
})

test('a page whose reads meet a deploy’s 502 reads again and catches up quietly', async () => {
  let page = await load(storage(), false, park, {}, undefined, 'deploying')
  let box = page.document.querySelector('[data-conversation]')!
  // where the conversation stands, moved by a line the page has not drawn
  await page.hear({ ready: true, standing: 'moved' })
  await page.heard()
  await until(() => page.talks() >= 2 && box.querySelector('[data-task]'))
  assertEquals(page.failed.size, 2, 'the draft and the conversation met it')
  assertEquals(page.talks(), 2, 'the conversation is read again')
  assertEquals(!!box.querySelector('[data-task]'), true)
  assertEquals(page.status(), '')
  page.leave()
})

// The page is served with the conversation drawn, and the Operator's answer
// to its watch of it reads it again only when a line landed between the two
// (where it stands, a helper's lines too: operator-host_test.ts).
test('opening the chat app reads the conversation once, with the page', async () => {
  let page = await load(storage(), false, park)
  await page.answered()
  await tick()
  let still = page.talks()
  page.leave()
  // Its page graph's first handshake goes unanswered while a line lands.
  let landed = await load(storage(), false, park, {}, undefined, 'held')
  let box = landed.document.querySelector('[data-conversation]')!
  let store = await operatorStore(p.states.get(`builder ${eid}`)!.storage)
  let { session } = await openedOf(store, park)
  await store.g.apply([{
    entity: { eid: crypto.randomUUID() },
    entry: { session: session!.entity.eid },
    content: { body: 'Ask for the north shelter as well' },
  }], { trusted: true })
  await landed.pass(60_000, () => landed.talks() > 0)
  await landed.received()
  assertEquals([still, landed.talks()], [0, 1])
  assertStringIncludes(box.innerHTML, 'Ask for the north shelter as well')
  landed.leave()
})

test('archive and restore while disconnected refresh the conversation once on reconnect', async () => {
  let store = await operatorStore(p.states.get(`builder ${eid}`)!.storage)
  let id = ''
  for (let archived of [true, false]) {
    let page = await load(storage(), false, park)
    try {
      id ||= page.document.querySelector('[data-entry-archive]')!
        .getAttribute('data-entry-archive')!
      await store.g.apply([{
        entity: { eid: id },
        archived: archived ? {} : null,
      }], { trusted: true })
      await page.answered()
      let restores = () =>
        page.document.querySelector(`[data-entry-archive="${id}"]`)
          ?.hasAttribute('data-entry-restore')
      await until(() => restores() == archived)
      assertEquals(page.talks(), 1)
      // read from where the page began (operator-host_test.ts)
      assertEquals(
        String(
          readingAsked(new URL(page.reads[0], base).searchParams.get('q')!)
            ?.from,
        ),
        page.document.querySelector('[data-task]')!.getAttribute('data-from'),
      )
      assertEquals(restores(), archived)
    } finally {
      page.leave()
    }
  }
})

// The person's words are on the page from the moment they are sent, with
// the files sent beside them: a read while the Operator has yet to take
// them in draws them where their line will be, and that line takes their
// place, once.
test('words sent are drawn before the Operator takes them in, then once as its line', async () => {
  let body = new FormData()
  body.set('say', 'Ask the shelter about tables')
  body.set('request', crypto.randomUUID())
  body.set(
    'file',
    new File(['six tables'], 'tables.txt', { type: 'text/plain' }),
  )
  await serve(base, { method: 'POST', body })
  let reading = async () =>
    (await (await serve(`${base}?talk=${park}`)).json()) as {
      html: string
      aside?: { turn: { what: string } | null }
    }
  let read = async () => (await reading()).html
  // Before it is taken in, the turn is under way wherever the page says so:
  // the line under the conversation, the yak beside the box, the aside.
  let before = await reading()
  let thread = parseHTML(before.html).document.querySelector('[data-task]')!
  assertEquals(
    [
      thread.querySelector('[data-now]')?.textContent,
      thread.getAttribute('data-doing'),
      before.aside?.turn?.what,
    ],
    ['Thinking…', 'thinking', 'Thinking…'],
  )
  let waiting = before.html
  await p.builder(eid).alarm()
  await p.settled()
  let taken = await read()
  let line = `id="row-${inputOf(String(body.get('request')))}"`
  let file = `?attachment=${body.get('request')}&amp;file=0`
  assertEquals(
    [waiting, taken].map((html) => [
      [...parseHTML(html).document.querySelectorAll('.Transcript_Bubble')]
        .filter((
          node,
        ) => node.textContent == 'Ask the shelter about tables').length,
      html.includes(line),
      html.includes(file),
    ]),
    [[1, true, true], [1, true, true]],
  )
})

// The lines before those a page holds are read by themselves: the newest
// entries before the sequence asked for, none after it.
test('a read of earlier lines answers those before the sequence it names', async () => {
  let read = async (query: string) =>
    parseHTML(
      (await (await serve(`${base}?talk=${park}${query}`)).json()).html,
    ).document
  let rows = (page: Document) =>
    [...page.querySelectorAll('.Transcript_Row')].map((r) => r.id)
  let newest = await read('')
  let earlier = await read('&before=2')
  console.log('ROWS', rows(newest).length, rows(earlier).length)
  assertEquals(rows(earlier), rows(newest).slice(0, 1))
  assertEquals(earlier.querySelector('[data-more]'), null)
  assertEquals(
    earlier.querySelector('[data-from]')?.getAttribute('data-from'),
    '0',
  )
})

// A read answers the conversation as it stood when asked: a line a step
// put in place meanwhile is read again, never drawn over (when a read holds
// a step heard meanwhile: operator-talk_test.ts `rereading`, and
// operator-host_test.ts).
test('a line heard while the page reads the conversation stays on it', async () => {
  let page = await load(storage(), false, park)
  await page.answered()
  await tick()
  let box = page.document.querySelector('[data-conversation]')!
  let release = () => {}
  net.slow = new Promise((ok) => release = ok)
  await page.hear({ ready: true, standing: 'moved' })
  await until(page.talks)
  net.slow = undefined
  await begun('Ask for the lakeside shelter too')
  let heard = await until(() =>
    box.innerHTML.includes('Ask for the lakeside shelter too')
  )
  release()
  await until(() => page.talks() >= 2)
  await page.received()
  assertEquals(
    [heard, box.innerHTML.includes('Ask for the lakeside shelter too')],
    [true, true],
  )
  page.leave()
})

// Words of the person the page showed are never taken off it by a read that
// leaves them out, and the tracker hears of it then; but words removed from
// the store (operator_remove) leave the page with them, and nobody hears.
test(
  'a read that leaves out words the page showed keeps their order and reports it, unless they were removed',
  async () => {
    let page = await load(storage(), false, park)
    await page.answered()
    await tick()
    let card = page.document.querySelector('[data-task]') as HTMLElement
    let ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
    let words = ['Keep my first words', 'Keep my next words', 'Gone words']
    // The first two still stand in the store, outside the conversation; the
    // last was removed.
    let { g } = await operatorStore(p.states.get(`builder ${eid}`)!.storage)
    await g.apply(
      ids.slice(0, 2).map((id, i) => ({
        entity: { eid: id },
        content: { body: words[i] },
      })),
      { trusted: true },
    )
    await page.hear({
      operator: {
        task: card.dataset.task,
        lines: {
          lines: ids.map((id) => ({ id, uses: [id] })),
          entries: ids.map((id, i) => ({
            entity: { eid: id },
            entry: { session: card.dataset.task, seq: 1000 + i },
            created: { at: new Date().toISOString() },
            content: { body: words[i] },
          })),
          helpers: [],
          offers: {},
          tools: {},
        },
        now: '',
      },
    })
    let reported: string[] = []
    let was = globalThis.reportError
    globalThis.reportError = (e: unknown) => void reported.push(String(e))
    try {
      await page.hear({ ready: true, standing: 'moved' })
      await until(() => reported.length == 2)
      await tick()
      assertEquals(
        [...page.document.querySelectorAll('.Transcript_Bubble')]
          .map((r) => r.textContent).filter((t) => words.includes(t!)),
        words.slice(0, 2),
      )
      assertEquals(
        reported.sort(),
        ids.slice(0, 2).map((id) =>
          `Error: The Operator chat page left out words of the person it had shown: ${id}`
        ).sort(),
      )
    } finally {
      globalThis.reportError = was
      page.leave()
    }
  },
  { tags: ['window'] },
)

// The aside in the margin (operator-aside.ts), kept live from the graph: a
// helper's own page shows its turn under way as each of its steps lands, and
// the conversation that started it lists it with how it stands, linked to
// its run.
test('a helper’s page and its conversation’s aside follow its steps as they land', async () => {
  let store = await operatorStore(p.states.get(`builder ${eid}`)!.storage)
  let { g } = store
  let { session } = await openedOf(store, park)
  let parent = session!.entity.eid
  let call = crypto.randomUUID(), helper = crypto.randomUUID()
  let step = (b: object) =>
    g.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: helper },
      ...b,
    }], { trusted: true })
  await g.apply([
    {
      entity: { eid: call },
      entry: { session: parent },
      call: { to: crypto.randomUUID(), args: {} },
    },
    { entity: { eid: helper }, session: {}, spawned: { parent, call } },
  ], { trusted: true })
  await step({ content: { body: 'Import the people CSV' }, using: {} })
  let own = await load(storage(), false, helper)
  let theirs = await load(storage(), false, park)
  let text = (page: typeof own, at: string) =>
    page.document.querySelector(at)?.textContent ?? ''
  // How a row stands is its mark's label, beside its title.
  let stands = (page: typeof own, at: string) =>
    page.document.querySelector(`${at} .Rows_Name .Dot`)
      ?.getAttribute('aria-label') ?? ''
  let row = `[data-helping] [data-help="${helper}"]`
  // The helper reads the same wherever it is drawn: in the aside, in the
  // step that started it, and in the aside on its own page.
  let alike: string[][] = []
  let drawn = () => {
    let at = `[data-help="${helper}"] .Rows_Meta`
    alike.push(
      [
        text(theirs, `[data-helping] ${at}`),
        text(theirs, `[data-conversation] ${at}`),
        text(own, `[data-self] ${at}`),
      ].map((t) => t.replace(/\d+s$/, 'Ns')),
    )
    // The aside's row says how it stands, and off yaks.app where it runs.
    let says = (page: typeof own, at: string) =>
      text(page, at).replace(/\d+s$/, 'Ns')
    return [
      `${stands(theirs, row)}: ${says(theirs, `${row} .Rows_Name`).trim()} · ${
        says(theirs, `${row} .Rows_Meta`)
      }`,
      says(theirs, `${row} [data-runs]`),
    ].filter(Boolean)
  }
  let first = drawn()
  let link = theirs.document.querySelector(`${row} a`)?.getAttribute('href')
  // The Operator's frames, which this test tells of the helper's steps it
  // writes, each step said to both pages as their conversations hear it.
  let frames = operatorFrames(
    store,
    undefined,
    () => Promise.resolve({ opens: link?.replace(/\/[^/]+$/, '') }),
  )
  let watches = [own, theirs].map((page) => ({
    page,
    heard: 0,
    watch: talking(frames, person, eid),
  }))
  await Promise.all(watches.map((w) => w.watch.ready()))
  let tell = async (session: string) => {
    await frames.tell(session)
    for (let w of watches) {
      for (let step of w.watch.steps().slice(w.heard)) {
        w.heard++
        await w.page.hear({ operator: step })
      }
    }
  }
  await tell(helper)
  let tool = crypto.randomUUID()
  await step({ ask: {}, using: {} })
  await step({
    entity: { eid: tool },
    call: { to: crypto.randomUUID(), args: {} },
  })
  await tell(helper)
  let running = drawn()
  await step({ result: { call: tool }, content: { body: 'ok' } })
  await step({ output: {}, content: { body: 'Imported 100 people.' } })
  await tell(helper)
  let ended = drawn()
  own.leave()
  theirs.leave()
  assertEquals(first, [
    'Running: Import the people CSV · Thinking · Ns',
  ])
  assertEquals(
    link?.endsWith(`/${helper}`),
    true,
    'the helper links to its run',
  )
  assertEquals(
    running[0].includes('Thinking'),
    false,
    'its tool, not thinking',
  )
  assertStringIncludes(running[0], 'Running: ')
  assertEquals(ended, [
    'Done: Import the people CSV · just now',
  ])
  assertEquals(alike, [
    Array(3).fill('Thinking · Ns'),
    alike[1].map(() => alike[1][0]),
    Array(3).fill('just now'),
  ])
  assertEquals(
    theirs.document.querySelector(`${row} a`)?.getAttribute('href'),
    link,
  )
})

// On a phone, or wherever the aside is put away, the bar's button to it
// wears a summary: a dot for the turn and each helper, how many more past
// three, drawn again as each lands, and it opens the aside as a layer.
test('the bar’s button to the aside shows a dot for each, the running first, “+N” past three, and opens it', async () => {
  let store = await operatorStore(p.states.get(`builder ${eid}`)!.storage)
  let { g } = store
  let { session } = await openedOf(store, park)
  let parent = session!.entity.eid
  let line = (session: string, b: object) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    ...b,
  })
  let helpers = Array.from({ length: 5 }, () => crypto.randomUUID())
  let ends = [
    { output: {}, content: { body: 'Imported.' } },
    { exception: {}, content: { body: 'The sandbox stopped.' } },
  ]
  for (let [i, helper] of helpers.entries()) {
    let call = crypto.randomUUID()
    await g.apply([
      line(parent, {
        entity: { eid: call },
        call: { to: crypto.randomUUID(), args: {} },
      }),
      { entity: { eid: helper }, session: {}, spawned: { parent, call } },
      line(helper, { content: { body: `Helper ${i}` }, using: {} }),
      ...ends[i] ? [line(helper, ends[i])] : [],
    ], { trusted: true })
  }
  let page = await load(storage(), false, park)
  let { document } = page
  let button = () => document.querySelector('.Frame_Bar [data-aside-open]')!
  let glance = () => button().querySelector('[data-glance]')!
  let aside = document.querySelector('#aside [data-aside]')!
  let dots = () =>
    [...glance().querySelectorAll('.Dot')].map((d) => d.className)
  // Each helper the list draws; the turn under way is said under the lines,
  // never in the list (T-6408), though the summary has a dot for it.
  let listed = document.querySelectorAll('[data-helping] > *').length
  let turns = document.querySelectorAll('[data-aside] [data-turn]').length
  let first = {
    dots: dots(),
    more: glance().textContent,
    hidden: aside.hasAttribute('hidden'),
    opens: button().getAttribute('href'),
  }
  // A helper's step lands: its dot changes, and the button says so.
  let at = new Date().toISOString()
  await page.hear({
    operator: {
      task: document.querySelector('[data-task]')?.getAttribute('data-task'),
      helping: {
        session: helpers[2],
        title: 'Helper 2',
        standing: 'failed',
        step: 'It stopped.',
        since: at,
        until: at,
      },
    },
  })
  let label = button().getAttribute('aria-label')
  let description = button().getAttribute('aria-description')
  page.leave()
  assertEquals(first.hidden, false)
  assertEquals(first.opens, '#aside')
  assertEquals(
    first.dots,
    Array(2).fill('Dot Dot-active'),
    'two dots, the running first, then how many more',
  )
  assertEquals(listed >= helpers.length, true, 'each helper')
  assertEquals(turns, 0, 'the turn is said once, under the lines')
  assertEquals(first.more, `+${1 + listed - 2}`, 'a dot for the turn too')
  assertEquals(label, 'Open the conversation panel')
  assertStringIncludes(description!, '2 failed')
})

// A step that changed no line.
let none = { lines: [], entries: [], helpers: [], offers: {}, tools: {} }

// A reply's words reach the page as they are written, through its page
// graph and no socket of their own, and are drawn once: across a reconnect
// mid-reply, which answers with the words so far, and as the step that wrote
// them lands.
test('a reply shows as it is written, once across a reconnect, until its step lands', async () => {
  let page = await load(storage(), false, park)
  let task = page.document.querySelector('[data-task]')!.getAttribute(
    'data-task',
  )!
  let last = () =>
    page.document.querySelector('[data-conversation] .Transcript_Activity')!
      .lastElementChild!.textContent!
  await page.answered()
  await page.hear({ typing: 'It is the ', writing: task })
  await page.hear({ typing: 'lentil soup.' })
  let written = last()
  let talks = page.talks()
  // The page graph's socket opens again: the conversation stands where the
  // page drew it, and the reply's words so far come whole.
  await page.hear({
    ready: true,
    standing: page.standing()!,
    typing: 'It is the lentil soup. With bread.',
    writing: task,
  })
  let again = last()
  await page.hear({ operator: { task, lines: none, now: '' } })
  let own = opened(page)
  let landed = page.document.querySelector('[data-conversation]')!.textContent!
  page.leave()
  assertStringIncludes(written, 'It is the lentil soup.')
  assertStringIncludes(again, 'It is the lentil soup. With bread.')
  assertEquals(again.split('It is the').length, 2, 'drawn once')
  assertEquals(page.talks(), talks, 'nothing read again')
  assertEquals(
    landed.includes('With bread.'),
    false,
    'the step took its place',
  )
  assertEquals(own, SCREEN, 'only its screen has a socket of its own')
})

test("the store's /query answers a conversation as its page reads it, and one that is missing with no row", async () => {
  let ask = async (open: string) => {
    let q = encodeURIComponent(operatorReading({ space: space.eid, open }))
    let answer = await serve(`${base}/query?q=${q}`)
    return [answer.status, await answer.json()] as const
  }
  let [status, rows] = await ask(park)
  let got = readingOf(rows)
  assertEquals(status, 200)
  assertEquals(!!got?.title && !!got.read?.lines.length, true)
  // What a client that did not open the page keeps their draft by.
  let talked = await (await serve(`${base}?talk=${park}`)).json()
  assertEquals(
    [got?.person, `operator:${got?.begun}`],
    [talked.person, talked.place],
  )
  assertEquals(await ask(crypto.randomUUID()), [200, []])
})
