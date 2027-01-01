import { type Bundle, type Comp, graph } from '@yaks/graph'
import { formsDoc } from '@yaks/forms/vocab'
import { eventsDoc } from '@yaks/events/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { docDoc } from '@yaks/doc'
import { consentEid, phoneDoc } from '@yaks/phone'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { memberKeywords, personal } from '@yaks/member'
import { equal, ok, test } from '@yaks/testing'
import { signupIn } from '@yaks/forms/signup'
import { signupHost } from './forms-host.ts'
import { formRules } from '@yaks/forms/graph'
import { plugins as people } from '@yaks/people/graph'
import type { Stored } from './facets/store.ts'
import { preparedPlatform as platform } from './testing.ts'

let { env, dir } = platform('form-signup')
await dir.apply({
  entities: [{
    entity: { eid: 'sender' },
    person: {},
    phone: { number: '+12695550142' },
  }],
}, { 'x-yak-person': 'sender', 'x-yak-role': 'owner' })

let vocab = loadVocab([kernelDoc, formsDoc, eventsDoc, docDoc, phoneDoc, {
  $defs: {
    individual: {
      component: true,
      properties: Object.fromEntries(
        ['first', 'phone', 'email', 'status'].map((
          key,
        ) => [key, { type: 'string' }]),
      ),
    },
  },
}], [memberKeywords])
let fixture = async (questions: Bundle[], extras: Bundle[] = []) => {
  let storage = ram(vocab)
  let reopen = () =>
    graph({
      vocab,
      storage,
      plugins: [formRules(() => 1000), ...people({ vocab }), personal(vocab)],
    })
  let g = reopen()
  await g.apply([
    ...['app', 'sender', 'someone-else', 'unverified', 'church', 'private'].map(
      (eid) => ({
        entity: { eid },
        doc: { title: eid },
      }),
    ),
    {
      entity: { eid: 'form' },
      form: { thanks: 'See you Sunday.', notify: ['private'] },
      doc: { title: 'Kids' },
    },
    ...questions,
    ...extras,
  ])
  let run = async (
    op: string,
    args: Record<string, unknown> = {},
    person = 'sender',
  ) => {
    let r = await signupIn(
      new Request('https://store/signup', {
        method: 'POST',
        body: JSON.stringify({
          op,
          person,
          phone: '+12695550142',
          form: 'form',
          ...args,
        }),
      }),
      signupHost(
        { graph: reopen(), app: 'app', env, now: () => 1000 } as Stored,
      ),
    )
    return { status: r.status, value: await r.json() }
  }
  return { g, run }
}
let question = (id: string, props = {}): Bundle => ({
  entity: { eid: id },
  question: { form: 'form', kind: 'line', label: id, ...props },
})
type Entry = {
  entry: string
  state: string
  answers: Record<string, unknown>
  missing?: string[]
}
let start = await fixture([
  question('Anything else', { order: 0 }),
  question('Name', { required: true, order: 1 }),
  question('Phone', {
    kind: 'phone',
    fills: 'individual.phone',
    required: true,
  }),
  question('Size', {
    kind: 'choose',
    choices: ['Small', 'Large'],
    required: true,
    order: 2,
  }),
], [{
  entity: { eid: 'known' },
  individual: { first: 'Ann', phone: '+12695550142' },
  phone: { number: '+12695550142' },
}])
let before = (await start.run('read')).value
let begun = await start.run('write', { answers: { name: 'Ann' } })
let wrong = await start.run('write', { answers: { Size: 'Huge' } })
let unasked = await start.run('write', { answers: { Age: 9 } })
let sent = await start.run('write', { answers: { Size: 'large' } })
let retried = await start.run('write', {
  answers: { Name: 'Ann', Size: 'Large' },
})
let second = await start.run('write', {
  answers: { Name: 'Bo', Size: 'Small' },
})
let changed = await start.run('write', {
  entry: sent.value.entry,
  answers: { 'Anything else': 'By the window' },
})
let emptied = await start.run('write', {
  entry: sent.value.entry,
  answers: { Name: null },
})
let after = (await start.run('read')).value

test('a form is told whole, with what the person is already known by', () => {
  equal(before.forms.length, 1)
  let [form] = before.forms
  equal([form.title, form.thanks, form.emails], ['Kids', 'See you Sunday.', 1])
  equal(form.known, { Phone: '+12695550142' })
  equal(
    form.questions.find((q: { question: string }) => q.question == 'Size'),
    {
      question: 'Size',
      kind: 'choose',
      required: true,
      choices: ['Small', 'Large'],
    },
  )
  ok(!JSON.stringify(before).includes('private'))
  equal(before.entries, [])
})

test('an entry takes answers in any order and is sent once none is missing', () => {
  equal([begun.value.state, begun.value.missing], ['not sent', ['Size']])
  equal([wrong.status, unasked.status], [400, 400])
  ok(wrong.value.message.includes('Small'))
  ok(unasked.value.message.includes('Name'))
  equal(sent.value.entry, begun.value.entry)
  equal(sent.value.state, 'sent')
  equal(sent.value.answers, {
    Phone: '+12695550142',
    Name: 'Ann',
    Size: 'Large',
  })
})

test('the same entry sent again is one, other words are another, and a sent one is changed but never emptied', () => {
  equal(retried.value.entry, sent.value.entry)
  ok(second.value.entry != sent.value.entry)
  equal(changed.value.answers['Anything else'], 'By the window')
  equal(emptied.status, 400)
  equal(after.entries.length, 2)
  let first = after.entries.find((e: Entry) => e.entry == sent.value.entry)
  equal([first.state, first.answers.Name], ['sent', 'Ann'])
})

test('people read and change only their own entries', async () => {
  let entry = sent.value.entry
  let [row] = await start.g.get([entry])
  equal((row.registration as Comp).person, 'known')
  equal((row.registration as Comp).submitter, 'sender')
  equal((await start.run('read', {}, 'someone-else')).value.entries, [])
  for (let args of [{ answers: { Name: 'Eve' } }, { withdraw: true }]) {
    let tried = await start.run('write', { entry, ...args }, 'someone-else')
    equal(tried.status, 400)
  }
  equal(await start.g.get([entry]), [row])
})

test('a withdrawn entry is no longer theirs to read or change', async () => {
  let gone = await start.run('write', {
    entry: second.value.entry,
    withdraw: true,
  })
  equal(gone.value.state, 'withdrawn')
  ok((await start.g.get([second.value.entry]))[0].cancelled)
  equal((await start.run('read')).value.entries.length, 1)
})

test('a new entry leaves one on the waitlist as it was', async () => {
  let waiting = await start.run('write', {
    answers: { Name: 'Cy', Size: 'Small' },
  })
  let { entry } = waiting.value
  await start.g.apply([{
    entity: { eid: entry },
    waitlisted: {},
    completed: null,
  }])
  let next = await start.run('write', {
    answers: { Name: 'Di', Size: 'Large' },
  })
  ok(next.value.entry != entry)
  let { entries } = (await start.run('read')).value
  let kept = entries.find((e: Entry) => e.entry == entry)
  equal([kept.state, kept.answers.Name], ['waitlisted', 'Cy'])
})

test('a closed form is not told and takes nothing new', async () => {
  await start.g.apply([{ entity: { eid: 'closed' }, form: { capacity: 0 } }])
  equal((await start.run('read')).value.forms.length, 1)
  equal((await start.run('write', { form: 'closed' })).status, 400)
})

let repeat = await fixture([
  question('Children', { kind: 'repeat', required: true }),
  question('First name', { within: 'Children', required: true }),
  question('Note', { within: 'Children' }),
])
let some = await repeat.run('write', {
  answers: { Children: [{ 'First name': 'A' }, { Note: 'shy' }] },
})
let all = await repeat.run('write', {
  answers: { Children: [{ 'First name': 'A' }, { 'First name': 'B' }] },
})
test('a repeating question takes a list of entries, each with its own required answers', () => {
  equal([some.value.state, some.value.missing], ['not sent', ['First name']])
  equal(all.value.state, 'sent')
  equal(all.value.answers, {
    Children: [{ 'First name': 'A' }, { 'First name': 'B' }],
  })
})

let asking = question('Church announcements by text', {
  kind: 'check',
  fills: 'sms_consent.consent',
  hint: 'Reply STOP to opt out.',
})
let agreeing = 'Church announcements by text'
let consent = await fixture([asking])
let silent = await consent.run('write')
let unsaid = await consent.g.read('.sms_consent')
let yes = await consent.run('write', {
  entry: silent.value.entry,
  answers: { [agreeing]: true },
  space: 'church',
})
let [consentPhone] = await consent.g.read('.phone')
let [consentRow] = await consent.g.get([consentEid(consentPhone.entity.eid)])
let visible = async (person: string | null, level?: string) =>
  (await consent.g.read('.phone', { person, level })).length
let readers = await Promise.all([
  visible(null),
  visible('reader', 'viewer'),
  visible('reader', 'editor'),
])
test('only a yes to the consent question agrees, in the church’s words, and taking it back ends it', async () => {
  equal(unsaid, [])
  equal(yes.status, 200)
  equal(consentRow.sms_consent, {
    person: consentPhone.entity.eid,
    consent: 'Church announcements by text\nReply STOP to opt out.',
    at: '1970-01-01T00:00:01.000Z',
    space: 'church',
  })
  equal(readers, [0, 0, 1])
  await consent.run('write', {
    entry: silent.value.entry,
    answers: { [agreeing]: 'no' },
  })
  equal(await consent.g.read('.sms_consent'), [])
})

let no = await fixture([asking])
await no.run('write', { answers: { [agreeing]: false } })
test('declining a consent question does not agree to texts', async () => {
  equal(await no.g.read('.sms_consent'), [])
})

let known = await fixture([asking], [{
  entity: { eid: 'staff' },
  phone: { number: '+12695550142' },
  doc: { title: 'Staff' },
}])
let original = await known.g.get(['staff'])
await known.run('write', { answers: { [agreeing]: true } })
test('agreeing to texts keeps an existing app-owned phone row as the app wrote it', async () => {
  equal(await known.g.get(['staff']), original)
  equal(
    ((await known.g.read('.sms_consent'))[0].sms_consent as Comp).person,
    'staff',
  )
})

let unproved = await fixture([
  question('Phone', { kind: 'phone', fills: 'individual.phone', order: 0 }),
  asking,
], [{
  entity: { eid: 'victim' },
  individual: { first: 'Private name', phone: '+12695550142' },
  phone: { number: '+12695550142' },
}])
let shown = await unproved.run('read', {}, 'unverified')
let claimed = await unproved.run('write', {
  answers: { [agreeing]: true },
}, 'unverified')
test('a phone with no platform proof neither tells what its owner is known by nor changes their consent', async () => {
  equal(shown.value.forms[0].known, undefined)
  equal(claimed.status, 200)
  equal(claimed.value.answers.Phone, undefined)
  equal(await unproved.g.read('.sms_consent'), [])
})
