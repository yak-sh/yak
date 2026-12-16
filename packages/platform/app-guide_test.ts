import { equal, ok, test } from '@yaks/testing'
import { appGuide, type Guide } from './app-guide.ts'
import { withKinds } from './app-commands.ts'

let vocab = {
  description: 'A book of recipes',
  $defs: {
    dish: {
      component: true,
      kind: true,
      properties: { serves: { type: 'integer' } },
    },
    price: { component: true, kind: true, floor: 'editor' },
    note: { component: true, floor: 'person' },
  },
}
let base = 'https://shop.example/kitchen/'
let guide: Guide = {
  base,
  page: base + 'demos/tour',
  scripts: ['src/share.js'],
  approve: 'https://platform.example/grant',
  app: { title: 'Kitchen', slug: 'kitchen', access: 'open' },
  who: { person: null, role: null },
  vocab,
  tools: withKinds(
    {
      tasting: { description: 'Try the menu', worker: '/preview', input: {} },
      sign: {
        description: 'Sign up',
        worker: '/list',
        input: {},
        floor: 'person',
      },
      attach: {
        description: 'Attach a file from the Operator',
        worker: '/attach',
        input: { file: { format: 'file' } },
      },
      log: {
        description: 'Internal',
        input: {},
        query: '.dish',
        discoverable: false,
      },
      menu: {
        description: 'Publish',
        input: {},
        apply: [{ dish: {} }, { price: {} }],
      },
    },
    vocab,
    'shop/kitchen',
  ),
}

let json = (opts: Partial<Guide> = {}) =>
  appGuide({ ...guide, ...opts }, 'json').json()
let editor = { person: 'jo', role: 'editor' } as const

test('a visitor sees only commands their write floors allow', async () => {
  let { commands, components, curl } = await json()
  equal(Object.keys(commands).sort(), [
    'add_dish',
    'find_dish',
    'find_price',
    'tasting',
  ])
  equal(
    commands.add_dish.inputSchema.properties.serves,
    vocab.$defs.dish.properties.serves,
  )
  equal([
    components.dish.writable,
    components.price.writable,
    components.note.writable,
  ], [true, false, false])
  ok(curl.apply.includes('"dish"'))
  ok(!curl.apply.includes('Bearer'))
  ok(!JSON.stringify(commands).includes('/preview'))
  let member = await json({ who: editor })
  ok(member.commands.add_price && member.commands.menu && member.commands.sign)
  equal(member.commands.attach, undefined)
  ok(member.components.note.writable && member.curl.apply.includes('Bearer'))
})

test('a read grant on an open app removes POST examples and commands even for an editor', async () => {
  let data = await json({ who: editor, readOnly: true })
  equal(data.commands, {})
  equal(data.components.dish.writable, false)
  equal(Object.keys(data.curl), ['get'])
  equal(data.links.apply, undefined)
})

test('an outsider sees no private schemas or files, even when signed in for a customer command', async () => {
  let app = { ...guide.app, access: 'private' } as const
  let data = await json({ app, who: { person: 'jo', role: null } })
  equal(Object.keys(data.commands), ['sign'])
  equal(data.components, {})
  equal(data.description, undefined)
  equal(data.scripts, [])
  equal(data.queries, [])
  let text = await appGuide({ ...guide, app }, 'markdown').text()
  ok(text.includes(guide.approve))
  ok(!text.includes('dish') && !text.includes('Sign up'))
})

test('a deep link resolves the same fetchable samples and scripts as the JSON guide', async () => {
  let data = await json()
  let text = await appGuide(guide, 'markdown').text()
  ok(text.includes(guide.page!))
  ok(text.includes(data.links.json))
  equal(new URL(data.links.json).searchParams.get('guide'), '1')
  ok(text.includes('](' + base + 'src/share.js)'))
  let query = data.queries.find((item: { name: string }) => item.name == 'dish')
  equal(new URL(query.url).searchParams.get('q'), query.q)
  ok(query.url.startsWith(base + 'llms.json?q='))
  ok(text.includes('](' + query.url + ')'))
  ok(text.includes(data.curl.command) && text.includes(data.curl.get))
})
