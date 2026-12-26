// What an Operator makes off the chat is a doc of its own
// (@yaks/operator/operator-docs): a phone call's notes are the caller's, found
// by their search, and their Update points to them; notes kept before only
// in an Update are moved into a doc once.
import { channels } from './operator-host.ts'
import { equal, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { textSearch } from '@yaks/graph/tools'
import {
  MADE_DOCS,
  madeBackfill,
  madeOf,
  POINTED,
  toldOf,
} from '@yaks/operator/operator-docs'
import { platform } from './directory-rows-probe.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory, operatorModel } from './operator-testing.ts'
import { drain } from '@yaks/operator/operator-drain'
import { operating } from './operator-lent.ts'
import { handleChannels } from './channels-host.ts'
import { notesOf } from '@yaks/operator/operator-calls'
import { notification } from '@yaks/operator/operator-updates'
import { seenBy } from '@yaks/operator/operator-access'
import { rootOf } from '@yaks/operator/operator-root'
import { conversationOf } from '@yaks/operator/operator-host'
import { parseHTML } from 'linkedom'
import { line } from '@yaks/query'

let NOTES = '- The barn opens Friday.'

let fixture = async () => {
  let { env } = platform('operator-docs')
  let person = crypto.randomUUID()
  let dir = directoryOf(env.STORE)
  let space = (await dir.at(
    await dir.mint(person, 'home', 'Home', {
      'x-yak-person': person,
      'x-yak-role': 'owner',
    }),
  ))!
  let store = operatorMemory()
  let operator = operating(
    store,
    env,
    operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: NOTES }],
        cost: 0,
      })
    ),
  )
  handleChannels(operator, env)
  return { store, operator, space, person }
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

test("a phone call's notes are a doc of the caller's, found by their search, which a line in their conversation names, with no Update", async () => {
  let { store, operator, space, person } = await fixture()
  let ticket = { person, via: 'telnyx', to: '+15550100' }
  let note = (
    text: string,
    o: { began?: boolean; said?: boolean; via?: string },
  ) => operator.note({ person }, space, text, { call: 'c1', ...o })
  await note('', { began: true, via: 'telnyx' })
  await note('The barn opens Friday.', {})
  equal(await notesOf(store, space, ticket, 'c1', true), true)
  await drain(store)
  let [doc] = await store.g.read('.doc&.output&*')
  equal([comp(doc, 'doc'), comp(doc, 'owner')], [
    { title: 'Notes of your call', body: NOTES },
    { person },
  ])
  let [asked] = await store.g.get([String(comp(doc, 'output')?.source)])
  let [began] = await store.g.get([
    String(comp(asked, 'operator_arrival')?.about),
  ])
  equal(comp(began, 'operator_call'), {
    call: 'c1',
    began: true,
    via: 'telnyx',
  })
  let find = async (who: string) =>
    (await textSearch(seenBy(store, { person: who, member: true }))(
      'barn Friday',
    )).some((b) => b.entity.eid == doc.entity.eid)
  equal([await find(person), await find(crypto.randomUUID())], [true, false])
  equal(await store.g.read('.notification'), [])
  let named = await store.g.read(
    line`.entry.session=${rootOf(space.eid, person)}&.channel.name=event&*`,
  )
  equal(
    named.map((b) => [
      comp(b, 'content')?.body,
      !!b.notice,
      String(comp(b, 'channel')?.framing).includes(doc.entity.eid),
    ]),
    [['“Notes of your call” is kept as a doc in the space.', true, true]],
  )
  // Their conversation shows the call where it began, opening its notes.
  let { html } = await conversationOf(store, '/at', rootOf(space.eid, person))
  let { document } = parseHTML(`<div>${html}</div>`)
  let shown = [...document.querySelectorAll('details')].find((d) =>
    d.querySelector('summary')?.textContent?.includes('call')
  )
  equal(
    [
      shown?.querySelector('summary')?.textContent?.trim(),
      shown?.textContent?.includes('The barn opens Friday.'),
    ],
    ['Phone call, under a minute · Notes', true],
  )
})

test('notes kept only as an Update are moved into a doc it points to, once', async () => {
  let { store, space, person } = await fixture()
  let held = new Map<string, string>()
  let marks = {
    get: (k: string) => held.get(k),
    set: (k: string, v: string) => void held.set(k, v),
  }
  let root = rootOf(space.eid, person)
  await store.g.apply([{
    entity: { eid: root },
    session: {},
    operator_session: { space: space.eid, person, conversation: true },
  }], { trusted: true })
  // As they were written before: the request, its answer, and the notice
  // holding the notes, a phone call's to the caller and a room's to all.
  let kept = async (to: string, title: string) => {
    let request = crypto.randomUUID()
    let answer = crypto.randomUUID()
    await store.g.apply([
      {
        entity: { eid: request },
        operator_request: { space: space.eid, person, channel: 'notes' },
        doc: { body: 'Ann: The barn opens Friday.' },
      },
      {
        entity: { eid: answer },
        operator_answer: { request, text: NOTES },
        delivered: { at: new Date().toISOString() },
      },
      notification({ to, subject: title, words: NOTES, id: answer }),
    ], { trusted: true })
    return answer
  }
  let phone = await kept(person, 'Notes of your call')
  let room = await kept(space.eid, 'Notes of the Discord call')
  let pass = () =>
    madeBackfill({ g: store.g, marks }, () => Promise.resolve(root))
  equal(await pass(), false)
  equal(held.get(MADE_DOCS), 'done')
  let docs = await store.g.get([madeOf(phone), madeOf(room)])
  equal(docs.map((b) => [comp(b, 'doc'), comp(b, 'owner')]), [
    [{ title: 'Notes of your call', body: NOTES }, { person }],
    [{ title: 'Notes of the Discord call', body: NOTES }, undefined],
  ])
  let told = await store.g.get([toldOf(phone), toldOf(room)])
  equal(
    told.map((b) => [comp(b, 'notification')?.about, comp(b, 'doc')?.body]),
    [[madeOf(phone), POINTED], [madeOf(room), POINTED]],
  )
  held.delete(MADE_DOCS)
  let before = await store.g.read('.doc&.output&*')
  equal(await pass(), false)
  equal(await store.g.read('.doc&.output&*'), before)
})

test('recovered notes sourced from a call line open at that call', async () => {
  let { store, operator, space, person } = await fixture()
  await operator.note({ person }, space, '', {
    call: 'earlier',
    began: true,
  })
  await operator.note({ person }, space, '', {
    call: 'c1',
    began: true,
    via: 'discord',
  })
  let [began] = await store.g.read(
    '.operator_call.call=c1&.operator_call.began=true',
  )
  await store.g.apply([{
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'Notes of the Discord call', body: NOTES },
    output: { source: began.entity.eid },
  }], { trusted: true })
  let { html } = await conversationOf(store, '/at', rootOf(space.eid, person), {
    channels,
  })
  let { document } = parseHTML(`<div>${html}</div>`)
  let summaries = [...document.querySelectorAll('details')].filter((d) =>
    d.querySelector('summary')?.textContent?.includes(' · Notes')
  )
  equal(
    summaries.map((d) => [
      d.querySelector('summary')?.textContent?.trim(),
      d.textContent?.includes('The barn opens Friday.'),
    ]),
    [['Discord call, under a minute · Notes', true]],
  )
})

test("a call from the browser's voice mode is drawn as a Voice call", async () => {
  let { store, operator, space, person } = await fixture()
  let note = (text: string, o: { began?: boolean; via?: string }) =>
    operator.note({ person }, space, text, { call: 'b1', ...o })
  await note('', { began: true, via: 'browser' })
  await note('The barn opens Friday.', {})
  let { html } = await conversationOf(store, '/at', rootOf(space.eid, person))
  let { document } = parseHTML(`<div>${html}</div>`)
  let lines = [...document.querySelectorAll('.Notice, summary')]
    .map((l) => l.textContent?.trim())
  equal(lines, ['Voice call, under a minute'])
})
