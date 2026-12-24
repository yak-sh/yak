// What a person typed in the Operator's chat app is kept when the page is left
// with its save cut off, a draft for each conversation.

import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { operatorPages } from './operator-draft-probe.ts'

let { base, storage, load, net, stored, apps, begun } = await operatorPages(
  'operator-draft',
)

// Before the person has written, the space's address is a new chat, with ways
// to start.
let starting = await load(storage(), false, 'new', apps)

let stash = storage()
let first = await load(stash, true)
await first.heard()
first.type('Post the road millage notice')
let unsaved = await stored()
first.leave()

let second = await load(stash)
await second.heard()
let shown = second.say.value
let saved = await until(async () => await stored() || undefined)
second.type('Post the road millage notice by Friday')
await until(async () =>
  await stored() == 'Post the road millage notice by Friday'
)
second.leave()

let third = await load(stash, true)
await third.heard()
third.type('Post the road millage notice by Friday, with the agenda')
third.send()
await until(() => third.say.value == '')
let sending = third.say.value
third.leave()

let fourth = await load(stash)
await fourth.heard()
let resent = fourth.say.value
let afterSend = await until(async () => {
  let text = await stored()
  return text == resent && text
})
fourth.leave()

test("words typed in the Operator's chat app are kept when it is left mid save", () => {
  assertEquals(unsaved, '', 'the save never landed')
  assertEquals(shown, 'Post the road millage notice')
  assertEquals(saved, 'Post the road millage notice')
})

test("a message sent as the Operator's chat app is left comes back as its draft", () => {
  assertEquals(sending, '')
  assertEquals(
    resent,
    'Post the road millage notice by Friday, with the agenda',
  )
  assertEquals(
    afterSend,
    'Post the road millage notice by Friday, with the agenda',
  )
})

// A store's socket and an Operator's socket the network never answers are
// given up and opened again, so the draft still arrives and the Operator's
// socket opens anew.
let hold = storage()
let typed = await load(hold)
await typed.heard()
typed.type('Order salt for the township garage')
await until(async () => await stored() == 'Order salt for the township garage')
typed.leave()
let waited = await load(storage(), false, 'new', {}, undefined, 'held')
await waited.pass(60_000, () => waited.read() && waited.stores.length > 1)
waited.leave()

test("the Operator's chat app reads its draft again when its page graph's socket is never answered", () => {
  assertEquals(waited.say.value, 'Order salt for the township garage')
})

let road = await begun('Post the road millage notice')
let park = await begun('Book the park pavilion for June')

let onRoad = await load(stash, false, road)
await onRoad.heard()
let roadFocused = onRoad.focused
onRoad.type('Add the hearing date')
await until(async () =>
  await stored('operator:' + road) == 'Add the hearing date'
)
onRoad.leave()

let onPark = await load(stash, false, park)
await onPark.heard()
let parkShown = onPark.say.value
onPark.type('Ask for the north shelter')
await until(async () =>
  await stored('operator:' + park) == 'Ask for the north shelter'
)
onPark.leave()

let backOnRoad = await load(stash, false, road)
await backOnRoad.heard()
let roadShown = backOnRoad.say.value
// Stop pressed in its box, and where the page posted.
net.posted.length = 0
backOnRoad.press(backOnRoad.document.querySelector('#ask .Composer_Stop')!)
await until(() => net.posted.length)
let stopped = [...net.posted]
backOnRoad.leave()

let fresh = await load(stash)
await fresh.heard()
let freshFocused = fresh.focused
// A browser with no microphone audio API, as linkedom is.
let voiceHidden = fresh.document.querySelector('[data-voice]')!
  .hasAttribute('hidden')
fresh.leave()

test('each Operator conversation keeps its own draft', async () => {
  assertEquals(parkShown, '')
  assertEquals(roadShown, 'Add the hearing date')
  assertEquals(await stored('operator:' + road), 'Add the hearing date')
  assertEquals(await stored('operator:' + park), 'Ask for the north shelter')
})

test('opening or starting a conversation puts the cursor in the message box', () => {
  assertEquals(roadFocused, true)
  assertEquals(freshFocused, true)
})

test('a way to start fills the box with its words, for the person to finish', () => {
  let page = starting
  page.press(page.document.querySelector('[data-say]')!)
  assertEquals(page.say.value, 'Make me an app for ')
  assertEquals(page.focused, true)
  page.leave()
})

test('Stop in the box stops the conversation it shows', () => {
  assertEquals(stopped, [base + '/apply'])
})

test('the voice control stays hidden when the browser has no microphone audio API', () => {
  assertEquals(voiceHidden, true)
})
