import { PLATFORMS } from './chat.ts'
import { test } from '@yaks/testing'
import { act } from '@yaks/react/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { parseHTML } from 'linkedom'
import { talking, wakeCall } from '@yaks/operator/testing-conversations'
import { sentRows } from '@yaks/operator/operator-view'
import { hostedOperatorMemory } from './testing.ts'
import {
  conversationOf,
  conversationRead,
  operatorFrames,
} from '@yaks/operator/operator-host'
import type { Operator } from './operator-lent.ts'
import type { Lines, OpenedFold } from '@yaks/operator/operator-draw'
import { mountTalk } from '@yaks/operator/operator-conversation-browser'
import type { Paint } from '@yaks/operator/operator-picture'
import { operatorRender, paintWith } from '@yaks/operator/operator-render'
import { operatorVocab } from './operator-store.ts'
import { pageDocs } from '@yaks/operator/page-words'
import { threadsItem } from '@yaks/operator/operator-threads'
import { keptAs } from '@yaks/operator/operator-room-reads'
import { kept, messageEid, roomEid, type Said } from '@yaks/chat'
import { intake } from '@yaks/session/intake'

let operatorMemory = await hostedOperatorMemory()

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
let denied = await conversationRead(
  { store, named } as unknown as Operator,
  { person: other, space, role: 'owner' },
  { open: root },
)

let deniedBody = JSON.stringify(await denied.json())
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

let renderPaths: string[] = []
let privatePaint = paintWith({
  fetch: (req) => {
    renderPaths.push(new URL(req.url).pathname.split('/').at(-1)!)
    return operatorRender(req)!
  },
})
let remote: Paint = (path, input) =>
  privatePaint(path, input, () => {
    throw new Error('Builder must not draw the conversation')
  })
let readThroughRenderer = async (args: Record<string, unknown>) => {
  let answer = await conversationRead(
    { store, named } as unknown as Operator,
    { person, space, role: 'owner' },
    { open: root, at: '/operator', ...args },
    false,
    remote,
  )
  return await answer.json()
}

test('a current renderer serves the page, one opened transcript, and native Lines', async () => {
  let page = await readThroughRenderer({})
  assertEquals(renderPaths.splice(0), ['conversation'])
  assertStringIncludes(page.html, 'Chatted with an outside agent for Ada')
  assertEquals(page.html.includes('Tuesday is free.'), false)
  assertEquals(page.lines, undefined)

  let { lines } = await readThroughRenderer({ line: notice, chat })
  assertEquals(renderPaths.splice(0), ['fold-sources', 'conversation'])
  assertEquals(lines.lines.map((row: { id: string }) => row.id), [line])
  assertStringIncludes(
    JSON.stringify(lines.threads[notice].lines),
    'Tuesday is free.',
  )
  assertEquals(lines.threads[secondNotice].lines, undefined)
  assertEquals(lines.threads[foreign], undefined)

  let native = await readThroughRenderer({ lines: true })
  assertEquals(renderPaths.splice(0), ['conversation'])
  assertStringIncludes(
    JSON.stringify(native.lines.threads[secondNotice].lines),
    'Room 4 is booked.',
  )
  assertEquals(native.lines.threads[foreign], undefined)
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

// Other people's threads in a room (operator-threads.ts `threadsItem`), on a
// store as the room's words and answers leave it: Theo asked in the barn and
// was answered twice, and his thread set a private wake-up while answering him; Ada
// asked there after him, Bo talking between them to nobody; Cy asked two
// days ago and holds nothing open; and Kit asked alone in the loft.
let rooms = operatorMemory()
let NOW = Date.parse('2026-11-21T18:30:00Z')
let [matts, adas, cys, kits] = Array.from(
  { length: 4 },
  () => crypto.randomUUID(),
)
let heardIn = async (
  session: string,
  room: string,
  id: string,
  name: string,
  text: string,
  at: string,
) => {
  let said: Said = {
    id,
    room,
    server: 's1',
    author: { id: name, name },
    text,
    at,
  }
  await rooms.g.apply([
    ...kept('discord', said, 'c1'),
    ...intake({
      session,
      body: text,
      by: session,
      item: messageEid('discord', id),
      channel: { name: 'discord' },
    }),
  ], { trusted: true })
}
let answered = (
  id: string,
  reply_to: string,
  body: string,
  at: string,
  to?: string,
) =>
  rooms.g.apply([{
    entity: { eid: crypto.randomUUID() },
    chat_message: {
      via: 'discord',
      connection: 'c1',
      message_id: id,
      reply_to,
    },
    doc: { body },
    ...to ? { chat_private: { to } } : {},
    deliver: { to: roomEid('discord', 'barn'), tried: at },
    delivered: { at },
  }], { trusted: true })
await rooms.g.apply(
  [matts, adas, cys, kits].flatMap((eid) => {
    let person = crypto.randomUUID()
    return [{ entity: { eid: person }, person: {} }, {
      entity: { eid },
      session: {},
      operator_session: { space, person, conversation: true },
    }]
  }),
  { trusted: true },
)
await heardIn(cys, 'barn', '0', 'Cy', 'anyone here?', '2026-11-19T18:00:00Z')
await heardIn(
  matts,
  'barn',
  '1',
  'Theo',
  "tell me when the explainer's owner changes",
  '2026-11-21T18:03:00Z',
)
let [mattsRow] = await rooms.g.get([matts], ['operator_session'])
await wakeCall(
  rooms,
  (mattsRow.operator_session as { person: string }).person,
  matts,
  'wake_new',
  { note: 'Theo’s private reminder: Copper Heron', at: '1h' },
)
await answered(
  'r1',
  '1',
  "I'll tell you when its owner changes.",
  '2026-11-21T18:04:00Z',
)
await answered(
  'r2',
  '1',
  "<@Theo>, the explainer's owner is now Bo.",
  '2026-11-21T18:20:00Z',
)
await answered(
  'r3',
  '1',
  'Private room reply: Silver Heron.',
  '2026-11-21T18:21:00Z',
  'Theo',
)
await rooms.g.apply(
  intake({
    session: matts,
    body: 'My private web phrase is Golden Heron.',
    by: String((mattsRow.operator_session as { person: string }).person),
    channel: { name: 'chat' },
  }),
  { trusted: true },
)
await rooms.g.apply(
  kept('discord', {
    id: '1a',
    room: 'barn',
    server: 's1',
    author: { id: 'Bo', name: 'Bo' },
    text: 'pie, anyone?',
    at: '2026-11-21T18:05:00Z',
  }, 'c1'),
  { trusted: true },
)
await heardIn(
  adas,
  'barn',
  '2',
  'Ada',
  'make Bo the owner',
  '2026-11-21T18:10:00Z',
)
await heardIn(kits, 'loft', '3', 'Kit', 'hello?', '2026-11-21T18:12:00Z')
let roomInput = (session: string, message: string) =>
  intake({
    session,
    item: messageEid('discord', message),
    by: session,
    body: 'What did Theo say privately?',
    channel: { name: 'discord' },
  })
let told = (session: string, entries: Bundle[], member: boolean) =>
  threadsItem(rooms, PLATFORMS, session, entries, member, NOW)

test('another room speaker gets public room words, not the private chat, wake, or reply', async () => {
  let input = roomInput(adas, '2')
  let member = await told(adas, input, true)
  let guest = await told(adas, input, false)
  assertStringIncludes(
    member!,
    `- Theo's thread (session ${matts}): last said 2026-11-21 18:03 “tell me when the explainer's owner changes”; you answered “<@Theo>, the explainer's owner is now Bo.”`,
  )
  assertEquals(guest, member)
  assertEquals(/Heron|(?:Cy|Ada)'s thread/.test(member!), false)
})

test('reading a private room post back returns its public placeholder', async () => {
  let found = await keptAs(rooms, 'discord', 'barn', 'r3')
  assertEquals(found?.said.text, 'This one is for you alone.')
})

test('a private turn is not told about other people from any earlier room', async () => {
  let privateInput = intake({
    session: adas,
    body: 'Back on my phone now.',
    by: adas,
    channel: { name: 'text' },
  })
  let earlier = roomInput(adas, '2')
  assertEquals(await told(adas, [...earlier, ...privateInput], true), undefined)
})

test('a thread alone in its room is told of no other', async () => {
  assertEquals(await told(kits, roomInput(kits, '3'), true), undefined)
})
