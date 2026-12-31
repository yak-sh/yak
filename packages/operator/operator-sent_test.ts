// What the Operator reads before it tells its person anything: their letters
// and texts, and the alerts that left neither.
import type { Bundle } from '@yaks/graph'
import { markOf } from '@yaks/mail/sent'
import { equal, test } from '@yaks/testing'
import { untold } from './operator-sent.ts'
import type { OperatorStore } from './operator-store.ts'
import { operatorMemory } from './testing.ts'

let [matt, percy] = [crypto.randomUUID(), crypto.randomUUID()]
let email = 'matt@x.example', number = '+15745550142'
let dir = {
  known: () => Promise.resolve({ email, name: 'Matt' }),
  texting: () => Promise.resolve({ number }),
} as unknown as Parameters<typeof untold>[1]['dir']
let ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString()
let row = (rest: Record<string, unknown>): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  ...rest,
})
let question = (words: string) =>
  row({
    task: {},
    decision: {
      question: words,
      choices: [{ label: 'Yes', description: 'Do it' }],
    },
    filed: { assignee: matt },
  })
let letters = ['GatherSnap', 'Re: GatherSnap', 'One more thing'].map((
  title,
  i,
) =>
  row({
    doc: { title, body: `letter ${i}` },
    mail: { from: 'shep@x.example', to: email, at: ago(90 - i) },
  })
)

let store: OperatorStore = operatorMemory()
store.sentSources = () =>
  Promise.resolve({
    handles: [matt, email, number],
    sources: [{ read: () => [], messages: () => Promise.resolve(letters) }],
  })
let pushed = row({
  notification: { to: matt },
  doc: { title: 'Pushed', body: 'by browser' },
  delivered: { at: ago(30), channel: 'push' },
})
let texted = row({
  notification: { to: matt },
  doc: { body: 'the alert a text carried' },
  delivered: { at: ago(20), channel: 'text' },
})
await store.g.apply([
  pushed,
  texted,
  row({
    text: { from: '+18555550100', to: number, at: ago(20) },
    delivered: { at: ago(20) },
    doc: {
      body:
        'Tap to approve: https://yaks.app/approve?t=WyIwMGI3Yjc4OS0wNjMx.wIoE25rf963',
    },
  }),
  row({
    text: { from: '+18555550100', to: number, at: ago(20) },
    delivered: { at: ago(20) },
    doc: { body: 'the alert a text carried' },
  }),
  row({
    notification: { to: matt },
    doc: { body: 'texted before texts were kept' },
    delivered: { at: ago(25), channel: 'text' },
  }),
  question('Turn on reminders?'),
  row({
    notification: { to: percy },
    doc: { body: 'for somebody else' },
  }),
], { trusted: true })
let ask = (draft: string, seen?: unknown, privateHistory?: boolean) =>
  untold(store, { dir, person: matt, privateHistory }, seen, draft)

let first = String(await ask('Turn on payments?'))
let mark = markOf(first)
let read = await ask('Turn on payments?', mark)
await store.g.apply([question('Turn on payments?')], { trusted: true })
let next = String(await ask('Turn on guest links?', mark))
let unproven = String(await ask('Hello', undefined, false))

test('a question to someone shows their letters, texts and alerts, each once', () => {
  for (
    let words of [
      'letter 0',
      'letter 1',
      'letter 2',
      'by browser',
      'Tap to approve',
      'Turn on reminders?',
      'the alert a text carried',
      'texted before texts were kept',
    ]
  ) equal(first.split(words).length, 2, words)
  equal(first.includes('for somebody else'), false)
})

test('the history leaves out the token of a link that acts for its holder', () => {
  equal(first.includes('approve?t=[omitted]'), true)
  equal(first.includes('wIoE25rf963'), false)
})

test('a history read is sent past, until another question waits unsent', () => {
  equal(read, undefined)
  equal(next.includes('Turn on payments?'), true)
})

test('a turn that has not proved who asks reads only the space’s own messages', () => {
  equal(unproven.includes('letter 0'), false)
  equal(unproven.includes('by browser'), true)
})
