import { type Comp, graph, signed } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { formsDoc } from '@yaks/forms/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { mailDoc } from '@yaks/mail'
import { docDoc } from '@yaks/doc'
import { loadVocab } from '@yaks/vocab'
import { equal, test } from '@yaks/testing'
import { memberKeywords, personal } from '@yaks/member'
import { formPost } from './mail.ts'

let vocab = loadVocab([formsDoc, kernelDoc, mailDoc, docDoc], [memberKeywords])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 'app' }, doc: { title: 'App' } },
  {
    entity: { eid: 'form' },
    form: {
      thanks: 'Thank you.',
      notify: ['organizer'],
      seen: 'signups?id={id}',
    },
  },
  {
    entity: { eid: 'email' },
    question: {
      form: 'form',
      label: 'Email',
      kind: 'line',
      fills: 'individual.email',
    },
  },
  { entity: { eid: 'organizer' }, email: { address: 'organizer@example.com' } },
  {
    entity: { eid: 'signup' },
    registration: { form: 'form', answers: { email: 'guest@example.com' } },
    completed: {},
  },
])
g.use(personal(vocab))
let send = formPost({
  post: (letters) => g.apply(signed(letters, { by: 'app' })),
  site: () => 'https://ward.yaks.test/app/',
})
let retry = () =>
  send(
    { kind: 'created', entity: { eid: 'signup' }, name: 'completed', comp: {} },
    g.storage,
    (b) => g.apply(b),
  )

test('retrying sign-up delivery keeps the first letters and their bodies', async () => {
  await retry()
  let first = await g.read('.mail&?doc&?deliver')
  equal(first.length, 2)
  equal(first.some((row) => (row.doc as Comp)?.body == 'Thank you.'), true)
  await retry()
  equal(await g.read('.mail&?doc&?deliver'), first)
})

test("the letter to a form's people says what was answered", async () => {
  await retry()
  let bodies = (await g.read('.mail&?doc')).map((row) => (row.doc as Comp).body)
  equal(
    bodies.some((body) =>
      String(body).startsWith(
        'A new sign-up for Sign-up.\n\n- Email: guest@example.com',
      )
    ),
    true,
  )
})

test("a form's letters and the addresses they went to are kept to the app's editors", async () => {
  await retry()
  let addresses = async (opts: { person: string | null; level?: string }) =>
    (await g.read('.email', opts)).map((row) => (row.email as Comp).address)
      .sort()
  for (let stranger of [{ person: null }, { person: 'kim', level: 'viewer' }]) {
    equal(await g.read('.mail', stranger), [])
    equal(await addresses(stranger), ['organizer@example.com'])
  }
  let editor = { person: 'kim', level: 'editor' }
  equal((await g.read('.mail', editor)).length, 2)
  equal(await addresses(editor), [
    'guest@example.com',
    'organizer@example.com',
    'organizer@example.com',
  ])
})

test("the letter to a form's people is told apart from the thanks", async () => {
  await retry()
  let titles = (await g.read('.mail&?doc&?deliver')).map((row) =>
    (row.doc as Comp).title
  )
  equal(titles.sort(), ['New sign-up: Sign-up', 'Sign-up'])
})

test("the letter to a form's people can be answered at the registrant and opens the sign-up", async () => {
  await retry()
  let [alert] = (await g.read('.mail&?doc&?deliver')).filter((row) =>
    (row.doc as Comp).title == 'New sign-up: Sign-up'
  )
  equal((alert.mail as Comp).reply_address, 'guest@example.com')
  equal(
    String((alert.doc as Comp).body).endsWith(
      '\n\nSee it: https://ward.yaks.test/app/signups?id=signup',
    ),
    true,
  )
})

test('a form that names no page for its sign-ups gets an alert without a link', async () => {
  await g.apply([
    { entity: { eid: 'plain' }, form: { notify: ['organizer'] } },
    {
      entity: { eid: 'plain-signup' },
      registration: { form: 'plain', answers: {} },
      completed: {},
    },
  ])
  await send(
    {
      kind: 'created',
      entity: { eid: 'plain-signup' },
      name: 'completed',
      comp: {},
    },
    g.storage,
    (b) => g.apply(b),
  )
  let alerts = (await g.read('.mail&?doc')).filter((row) =>
    (row.mail as Comp).target == 'plain-signup' &&
    String((row.doc as Comp).title).startsWith('New sign-up')
  )
  equal(alerts.map((row) => (row.doc as Comp).body), [
    'A new sign-up for Sign-up.',
  ])
})

test('a form that names its sender sends each of its letters from it', async () => {
  await g.apply([
    {
      entity: { eid: 'sent' },
      form: { from: 'hello@books.example', notify: ['organizer'] },
    },
    {
      entity: { eid: 'sent-signup' },
      registration: { form: 'sent', person: 'organizer', answers: {} },
      completed: {},
    },
  ])
  await send(
    {
      kind: 'created',
      entity: { eid: 'sent-signup' },
      name: 'completed',
      comp: {},
    },
    g.storage,
    (b) => g.apply(b),
  )
  let froms = (await g.read('.mail&?doc')).filter((row) =>
    (row.mail as Comp).target == 'sent-signup'
  ).map((row) => (row.mail as Comp).from)
  equal(froms, ['hello@books.example', 'hello@books.example'])
})
