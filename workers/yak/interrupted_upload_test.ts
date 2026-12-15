// An unread request body never reaches graph writes or the defect tracker.
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { Store } from './graph.ts'
import { state } from './testing.ts'
import { doorOf } from '@yaks/platform/door'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { fresh, seed } from './probe.ts'

let store = new Store(state('ada/notes'))
let door = doorOf((r) => store.fetch(r), 'ada/notes')
await door('/vocab', { method: 'POST', body: '{}' }, KERNEL)

test('an interrupted request keeps no graph rows, write receipts or reports', async () => {
  let rows: Bundle[] = []
  await within(
    {
      ERRORS: {
        send: (batch) => {
          rows.push(...batch)
          return Promise.resolve()
        },
      },
    },
    {},
    async () => {
      let eid = crypto.randomUUID()
      for (let path of ['/apply', '/apply?check=1', '/vocab']) {
        let sent = false
        let body = new ReadableStream<Uint8Array>({
          pull: (c) => {
            if (!sent) {
              sent = true
              c.enqueue(new TextEncoder().encode(JSON.stringify([{
                entity: { eid },
                doc: { title: 'Interrupted upload' },
              }])))
            } else {
              c.error(
                new TypeError(
                  "Can't read from request stream because client disconnected.",
                ),
              )
            }
          },
        })
        let response = await door(path, { method: 'POST', body }, KERNEL)
        equal(response.status, 400)
        await response.body?.cancel()
      }
      equal(await metaOf(door).query(line`.entity.eid=${eid}`), [])
      equal(await (await door('/writes', {}, KERNEL)).json(), [])
    },
  )
  equal(rows, [])
})

test('an interrupted page storage request leaves the saved value alone', async () => {
  let reports: Bundle[] = []
  let k = await fresh({
    ERRORS: {
      send: (batch: Bundle[]) => Promise.resolve(void reports.push(...batch)),
    },
  })
  let slug = 'storage-site'
  let { cookie } = await seed(k, [{ slug, apps: ['desk'] }])
  let at = `${slug}.${k.host}`, path = '/desk/api/storage'
  let headers = { cookie, 'content-type': 'application/json' }
  let saved = await k.at(at, path, {
    method: 'POST',
    headers,
    body: JSON.stringify({ set: { draft: 'kept' } }),
  })
  equal(saved.status, 200)
  await saved.body?.cancel()
  let sent = false
  let body = new ReadableStream<Uint8Array>({
    pull: (stream) => {
      if (sent) {
        stream.error(
          new TypeError(
            "Can't read from request stream because client disconnected.",
          ),
        )
        return
      }
      sent = true
      stream.enqueue(new TextEncoder().encode('{"clear":true}'))
    },
  })
  let interrupted = await k.at(at, path, { method: 'POST', headers, body })
  equal(interrupted.status, 400)
  await interrupted.body?.cancel()
  equal(await (await k.at(at, path, { headers })).json(), { draft: 'kept' })
  equal(
    reports.filter((row) => {
      let tags = (row.error as Comp | undefined)?.tags as Comp | undefined
      return String(tags?.request).includes(path)
    }),
    [],
  )
})
