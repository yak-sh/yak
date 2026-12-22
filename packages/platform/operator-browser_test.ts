// The calls the Operator asks of a browser lent through a chat's socket:
// each goes to its person's newest, an answer settles the call it names, and
// a socket gone or a seat lost fails them.
import { assertEquals, assertRejects } from '@std/assert'
import { clock, test, until } from '@yaks/testing'
import { answer, callOf } from '@yaks/extension/wire'
import { CallError } from '@yaks/tools/errors'
import {
  ARRIVE,
  browsers,
  browserTools,
  CLOSED,
  GONE,
  type Lent,
  NONE,
  WAIT,
} from './operator-browser.ts'

// A socket its host holds: what it was sent, and who lends through it.
let socket = (lends: Lent | null) => ({
  lends,
  sent: [] as string[],
  closed: false,
  send(data: string) {
    this.sent.push(data)
  },
  close() {
    this.closed = true
  },
})
type Held = ReturnType<typeof socket>

let ADA = 'ada'
let lent: Lent = { person: ADA, space: 's' }
let time = clock()
let open: Held[] = []
// Who writes in the space, as the directory has it now.
let seats = new Set<string>([ADA])
let tab = browsers(
  () => open,
  (ws) => ws.lends,
  (held) => Promise.resolve(seats.has(held.person)),
  time,
)

test('a call goes to the person’s newest browser and its answer settles it', async () => {
  let older = socket(lent), newer = socket(lent)
  let theirs = socket({ ...lent, person: 'someone else' })
  let reading = socket(null)
  open.splice(0, open.length, older, theirs, newer, reading)
  let asked = tab.ask(ADA, 'browser_text', {})
  await until(() => newer.sent.length > 0)
  let sent = callOf(newer.sent[0])!
  assertEquals([older.sent, sent.tool], [[], 'browser_text'])
  // Another person's browser can't answer it, and a socket that lends
  // nothing hears no answer at all.
  assertEquals(tab.heard(theirs, answer({ id: sent.id })), true)
  assertEquals(tab.heard(reading, answer({ id: sent.id })), false)
  tab.heard(newer, answer({ id: sent.id, text: 'Hello' }))
  assertEquals(await asked, { id: sent.id, text: 'Hello' })
})

test('a screen call stays with the sending page even when the person opens another', async () => {
  let screen = { id: crypto.randomUUID(), summary: 'Watching' }
  let page = socket({ ...lent, screen: screen.id })
  let next = socket({ ...lent, screen: crypto.randomUUID() })
  let other = socket({ ...lent, screen: screen.id, person: 'someone else' })
  open.splice(0, open.length, page, next, other)
  let tools = browserTools(ADA, tab, (a) => Promise.resolve(a.text!), {
    channel: 'chat',
    person: ADA,
    context: { screen },
  })
  let read = tools.find((t) => t.name == 'screen_read')!
  let asked = read.run({ ref: 'watching' })
  await until(() => page.sent.length > 0)
  let call = callOf(page.sent[0])!
  assertEquals(call.args, { ref: 'watching' })
  tab.heard(next, answer({ id: call.id, text: 'another page' }))
  tab.heard(page, answer({ id: call.id, text: 'a watch' }))
  assertEquals(await asked, 'a watch')
  open.shift()
  // Once the page has gone, a whole read answers with the outline it sent.
  let outline = read.run({})
  await time.advance(ARRIVE)
  assertEquals(
    await outline,
    `${CLOSED} Its outline when the message was sent: ${screen.summary}`,
  )
  await assertRejects(() => tab.ask(ADA, 'browser_text', {}), CallError)
  assertEquals([next.sent, other.sent], [[], []])
})

test('no browser is a refusal, and a browser that never answers an error', async () => {
  open.splice(0, open.length, socket(null))
  let none = await assertRejects(() => tab.ask(ADA, 'browser_text', {}))
  assertEquals([none instanceof CallError, (none as Error).message], [
    true,
    NONE,
  ])
  open.push(socket(lent))
  let quiet = tab.ask(ADA, 'browser_page', {})
  await time.advance(WAIT)
  let late = await assertRejects(() => quiet)
  assertEquals(late instanceof CallError, false)
})

test('a socket gone fails the calls asked of it', async () => {
  let ws = socket(lent)
  open.splice(0, open.length, ws)
  let shot = tab.ask(ADA, 'browser_screenshot', {})
  await until(() => ws.sent.length > 0)
  tab.gone(ws)
  let gone = await assertRejects(() => shot)
  assertEquals([gone instanceof CallError, (gone as Error).message], [
    true,
    GONE,
  ])
})

test('a browser whose person no longer writes in the space answers nothing more, and closes', async () => {
  let ws = socket(lent)
  open.splice(0, open.length, ws)
  let shot = tab.ask(ADA, 'browser_screenshot', {})
  await until(() => ws.sent.length > 0)
  let { id } = callOf(ws.sent[0])!
  seats.delete(ADA)
  try {
    tab.heard(ws, answer({ id, text: 'Hello' }))
    let gone = await assertRejects(() => shot)
    let none = await assertRejects(() => tab.ask(ADA, 'browser_text', {}))
    assertEquals(
      [(gone as Error).message, (none as Error).message, ws.sent.length],
      [GONE, NONE, 1],
    )
    assertEquals(ws.closed, true)
  } finally {
    seats.add(ADA)
  }
})

test('a screen call waits for its page to say it lends the screen', async () => {
  let screen = crypto.randomUUID()
  let page = socket(null)
  open.splice(0, open.length, page)
  let asked = tab.ask(ADA, 'screen_read', {}, screen)
  // The page's socket says what it lends just after the turn began.
  page.lends = { ...lent, screen }
  tab.lent(page)
  await until(() => page.sent.length > 0)
  let { id } = callOf(page.sent[0])!
  tab.heard(page, answer({ id, text: 'the chat' }))
  assertEquals((await asked).text, 'the chat')
  // A page that never says so is a refusal once ARRIVE has passed.
  let late = tab.ask(ADA, 'screen_read', {}, crypto.randomUUID())
  await time.advance(ARRIVE)
  let refused = await assertRejects(() => late)
  assertEquals(refused instanceof CallError, true)
})

test('a screen whose page lent it and closed is refused at once', async () => {
  let screen = crypto.randomUUID()
  let page = socket({ ...lent, screen })
  open.splice(0, open.length, page)
  open.shift()
  tab.gone(page)
  let refused = await assertRejects(() =>
    tab.ask(ADA, 'screen_read', {}, screen)
  )
  assertEquals((refused as Error).message, CLOSED)
})

test('reading a page that has gone answers with the outline its turn sent', async () => {
  let screen = { id: crypto.randomUUID(), summary: 'Taxes: 2026 levy table' }
  let page = socket({ ...lent, screen: screen.id })
  open.splice(0, open.length, page)
  open.shift()
  tab.gone(page)
  let tools = browserTools(ADA, tab, (a) => Promise.resolve(a.text!), {
    channel: 'chat',
    person: ADA,
    context: { screen },
  })
  let read = tools.find((t) => t.name == 'screen_read')!
  assertEquals(
    await read.run({}),
    `${CLOSED} Its outline when the message was sent: ${screen.summary}`,
  )
  // One part, or a picture, can't come from the outline.
  await assertRejects(async () => await read.run({ ref: 'levy' }), CallError)
  let shot = tools.find((t) => t.name == 'screen_screenshot')!
  await assertRejects(async () => await shot.run({}), CallError)
})
