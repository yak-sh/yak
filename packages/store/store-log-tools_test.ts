import { equal, test, throws } from '@yaks/testing'
import type { Bundle, Graph } from '@yaks/graph'
import { logRuns } from './store-log-tools.ts'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'

// A store that keeps what it was asked and answers `body`.
let reaching = (body: unknown, role = 'owner', admin = false) => {
  let asked: { path: string; method?: string }[] = []
  let at = {
    space: { slug: 'home' },
    app: { slug: 'notes' },
    who: { role },
    store: {
      consume: (
        path: string,
        read: (r: Response) => unknown,
        init?: RequestInit,
      ) => {
        asked.push({ path, method: init?.method })
        return read(Response.json(body))
      },
    },
  } as unknown as AppAt
  let reach: Pick<Reach, 'admin' | 'app' | 'retained'> = {
    admin: () => Promise.resolve(admin),
    app: () => Promise.resolve(at),
    retained: () => Promise.resolve(at),
  }
  let call = async (name: string, args: Record<string, unknown>) => {
    let [answer] = await logRuns(reach)[name](
      { entity: { eid: 'call' }, call: { args } },
      undefined as unknown as Graph,
    ) as Bundle[]
    return {
      text: (answer.content as { body: string }).body,
      value: (answer.output as { value: unknown }).value,
    }
  }
  return { asked, call }
}

test('an inspection carries a deletion window and its continuation to the store', async () => {
  let deletions = { scanned: 1000, count: 20, minutes: {}, next: 2001 }
  let { asked, call } = reaching({ deletions })
  let window = {
    since: '2026-10-28T04:00:00Z',
    until: '2026-10-28T05:00:00Z',
    after: 1001,
  }
  equal(await call('store_inspect', window), { text: '', value: { deletions } })
  let url = new URL(asked[0].path, 'http://store')
  equal([url.pathname, Object.fromEntries(url.searchParams)], [
    '/inspect',
    { ...window, after: '1001' },
  ])
})

test('an admin reads the bookmark of where a store stands, moving nothing', async () => {
  let { asked, call } = reaching({ from: 'at-now', to: '' }, 'viewer', true)
  equal(
    (await call('admin_store_inspect', { recovery: true })).value,
    { recovery: { bookmark: 'at-now' } },
  )
  equal(asked, [{ path: '/restore', method: undefined }])
})

test('an admin puts the directory back and is told the way back', async () => {
  let { asked, call } = reaching(
    { from: 'before', to: 'point', revision: 9 },
    'viewer',
    true,
  )
  let { restored } = (await call('admin_directory_restore', {
    bookmark: 'point',
  })).value as { restored: Record<string, unknown> }
  equal(
    [restored.from, restored.to, restored.revision],
    ['before', 'point', 9],
  )
  equal(asked, [
    { path: '/restore', method: 'POST' },
    { path: `/restore?carried=${restored.id}`, method: undefined },
  ])
})

test('a retry says where the write or the failed runs were', async () => {
  let writes = reaching({ writes: [], seq: 3 })
  equal(
    (await writes.call('store_retry', { seq: 3 })).text,
    'write 3 applied in home/notes',
  )
  equal(writes.asked, [{ path: '/writes?seq=3', method: 'POST' }])
  let effects = reaching({ retried: 2 })
  equal(await effects.call('store_effect_retry', { of: 'mail' }), {
    text: 'retried 2 failed run(s) of mail in home/notes',
    value: { retried: 2 },
  })
})

test('an editor and an owner are refused before the store is asked', async () => {
  let editor = reaching([], 'editor')
  for (let name of ['store_inspect', 'store_writes', 'store_retry']) {
    await throws(() => editor.call(name, { seq: 1 }), 'not an owner of home')
  }
  let owner = reaching({})
  for (
    let name of [
      'store_trace',
      'admin_store_inspect',
      'admin_directory_restore',
    ]
  ) {
    await throws(
      () => owner.call(name, { next: 1, bookmark: 'point' }),
      'platform admin required',
    )
  }
  equal([editor.asked, owner.asked], [[], []])
})
