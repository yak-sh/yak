import { equal, test, throws } from '@yaks/testing'
import { orgRead, orgSpend, type Read, spendLines } from './organization.ts'

let DAY = Date.parse('2026-12-01T00:00:00Z') / 1000

let bucket = (day: number, results: unknown[]) => ({
  start_time: DAY + day * 86_400,
  results,
})

let cost = (project: string, line_item: string, value: number) => ({
  project_id: project,
  line_item,
  amount: { value, currency: 'usd' },
})

let use = (project: string, key: string, model: string, n: number) => ({
  project_id: project,
  api_key_id: key,
  model,
  num_model_requests: n,
  images: model.includes('image') ? n : undefined,
})

// The organization as pages: costs over two pages, usage, two projects.
let pages: Record<string, unknown[]> = {
  costs: [
    {
      data: [bucket(0, [
        cost('proj_a', 'gpt-image-1, output', 30),
        cost('proj_b', 'gpt-5, input', 2),
      ])],
      has_more: true,
      next_page: 'p2',
    },
    { data: [bucket(1, [cost('proj_a', 'gpt-image-1, output', 10)])] },
  ],
  'usage/images': [{
    data: [bucket(0, [
      use('proj_a', 'key_test', 'gpt-image-1', 3),
      use('proj_a', 'key_store', 'gpt-image-1', 1),
    ])],
  }],
  'usage/completions': [{
    data: [bucket(0, [use('proj_b', 'key_builder', 'gpt-5-2026', 5)])],
  }],
  projects: [{
    data: [
      { id: 'proj_a', name: 'images' },
      { id: 'proj_b', name: 'agents' },
      { id: 'proj_old', name: 'old', status: 'archived' },
    ],
  }],
  'projects/proj_a/api_keys': [{
    data: [{ id: 'key_test', name: 'tests' }, {
      id: 'key_store',
      name: 'store',
    }],
  }],
}

// OpenAI refuses to list an archived project's keys.
let reader = (): Read => (path, query) => {
  if (path.includes('proj_old')) return Promise.reject(new Error('archived'))
  let paged = query.some(([k]) => k == 'page' || k == 'after')
  return Promise.resolve(pages[path]?.[paged ? 1 : 0] ?? { data: [] })
}

test('spend sums costs by day, model and project, and shares them among keys', async () => {
  let s = await orgSpend(reader(), '2026-12-01', '2026-12-02')
  equal(s.dollars, 42)
  equal(s.days.map((d) => [d.name, d.dollars]), [
    ['2026-12-01', 32],
    ['2026-12-02', 10],
  ])
  equal(s.models.map((m) => [m.name, m.dollars]), [
    ['gpt-image-1', 40],
    ['gpt-5', 2],
  ])
  equal(s.projects.map((p) => [p.name, p.dollars]), [
    ['images', 40],
    ['agents', 2],
  ])
  equal(s.keys.map((k) => [k.name, k.project, k.dollars, k.images]), [
    ['tests', 'images', 30, 3],
    ['store', 'images', 10, 1],
    ['key_builder', 'agents', 2, 0],
  ])
  equal(
    spendLines(s).split('\n')[0],
    '$42.00 from 2026-12-01 through 2026-12-02',
  )
  equal(spendLines(s, 1).split('\n').at(-1), '     $12.00  2 more')
})

test('an organization read sends the admin key only to OpenAI', async () => {
  let body = await orgRead(
    'admin-credential',
    'costs',
    [['group_by', 'project_id'], ['group_by', 'line_item']],
    (url, init) => {
      let req = new Request(url, init)
      equal(
        req.url,
        'https://api.openai.com/v1/organization/costs?group_by=project_id&group_by=line_item',
      )
      equal(req.headers.get('authorization'), 'Bearer admin-credential')
      return Promise.resolve(Response.json({ data: [] }))
    },
  )
  equal(body, { data: [] })
  await throws(
    () => orgRead('admin-credential', 'invites', [], fetch),
    /No OpenAI organization read invites/,
  )
  await throws(
    () =>
      orgRead(
        'admin-credential',
        'costs',
        [],
        () =>
          Promise.resolve(
            Response.json({ error: { message: 'bad group' } }, { status: 400 }),
          ),
      ),
    /OpenAI costs returned 400: bad group/,
  )
})
