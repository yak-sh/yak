import { compose } from '@yaks/cli/host'
import { equal, test } from '@yaks/testing'
import worker from '../../apps/bot/worker.ts'
import { WORK } from './routes.ts'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/doc',
    '@yaks/task',
    '@yaks/admin',
    '@yaks/api',
    {
      use: '@yaks/tunnel',
      with: { callers: { app: { routes: [WORK] } } },
    },
  ],
}, ['graph', 'web'])

let BOX = {
  async fetch(url: string) {
    return await host.handler!(
      new Request(url, {
        headers: { 'x-yak-tunnel': '1', 'x-yak-caller': 'app' },
      }),
    )
  },
}
let feed = () =>
  worker.fetch(new Request('https://bot.yak.sh/work.json?q=*'), { BOX })
    .then((response) => response.json())

let book = { operator: 'printbound', title: 'Zoom into any book page' }
let app = { operator: 'yaks', title: 'Download an album' }
let task = (eid: string) => ({
  entity: { eid },
  task: {},
  doc: { title: 'Private name', body: 'Private contents' },
})
await host.graph.apply([
  { ...task('open'), public_work: book },
  { ...task('unlisted'), completed: {} },
  { ...task('withdrawn'), completed: {}, cancelled: {}, public_work: app },
  {
    ...task('first'),
    completed: {},
    public_work: book,
    $at: '2026-01-01T00:00:00Z',
  },
  {
    ...task('second'),
    completed: {},
    public_work: app,
    $at: '2026-02-01T00:00:00Z',
  },
], { trusted: true })

let read = async () => {
  try {
    let completed = await feed()
    await host.graph.apply([{ entity: { eid: 'second' }, completed: null }])
    return { completed, reopened: await feed() }
  } finally {
    await host.close()
  }
}
let { completed, reopened } = await read()

test('the public feed shows reviewed titles only, newest completion first', () =>
  equal(completed, [app, book]))
test('reopening a task retracts its public title', () =>
  equal(reopened, [book]))

test('the home page of a draft passes through to the app files without the graph', async () => {
  let page = new Request('https://example.org/bot/~draft/')
  equal((await worker.fetch(page, { BOX })).status, 404)
})

test('a draft can render the feed area without access to live connections', async () => {
  let page = new Request('https://example.org/bot/~draft/work.json', {
    headers: { 'x-yak-mount': '/bot/~draft/' },
  })
  equal((await worker.fetch(page, { BOX })).status, 204)
})
