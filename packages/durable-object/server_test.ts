import { equal, test } from '@yaks/testing'
import { mint, who } from '@yaks/graph'
import { valuedRuns } from '@yaks/tools/routes'
import { durable } from './testing.ts'
import { mount, server } from './server.ts'

let plugins = [
  '@yaks/kernel',
  '@yaks/provenance',
  '@yaks/effects',
  '@yaks/api',
  '@yaks/tools',
  '@yaks/mcp',
  'shelf',
]
let Server = server({ plugins }, {
  shelf: {
    vocab: {
      docs: [{
        $defs: {
          book: {
            component: true,
            properties: {
              title: { type: 'string' },
              indexed: { type: 'boolean' },
            },
          },
          index_book: { effect: true, created: ['book'] },
          book_add: {
            tool: true,
            applied: true,
            description: 'Shelve a book',
            input: { title: { type: 'string' } },
            required: ['title'],
            outputSchema: { type: 'object' },
          },
        },
      }],
    },
    graph: {
      plugins: (_host, options) => [{
        name: 'catalog',
        hooks: {
          normalize: (rows) =>
            rows.map((row) =>
              row.book && typeof row.book == 'object' && 'title' in row.book
                ? {
                  ...row,
                  book: { title: row.book.title + String(options.suffix) },
                }
                : row
            ),
        },
      }],
    },
    tools: {
      runs: () =>
        valuedRuns({
          book_add: async (g, { title }: { title: string }, call) => {
            await g.apply([{ entity: { eid: mint() }, book: { title } }])
            return { addedBy: who(call) }
          },
        }),
    },
    effects: {
      effects: () => ({
        index_book: ({ entity }, _tx, write) =>
          write([{ entity, book: { indexed: true } }]),
      }),
    },
    routes: {
      routes: (host) => [{
        method: 'GET',
        path: '/catalog',
        handle: async () =>
          Response.json(
            (await host.graph.read('.book')).map((row) => row.book),
          ),
      }],
    },
  },
}, {
  commands: { book_add: { worker: '/add', floor: 'editor' } },
  options: (_plugin, defaults, env: { suffix: string }) => ({
    ...defaults,
    suffix: env.suffix,
  }),
  seed: async (host, title: string) => {
    await host.graph.apply([{ entity: { eid: mint() }, book: { title } }])
  },
})

let ctx = {
  storage: durable(),
  acceptWebSocket() {},
  getWebSockets: () => [],
}
let open = () => new Server(ctx, { suffix: '!' })
let instance = open()
let binding = () => ({
  idFromName: (name: string) => name,
  get: () => instance,
})
let namespace = binding()
let request = (path: string, headers: Record<string, string> = {}) =>
  mount(
    namespace,
    new Request('https://space.test/shop/' + path, {
      headers: { 'x-yak-app': 'shop', ...headers },
      ...path == 'add'
        ? { method: 'POST', body: JSON.stringify({ title: 'B' }) }
        : {},
    }),
    { seed: () => Promise.resolve('A') },
  )

let by = mint(), via = mint()
let added = await request('add', {
  'x-yak-person': by,
  'x-yak-via': via,
  'x-yak-role': 'editor',
})
// Reopen over the same storage before running any work owed by that call.
instance = open()
namespace = binding()
await instance.alarm()

test('the worker enforces the command floor on direct requests', async () => {
  equal((await request('add')).status, 403)
})
for (let path of ['apply', 'query?.book', 'ws', 'mcp', 'command']) {
  test('the server does not expose /' + path, async () => {
    equal((await request(path)).status, 404)
  })
}

test('the app command carries its caller into the server graph', async () => {
  equal(await added.json(), { addedBy: { by, via } })
})

test('the reopened app serves indexed books from both the seed and the command', async () => {
  let catalog = await (await request('catalog', { 'x-yak-server-seed': '1' }))
    .json()
  equal(
    catalog.sort((a: { title: string }, b: { title: string }) =>
      a.title < b.title ? -1 : 1
    ),
    [
      { title: 'A!', indexed: true },
      { title: 'B!', indexed: true },
    ],
  )
})
