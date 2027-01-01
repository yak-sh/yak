import { equal, ok, test } from '@yaks/testing'
import { connector, fresh, signIn } from './probe.ts'
import type { Env } from './env.ts'
import { formsTold, formTools } from './operator-signup.ts'

let env!: Env
let k = await fresh({}, (value) => {
  env = value
})
let owner = await signIn(k), agent = connector(k, owner.cookie)
let made = await agent.answer('app_new', {
  slug: 'forms',
  title: 'Forms',
  access: 'private',
})
await agent.tool('app_files', {
  app: 'forms',
  files: [{ path: 'index.html', content: '<h1>Forms</h1>' }],
})
await agent.tool('app_deploy', { app: 'forms' })
await agent.tool('app_new', { slug: 'draft', title: 'Unpublished' })
await agent.tool('app_new', { slug: 'notes', title: 'Notes' })
await agent.tool('app_files', {
  app: 'notes',
  files: [{ path: 'index.html', content: '<h1>Notes</h1>' }],
})
await agent.tool('app_deploy', { app: 'notes' })
let form = crypto.randomUUID(), question = crypto.randomUUID()
await agent.tool('graph_apply', {
  app: 'forms',
  entities: [
    { entity: { eid: form }, form: {}, doc: { title: 'Sign up' } },
    {
      entity: { eid: question },
      question: { form, label: 'Your name', kind: 'line', required: true },
    },
  ],
})
let space = (await k.dir.seats(owner.person))[0].space
let held = Object.fromEntries(
  (await k.dir.apps(space)).map((a) => [a.slug, !!a.forms]),
)
let who = { person: crypto.randomUUID(), phone: '+12695550142' }
let told = await formsTold(env, space, who)
let entry = JSON.parse(
  await formTools(env, space, who.person, who.phone)[0].run({
    app: 'forms',
    form,
    answers: { 'Your name': 'Ann' },
  }) as string,
)
let after = await formsTold(env, space, who)
let stored = (await agent.answer('graph_query', {
  app: 'forms',
  query: '.registration&*',
})).rows
let other = await formsTold(env, space, {
  person: crypto.randomUUID(),
  phone: '+12695550143',
})

test('a private app’s form takes a vouched stranger’s entry, told back to them alone', () => {
  ok(told!.includes('Your name'))
  equal(entry.state, 'sent')
  equal(stored[0].entity.eid, entry.entry)
  equal((stored[0].completed as { by: string }).by, made.value!.eid)
  ok(after!.includes(entry.entry))
  ok(other!.includes('Your name') && !other!.includes(entry.entry))
})

test('only an app whose store holds a form is asked for sign-ups', () => {
  equal(held, { forms: true, notes: false, draft: false })
})
