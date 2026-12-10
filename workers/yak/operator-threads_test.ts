import { test } from '@yaks/testing'
import { act } from '@yaks/react/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { parseHTML } from 'linkedom'
import { operatorMemory, sentRows, talking } from './operator-testing.ts'
import {
  conversationOf,
  operatorFrames,
  operatorRequest,
} from './operator-host.ts'
import type { Operator } from './operator.ts'
import type { Lines, OpenedFold } from '@yaks/platform/operator-draw'
import { mountTalk } from '@yaks/platform/operator-conversation-browser'
import { operatorVocab } from './operator-store.ts'
import { pageDocs } from './operator-words.ts'

let store = operatorMemory()
let [
  space,
  person,
  other,
  root,
  chat,
  privateRoot,
  privateChat,
  notice,
  foreign,
  input,
  reply,
  second,
  secondNotice,
  secondReply,
] = Array.from({ length: 14 }, () => crypto.randomUUID())
let entry = (session: string, eid: string, comps: object): Bundle => ({
  entity: { eid },
  entry: { session },
  ...comps,
})
await store.g.apply([
  { entity: { eid: space } },
  ...[person, other].map((eid) => ({ entity: { eid }, person: {} })),
  ...[[root, person], [privateRoot, other]].map(([eid, owner]) => ({
    entity: { eid },
    session: {},
    operator_session: { person: owner, space },
  })),
  ...[[chat, root], [second, root], [privateChat, privateRoot]].map((
    [eid, parent],
  ) => ({
    entity: { eid },
    session: {},
    spawned: { parent, notice: true, quiet: 300000 },
    operator_session: { person: parent == root ? person : other, space },
  })),
  entry(root, crypto.randomUUID(), {
    content: { body: 'Main conversation stays here.' },
  }),
  entry(chat, input, {
    content: { body: 'Check the calendar.' },
    entry: { session: chat, from: 'an outside agent' },
  }),
  // What the chat's model was told: the Operator's own context.
  entry(chat, crypto.randomUUID(), {
    ask: {},
    sending: { instructions: 'Answer calendar questions briefly.' },
  }),
  entry(chat, reply, { output: {}, content: { body: 'Tuesday is free.' } }),
  entry(second, crypto.randomUUID(), {
    content: { body: 'Book the room.' },
    entry: { session: second, from: 'an outside agent' },
  }),
  entry(second, secondReply, {
    output: {},
    content: { body: 'Room 4 is booked.' },
  }),
  entry(privateChat, crypto.randomUUID(), {
    content: { body: 'Another person’s private words.' },
  }),
], { trusted: true })
let named = (id: string) => Promise.resolve(id == person ? 'Ada' : 'Bea')
let read = () => conversationOf(store, '/operator', root, { named })
let before = await read()
let frames = operatorFrames(
  store,
  named,
  () => Promise.resolve({ called: 'Pip', opens: '/operator' }),
)
let watched = talking(frames, person, space)
await watched.ready()
// The steps the page heard since it last looked, each as its socket sent it.
let taken = 0
let take = () => {
  let steps = watched.steps() as {
    task: string
    refresh?: boolean
    lines?: Lines
  }[]
  let fresh = steps.slice(taken).map((operator) => ({ operator }))
  taken = steps.length
  return fresh
}
await frames.tell(chat)
let privateFrames = take()
let closed =
  'Asked: Check the calendar. Done: Tuesday is free. Open: choose a time.'
await store.g.apply([
  entry(root, notice, {
    notice: { child: chat },
    delivery: { child: chat, outcome: 'settled', through: reply },
    content: { body: closed },
  }),
  // A second chat closed beside it, in the same run of steps.
  entry(root, secondNotice, {
    notice: { child: second },
    delivery: { child: second, outcome: 'settled', through: secondReply },
    content: { body: 'Asked: Book the room. Done: Room 4.' },
  }),
  // A notice pointing outside this parent must never expand another person’s entries.
  entry(root, foreign, {
    notice: {},
    delivery: { child: privateChat, outcome: 'settled' },
    content: { body: 'An unrelated report.' },
  }),
], { trusted: true })
let first = await read()
// The page opening a sub-thread's fold asks for its line, with that chat
// whole.
let opening = (fold: OpenedFold) =>
  conversationOf(store, '/operator', root, { named, wanted: fold }).then((c) =>
    c.lines(fold.line)
  )
// The notice's line: the run of steps it is drawn in.
let line = first.lines()!.lines.find((l) => l.of?.includes(notice))!.id
let unfolded = await opening({ line, chat })
await frames.tell(root)
let delivered = take()
let latest =
  'Asked: Check the calendar. Done: chose Tuesday at noon. Open: nothing.'
await store.g.apply([{
  entity: { eid: notice },
  content: { body: latest },
  delivery: { through: input },
}], { trusted: true })
let refresh = take()
let updated = await read()
let denied = await operatorRequest(
  { store, named } as unknown as Operator,
  { person: other, space, role: 'owner' },
  '/operator/conversation',
  { open: root },
  () => undefined,
)

let deniedBody = JSON.stringify(await denied!.json())
let documentOf = (html: string) => parseHTML(html).document
let foldOf = (html: string) =>
  documentOf(html).querySelector(`#row-${notice} details`)!

test('a sub-thread appears once at its closing notice, a step named for whom it was with, drawn as it opens', () => {
  assertEquals(before.html.includes('Check the calendar'), false)
  assertEquals(privateFrames.some((f) => f.operator.task == root), false)
  let document = documentOf(first.html)
  assertEquals(document.querySelectorAll(`#row-${notice}`).length, 1)
  let fold = foldOf(first.html)
  assertEquals(fold.hasAttribute('open'), false)
  assertEquals(
    fold.querySelector(':scope > summary')!.textContent,
    'Chatted with an outside agent for Ada',
  )
  assertEquals(fold.textContent!.includes(closed), false)
  assertEquals(
    !!document.querySelector(`#row-${notice}[data-line-at] [data-entry-link]`),
    true,
  )
  assertEquals(fold.hasAttribute('data-lazy'), true)
  assertEquals(fold.textContent!.includes('Tuesday is free.'), false)
  let said = JSON.stringify(unfolded?.threads?.[notice]?.lines)
  assertStringIncludes(said, 'Check the calendar.')
  assertStringIncludes(said, 'Tuesday is free.')
  assertEquals(said.includes('Main conversation stays here'), false)
  assertEquals(said.includes('calendar questions briefly'), false)
  assertEquals(first.lines(line)?.threads?.[notice]?.lines, undefined)
  assertEquals(first.html.includes('Another person’s private words'), false)
})

test('a fold of a line a run of steps took in since the page drew it opens on the run', async () => {
  // The page drew the notice as its own line; it is in a run now.
  let alone = await opening({ line: notice, chat })
  assertEquals(alone?.lines.map((l) => l.id), [line])
  assertStringIncludes(
    JSON.stringify(alone?.threads?.[notice]?.lines),
    'Tuesday is free.',
  )
})

let socket = delivered.find((f) => f.operator.task == root && f.operator.lines)!
let row = sentRows(JSON.parse(JSON.stringify(socket.operator.lines))).find((
  r,
) => r.html.includes(`row-${notice}`))!
let socketFold = foldOf(row.html).outerHTML
let pageFold = foldOf(first.html).outerHTML
// The page as it was drawn, the sub-thread opened, then read again whole.
let page = parseHTML(
  `<html><body><div data-conversation>${first.html}</div></body></html>`,
)
let document = page.document
let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
Object.defineProperty(globalThis, 'document', {
  value: document,
  configurable: true,
})
// The sub-thread's fold once it shows the chat, its line fetched.
let foldText = (at = notice) =>
  document.querySelector(`#row-${at} details`)!.textContent!
let calls: OpenedFold[] = []
let pending: ReturnType<typeof opening> | undefined
let failing = false
let talk = mountTalk({
  box: document.querySelector('[data-conversation]') as HTMLElement,
  words: pageDocs(operatorVocab.docs),
  person: 'ada',
  unfold: (f: OpenedFold) => {
    calls.push(f)
    pending = failing ? Promise.reject(new Error('refused')) : opening(f)
    return pending
  },
  onError: () => {},
})
await act(async () => {})
let press = (at: string, what = 'summary') =>
  act(async () => {
    document.querySelector(`#row-${at} details`)!.querySelector(what)!
      .dispatchEvent(
        new page.Event('click', { bubbles: true, cancelable: true }),
      )
    await pending?.catch(() => {})
  })
await press(notice)
let drawnOpen = foldText()
// The other chat in its run, opened once its line is drawn from what the
// page holds: first refused, then tried again.
failing = true
await press(secondNotice)
let refused = foldText(secondNotice)
failing = false
await press(secondNotice, `[data-fold-retry]`)
let secondOpen = foldText(secondNotice)
let firstKept = foldText()
await act(async () => {
  talk.read(updated.html)
  await pending
})
talk.close()
if (prior) Object.defineProperty(globalThis, 'document', prior)
else Reflect.deleteProperty(globalThis, 'document')

test('page and socket render the same sub-thread entries and preserve its open state on refresh', () => {
  assertEquals(socketFold, pageFold)
  assertStringIncludes(drawnOpen, 'Tuesday is free.')
  assertEquals(calls, [
    { line, chat },
    { line, chat: second },
    { line, chat: second },
    { line, chat },
    { line, chat: second },
  ], 'each chat opened alone, the second tried again, then both read again')
  let fold = document.querySelector(`#row-${notice} details`)!
  assertEquals(fold.hasAttribute('open'), true)
  assertStringIncludes(fold.textContent!, 'Tuesday is free.')
  assertEquals(
    refresh.some((f) => f.operator.task == root && f.operator.refresh),
    true,
  )
})

test('opening a chat reads it alone whole, and another in its run is fetched as it opens', () => {
  assertEquals(unfolded?.threads?.[secondNotice]?.lines, undefined)
  assertStringIncludes(refused, 'This could not be opened.')
  assertStringIncludes(secondOpen, 'Room 4 is booked.')
  assertStringIncludes(firstKept, 'Tuesday is free.')
})

test('another space member cannot read the conversation holding the sub-thread', () => {
  assertEquals(denied?.status, 404)
  assertEquals(deniedBody.includes('Tuesday'), false)
})
