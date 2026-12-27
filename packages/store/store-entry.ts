// The Store's entry before ordinary requests: validate the envelope, answer
// maintenance doors that need no graph, and check which requests may reach
// a dormant store. The object lends storage and its own lifetime methods.
import { json, refuse, writeOptions } from '@yaks/api'
import { writes } from '@yaks/api/log'
import { stopped } from '@yaks/durable-object/ceiling'
import { COPY as READ_OUT, type copying } from '@yaks/durable-object/copy-door'
import { Refused } from '@yaks/graph/errors'
import type { Driver } from '@yaks/sql'
import { writeLog } from '@yaks/sqlite/writes'
import { waiting } from '@yaks/workerd/waits'
import { BRANCH, HEED, HEED_OPERATOR, WAKE, WHOLE } from './door.ts'
import { plainRead } from './store-listing.ts'
import { releaseVersion } from './page-notice.ts'
import { retained } from './store-physical.ts'
import type { storeRequest, StoreRequestHost } from './store-request.ts'
import type { ShapeOf } from './store-schema.ts'

/** Storage and lifetime loans to the Store's entry. */
export type StoreEntryHost =
  & Pick<StoreRequestHost, 'rewound' | 'kind' | 'missing' | 'start' | 'enter'>
  & {
    copy: (body: Parameters<typeof copying>[1]) => Response
    restart: () => Response
    sleep: () => Promise<void>
    revive: () => Promise<Response>
    hasFaces: () => boolean
    paying: (name: string | null) => void
    prepare: () => Promise<void>
    awake: () => boolean | Promise<boolean>
    driver: () => Driver
    shape: ShapeOf
    physical: (
      sql: Driver,
      at: URLSearchParams,
      state: ReturnType<typeof retained>,
    ) => Response | undefined
    refused: () => boolean
    stalled: () => Response
    serve: (request: Request) => Promise<Response>
    forget: (name: string) => Promise<void>
    clear: () => Promise<void>
    request: ReturnType<typeof storeRequest>
  }

let listingDoor = (request: Request, url: URL, kernel: boolean): boolean =>
  request.method == 'GET' &&
  (kernel
    ? url.pathname == WAKE && !request.headers.has(WHOLE)
    : plainRead(url) && ![
      BRANCH,
      'x-yak-base-release',
      'x-yak-speaks',
      HEED,
      HEED_OPERATOR,
      'x-yak-observe',
      'x-yak-administrative',
    ].some((h) => request.headers.has(h)))

/** Answer a Store request before opening its active graph. */
export let storeEntry = (
  host: StoreEntryHost,
): (request: Request, waking: boolean, woke: number) => Promise<Response> =>
async (request, waking, woke) => {
  let url = new URL(request.url), path = url.pathname
  let kernel = request.headers.get('x-yak-kernel') == '1'
  if (
    host.rewound() && kernel && path == '/restart' && request.method == 'POST'
  ) {
    return host.restart()
  }
  let notice = path == '/released' ? await releaseVersion(request) : null
  if (notice instanceof Response) return notice
  if (path == '/apply' && request.method == 'POST') {
    try {
      writeOptions(request, ['stamp'])
    } catch (e) {
      return refuse(e)
    }
  }
  // The platform's admin's, through the kernel (sweep.ts): the file read out
  // a page at a time as it stands (@yaks/durable-object/copy-door), whether
  // or not the store is awake, made by no graph, counted and never stopped.
  if (kernel && path == READ_OUT && request.method == 'POST') {
    return host.copy(await request.json() as Parameters<typeof copying>[1])
  }
  if (kernel && path == '/dormant' && request.method == 'POST') {
    await host.sleep()
    return json({ ok: true })
  }
  if (kernel && path == '/revive' && request.method == 'POST') {
    return await host.revive()
  }

  let clearing = kernel && path == '/face/clear' && request.method == 'POST'
  if (clearing) {
    // Consent is space-wide. Most of its apps may have no templates, even
    // when a previous clearing left an empty image index behind.
    if (!host.hasFaces()) {
      return new Response(null, { status: 204 })
    }
  }
  let inspecting = path == '/inspect'
  if (inspecting && (!kernel || request.method != 'GET')) {
    return json({ error: 'NotFound', message: 'no route' }, 404)
  }
  let listing = waking && listingDoor(request, url, kernel)
  let name = request.headers.get('x-store')
  // Before the door asks the ceiling: an instance restarted past a window
  // (a deploy restarts every object) refuses here, before its start would
  // name its payer.
  host.paying(name)
  if (waking && !listing && !inspecting && name) {
    host.prepare().catch(() => {})
  }
  let checked = host.awake()
  let awake = typeof checked == 'boolean'
    ? checked
    : await waiting('dormancy', () => checked)
  if (inspecting) {
    try {
      let sql = host.driver()
      let state = retained(sql, host.kind(), !awake, host.shape)
      if (state) {
        return host.physical(sql, url.searchParams, state) ??
          refuse(
            new Refused(
              awake
                ? 'the store has no graph tables or write to dry-run'
                : 'a dry run needs the app running; omit seq for physical inspection, ' +
                  'or restore the app from the trash before a dry run',
            ),
          )
      }
    } catch (e) {
      if (stopped(e)) return refuse(e)
      throw e
    }
  }
  if (!awake) {
    if (kernel && request.method == 'GET' && path == '/writes') {
      let sql = host.driver()
      let at = url.searchParams
      let seq = at.has('seq') ? Number(at.get('seq')) : undefined
      return Response.json(
        writes(writeLog(sql), seq, at.get('recent') == '1'),
      )
    }
    // A store in the trash still answers the kernel's trusted read: a
    // store merge reads a retired app's rows without restoring it.
    let reading = kernel && request.method == 'GET' && path == '/query' &&
      url.searchParams.get('trusted') == '1'
    if (
      clearing || reading ||
      kernel && path == '/move' && request.method == 'POST'
    ) {
      await host.start(request)
      if (host.refused()) return host.stalled()
      let leave = await host.enter(false)
      try {
        return await host.serve(request)
      } finally {
        leave()
      }
    }
    if (kernel && path == '/' && request.method == 'DELETE') {
      await host.forget(name ?? '')
      await host.clear()
      return json({ ok: true })
    }
    return host.missing(request)
  }
  return host.request(request, {
    path,
    kernel,
    waking,
    woke,
    name,
    listing,
    notice,
  })
}
