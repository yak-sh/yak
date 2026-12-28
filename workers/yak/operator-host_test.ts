// What the Operator's store answers a chat page's read of its conversation
// (operator-host.ts `conversationOf`), read from a store in memory.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { inputOf } from '@yaks/session/intake'
import { TAKE } from '@yaks/ux/conversation'
import type { Lines } from '@yaks/operator/operator-draw'
import { covers } from '@yaks/operator/operator-talk'
import { operatorRender, paintWith } from '@yaks/operator/operator-render'
import type { Paint, StepPicture } from '@yaks/operator/operator-picture'
import {
  conversationOf,
  operatorFrames,
  standingAt,
} from '@yaks/operator/operator-host'
import { talking } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'

let operatorMemory = await hostedOperatorMemory()

// A conversation past a page's first read: a step, the person's words, then
// more steps than a read of the newest lines holds.
let store = operatorMemory()
let growing = crypto.randomUUID(), person = crypto.randomUUID()
let space = crypto.randomUUID()
let said = ['Book the pavilion', 'And the north shelter']
let line = (text: string, output = false) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session: growing },
  content: { body: text },
  ...output ? { output: {} } : {},
})
await store.g.apply([
  {
    entity: { eid: growing },
    session: {},
    operator_session: { space, person },
  },
  line('An earlier step', true),
  ...said.map((text) => line(text)),
  ...Array.from({ length: TAKE + 2 }, (_, i) => line(`Step ${i}`, true)),
  line('The newest request'),
], { trusted: true })
let words = async (from?: number) => {
  let { html } = await conversationOf(store, '/operator', growing, { from })
  let { document } = parseHTML(html)
  return {
    from: document.querySelector('[data-task]')?.getAttribute('data-from'),
    said: [...document.querySelectorAll('.Transcript_Bubble')]
      .map((b) => b.textContent),
  }
}

// A page reads again from where it began, so the steps that came since
// never slide the oldest words it shows out of what the read answers.
test('a read from where a page began holds every line since, however many steps came', async () => {
  equal(await words(1), {
    from: '1',
    said: [...said, 'The newest request'],
  })
  equal((await words()).said, ['The newest request'])
})

// A conversation whose step started a helper, told what to do.
let parent = crypto.randomUUID(), helper = crypto.randomUUID()
let call = crypto.randomUUID()
let told = (instructions: string) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session: helper },
  ask: {},
  sending: { instructions },
})
await store.g.apply([
  { entity: { eid: parent }, session: {}, operator_session: { space, person } },
  {
    entity: { eid: call },
    entry: { session: parent },
    call: { to: crypto.randomUUID(), args: {} },
  },
  { entity: { eid: helper }, session: {}, spawned: { parent, call } },
  told('Find the pavilion’s June dates'),
], { trusted: true })
let drawn = await conversationOf(store, '/operator', parent)
let opened = await standingAt(store, parent, { person, space })
await store.g.apply([told('Find the north shelter’s June dates too')], {
  trusted: true,
})
let landed = await standingAt(store, parent, { person, space })
let again = await conversationOf(store, '/operator', parent)

// A page's socket opening reads the conversation again only when its
// standing moved since the page was drawn (operator-draft_test.ts), and a
// helper the conversation draws moves it as its own lines do.
test('a conversation stands where it was drawn until a line lands, its helper’s too', () => {
  equal(opened, drawn.standing)
  equal(landed == drawn.standing, false)
  equal(landed, again.standing)
})

test('what a helper is told anew adds no line to the conversation that started it', () => {
  let lines = (html: string) =>
    parseHTML(html).document.querySelectorAll('.Transcript_Entry').length
  equal(lines(drawn.html) > 0, true)
  equal(lines(again.html), lines(drawn.html))
})

// The conversation moves on past the step that started its helpers, by more
// lines than a page draws: one still at work, one that just ended, one that
// ended days ago, and an old one at work again.
let busy = crypto.randomUUID()
let ago = new Date(Date.now() - 3 * 86_400_000).toISOString()
let started = (title: string, at?: string, ended?: boolean) => {
  let eid = crypto.randomUUID(), call = crypto.randomUUID()
  let created = at ? { created: { at } } : {}
  let entry = (b: object) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session: eid },
    ...created,
    ...b,
  })
  return [
    {
      entity: { eid: call },
      entry: { session: busy },
      call: { to: crypto.randomUUID(), args: {} },
    },
    {
      entity: { eid },
      session: {},
      doc: { title },
      spawned: { parent: busy, call },
      ...created,
    },
    entry({ content: { body: title }, using: {} }),
    ...ended ? [entry({ output: {}, content: { body: 'Done.' } })] : [],
  ]
}
await store.g.apply([
  { entity: { eid: busy }, session: {}, operator_session: { space, person } },
  ...started('At work'),
  ...started('Just ended', undefined, true),
  ...started('Ended days ago', ago, true),
  ...started('At work again', ago),
  ...Array.from({ length: TAKE + 20 }, (_, i) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session: busy },
    content: { body: `Reply ${i}` },
    output: {},
  })),
], { trusted: true })
let moved = await conversationOf(store, '/operator', busy)
let stands = await standingAt(store, busy, { person, space })

test('the aside keeps its helpers when the conversation moves on past the step that started them', () => {
  equal(
    moved.aside?.helpers.map((h) => [h.title, h.standing]).toSorted(),
    [
      ['At work again', 'running'],
      ['At work', 'running'],
      ['Just ended', 'done'],
    ],
  )
  equal(moved.html.includes('At work'), false, 'no row among the lines')
  equal(moved.standing, stands)
})

// A page that hears a step while it reads reads once more only when what
// the read answered does not hold the step (operator-talk.ts `rereading`):
// each step says where its session stands after it, and a read where its
// conversation stands.
let frames = operatorFrames(store)
let watch = talking(frames, person, space, growing)
await watch.ready()
let stepped = async (text: string) => {
  await store.g.apply([line(text, true)], { trusted: true })
  await frames.tell(growing)
  return watch.steps().at(-1)?.at as string
}
let before = await stepped('A step the read holds')
let read = await conversationOf(store, '/operator', growing, { from: 1 })
let after = await stepped('A step after the read')

test('a read holds the steps that landed before it, and none after', () => {
  equal([covers(read.standing, before), covers(read.standing, after)], [
    true,
    false,
  ])
})

let incoming = operatorMemory()
let root = crypto.randomUUID(), request = crypto.randomUUID()
let wordsOf = 'Review the proposal'
await incoming.g.apply([{
  entity: { eid: root },
  session: {},
  operator_session: { space, person },
}, {
  entity: { eid: request },
  operator_request: { space, person, channel: 'chat', app: 'budget' },
  doc: { body: wordsOf },
}], { trusted: true })
let offline = () => Promise.reject(new Error('Private directory error'))
let reopen = () =>
  conversationOf({ ...incoming, chatApps: offline }, '/chat', root, {
    root,
    threaded: true,
    named: offline,
  })
test('an intake failure survives reopening without app labels, and ends the wait', async () => {
  let message = 'The spreadsheet needs a title.'
  await incoming.g.apply([{
    entity: { eid: request },
    failed: { reason: 'Private intake error' },
  }, {
    entity: { eid: crypto.randomUUID() },
    operator_answer: { request, text: message },
    refusal: { code: 'arguments' },
  }], { trusted: true })
  let page = await reopen()
  let shown = parseHTML(page.html).document
  equal(shown.querySelector('.Transcript_Bubble')?.textContent, wordsOf)
  equal(
    shown.querySelector('.Transcript_Error')?.textContent?.includes(message),
    true,
  )
  equal(shown.querySelector('[data-pending]'), null)
  equal(JSON.stringify([page.lines(), page.html]).includes('Private'), false)
})

let quoted = operatorMemory()
let conversation = crypto.randomUUID()
let requestFor = (app: string, body: string) => {
  let eid = crypto.randomUUID()
  return {
    entity: { eid },
    operator_request: {
      person,
      space,
      session: conversation,
      channel: 'chat',
      app,
    },
    doc: { body },
  }
}
let oldGive = requestFor('give', 'The back-link says Edit your gift.')
let website = requestFor('website', 'Report the event URLs as feedback.')
let input = (request: ReturnType<typeof requestFor>) => ({
  entity: { eid: inputOf(request.entity.eid) },
  entry: { session: conversation },
  intake: { item: request.entity.eid },
  content: request.doc,
})
let work = (comps: object) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session: conversation },
  ...comps,
})
let through = work({
  reasoning: {},
  output: {},
  content: { body: 'The feedback was sent.' },
})
let asks = work({
  ask: { through: through.entity.eid },
  attempt: { state: 'completed' },
})
let response = work({
  output: { source: asks.entity.eid },
  content: { body: 'I sent the clean-URL feedback.' },
})
await quoted.g.apply([
  {
    entity: { eid: conversation },
    session: {},
    operator_session: { person, space },
  },
  oldGive,
  website,
  input(oldGive),
  input(website),
  ...Array.from(
    { length: TAKE },
    () => work({ notice: {}, content: { body: 'Internal step' } }),
  ),
  through,
  asks,
  response,
], { trusted: true })

test('a reply in a sparse app history still quotes its own turn’s message', async () => {
  let { html, lines } = await conversationOf(
    quoted,
    '/operator',
    conversation,
    {
      app: 'give',
      root: conversation,
      threaded: true,
    },
  )
  equal(html.includes('The back-link says Edit your gift.'), true)
  equal(lines()?.lines.find((line) => line.id == response.entity.eid)?.chat, {
    app: 'website',
    quote: website.doc.body,
    to: input(website).entity.eid,
    toSeq: 2,
  })
})

let streaming = operatorMemory()
let speaker = crypto.randomUUID(), fork = crypto.randomUUID()
let record = (session: string, comps: object) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session },
  ...comps,
})
let question = record(speaker, { content: { body: 'Send this as feedback.' } })
let delegation = record(speaker, {
  call: { to: crypto.randomUUID(), args: {} },
})
let delegated = record(speaker, { result: { call: delegation.entity.eid } })
let composing = record(speaker, {
  ask: { through: delegated.entity.eid },
  attempt: { by: speaker },
})
let streamed = record(speaker, {
  stream_item: { index: 0 },
  output: { source: composing.entity.eid },
  content: { body: 'I sent' },
})
await streaming.g.apply([
  {
    entity: { eid: speaker },
    session: {},
    operator_session: { person, space },
  },
  question,
  delegation,
  delegated,
  composing,
  streamed,
  {
    entity: { eid: fork },
    session: {},
    spawned: { parent: speaker, call: delegation.entity.eid },
    operator_machine: { machine: 'Ada’s machine', model: 'Opus' },
  },
  record(fork, { content: { body: 'Build the fundraiser checkout.' } }),
], { trusted: true })
let pictures: StepPicture[][] = []
let remote = paintWith({
  fetch: async (req) => {
    pictures.push(await req.clone().json())
    return operatorRender(req)!
  },
})
let paint: Paint = (path, input) =>
  remote(path, input, () => {
    throw new Error('Builder must not draw the live step')
  })
let liveFrames = operatorFrames(streaming, undefined, undefined, paint)
let listener = talking(liveFrames, person, space, speaker)
await listener.ready()

let latestStep = (task: string) =>
  listener.steps().findLast((s) => s.task == task)
let streamLine = () =>
  (latestStep(speaker)?.lines as Lines | undefined)?.entries
    .find((b) => b.entity.eid == streamed.entity.eid)
let ops = (after: number) =>
  listener.heard.slice(after).flatMap((f) =>
    (f.transient ?? []).map((t) => t.op)
  )

test('a helper update preserves a parent’s live reply, replaced once when its existing row is finalized', async () => {
  let message = 'I sent the feedback.'
  await liveFrames.typing(speaker, 'I sent')
  let before = listener.heard.length
  await liveFrames.tell(fork)
  equal(latestStep(speaker)?.writing, true)
  let sent = pictures.at(-1)!
  equal(sent.map((s) => [s.task, s.helper?.machine?.model]), [
    [speaker, 'Opus'],
    [fork, 'Opus'],
  ])
  for (let step of [latestStep(speaker), latestStep(fork)]) {
    let row = step?.helping as { runs?: string; model?: string }
    equal([row?.runs, row?.model], ['Ada’s machine', 'Opus'])
  }
  equal(ops(before), [])

  await liveFrames.tell(speaker)
  equal(latestStep(speaker)?.writing, true)
  equal(streamLine(), undefined)
  equal(ops(before), [])
  await liveFrames.typing(speaker, ' the feedback')
  equal(ops(before), ['append'])
  let cursor = latestStep(speaker)?.at

  await streaming.g.apply([
    { entity: composing.entity, attempt: { by: null } },
    { entity: streamed.entity, content: { body: message } },
  ], { trusted: true })
  await liveFrames.tell(speaker)
  equal(latestStep(speaker)?.at, cursor)
  equal(latestStep(speaker)?.writing, undefined)
  equal(streamLine()?.content, { body: message })
  equal(ops(before), ['append', 'end'])

  await liveFrames.tell(speaker)
  equal(streamLine(), undefined)
  equal(ops(before), ['append', 'end'])
})

let folding = crypto.randomUUID()
let stepCount = TAKE + 3
let paragraph = (body: string) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session: folding },
  output: {},
  content: { body },
})
let progress = paragraph('I found the calendar.')
let steps = (n: number) =>
  Array.from({ length: n }, () => {
    let eid = crypto.randomUUID()
    return [{
      entity: { eid },
      entry: { session: folding },
      call: { to: call, args: {} },
    }, {
      entity: { eid: crypto.randomUUID() },
      entry: { session: folding },
      result: { call: eid },
    }]
  }).flat()
await store.g.apply([
  {
    entity: { eid: folding },
    session: {},
    operator_session: { space, person },
  },
  paragraph('I’ll check.'),
  ...steps(stepCount),
  progress,
  ...steps(stepCount),
], { trusted: true })

test('history windows do not split tool activity into separate folds', async () => {
  let { html } = await conversationOf(store, '/operator', folding)
  let { document } = parseHTML(html)
  equal(
    document.querySelector('.Transcript_Reply')?.textContent,
    'I found the calendar.',
  )
  equal(
    /, and \d+ more\s*$/.test(
      document.querySelector('.More > summary .Transcript_Done')?.textContent ??
        '',
    ),
    true,
  )
  equal(
    document.querySelectorAll('.Transcript_Live:not(.Transcript_Latest *)')
      .length,
    0,
  )
  let at = Number(
    document.querySelector('[data-from]')?.getAttribute('data-from'),
  )
  let older = await conversationOf(store, '/operator', folding, {
    before: at + 1,
  })
  equal(
    /, and \d+ more\s*$/.test(
      parseHTML(older.html).document.querySelector(
        '.More > summary .Transcript_Done',
      )?.textContent ?? '',
    ),
    true,
  )
})
