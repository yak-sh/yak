// What a wake may ask for beyond words, and what a host lends the tools that
// set one: whose wakes they are, whom one wakes, and which tools it may call.
import { equal, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { toolEid, toolsDoc } from '@yaks/tools'
import { wakeDoc } from './comp.ts'
import { runs as older } from './listed-tools.ts'
import { wakes } from './plugin.ts'
import { type Options, runs } from './tools.ts'

let vocab = loadVocab([toolsDoc, wakeDoc, {
  $defs: {
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
    plant: { component: true, type: 'object' },
    person: { component: true, type: 'object' },
    heard: { component: true, type: 'object' },
  },
}])
let NOW = Date.parse('2026-11-07T09:17:00Z')
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [wakes({ now: () => NOW })],
})
await g.apply([
  { entity: { eid: 'ada' }, person: {} },
  { entity: { eid: 'bea' }, person: {} },
  { entity: { eid: 'fern' }, plant: {} },
  { entity: { eid: 'chat-top' }, doc: { title: 'Plants' } },
])

let lent = (person: string, o: Options = {}): Options => ({
  now: () => NOW,
  person,
  target: (session) => `${session}-top`,
  tool: (name) =>
    name == 'plant_list'
      ? { name, readOnly: true, watch: () => ({ query: '.plant' }) }
      : name == 'water'
      ? { name }
      : undefined,
  ...o,
})
let asked = (args: Comp, more: Comp = {}): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  call: { args },
  $actor: { by: 'agent', via: 'chat' },
  ...more,
})
let use = async (
  name: string,
  args: Comp,
  o: Options = lent('ada'),
  more: Comp = {},
) => await ({ ...runs({}, o), ...older({}, o) })[name]!(asked(args, more), g)
let wakeIn = (made: Bundle[]) => made.find((b) => b.wake)!

test('a wake is set for the person its host names, waking what the host says', async () => {
  equal(wakeIn(await use('wake_new', { at: '1h', note: 'Look' })).wake, {
    target: 'chat-top',
    for: 'ada',
    at: '2026-11-07T10:17:00.000Z',
    note: 'Look',
  })
})

test('wake_set answers as wake_new does, with its older words', async () => {
  let title = 'Your plants', at = '1h', tool = 'water', args = { cups: 2 }
  let now = await use('wake_new', {
    title,
    at,
    tool,
    args,
    note: 'Look',
    brief: 'Check it',
  })
  equal(
    await use('wake_set', {
      title,
      at,
      tool,
      args,
      say: 'Look',
      helper: 'Check it',
    }),
    now,
  )
  let set = wakeIn(now)
  equal(set.call, { to: toolEid('water'), args })
  equal(set.doc, { title })
  equal((set.wake as Comp).brief, 'Check it')
})

test("a wake keeps that someone else's words may have asked for it", async () => {
  let made = await use('wake_new', { at: '1h', note: 'Look' }, undefined, {
    heard: {},
  })
  equal(wakeIn(made).heard, {})
})

let refusals: [string, string, Comp, string][] = [
  ['nothing to do', 'wake_new', { at: '1h' }, 'Give note, tool or brief'],
  [
    'a tool not held',
    'wake_new',
    { at: '1h', tool: 'burn' },
    'You hold no tool burn',
  ],
  [
    'arguments with no tool',
    'wake_new',
    { at: '1h', note: 'Look', args: {} },
    'Give the tool these arguments belong to',
  ],
  [
    'a time gone by',
    'wake_new',
    { at: '2026-11-06T09:00Z', note: 'Look' },
    'already passed',
  ],
  [
    'a tool with no query to watch',
    'subscription_set',
    { tool: 'water', say: 'Look' },
    'water is not subscribable',
  ],
  [
    'no words for a change',
    'subscription_set',
    { query: '.plant' },
    'Say what to do when it changes',
  ],
]
for (let [name, tool, args, why] of refusals) {
  test(`${tool} refuses ${name}`, async () => {
    await throws(() => use(tool, args), why)
  })
}

test("a subscription starts from what its tool's query answers now, and is its person's alone", async () => {
  let [sub] = await g.apply(
    await use('subscription_set', { tool: 'plant_list', say: 'Look' }),
  )
  let watch = sub.watch as { query: string; seen: Comp }
  equal([watch.query, Object.keys(watch.seen)], ['.plant', ['fern']])
  let listed = async (person: string) =>
    (await use('subscription_list', {}, lent(person))).map((b) => b.entity.eid)
  equal([await listed('ada'), await listed('bea')], [[sub.entity.eid], []])
  let subscription = sub.entity.eid
  await throws(
    () => use('subscription_cancel', { subscription }, lent('bea')),
    'There is no subscription',
  )
  await throws(
    () =>
      use(
        'subscription_cancel',
        { subscription },
        lent('ada', { only: 'another' }),
      ),
    'can cancel only subscription',
  )
  await g.apply(await use('subscription_cancel', { subscription }))
  equal(await listed('ada'), [])
})
