// Authenticated tracker RPC is narrow: readers never get a general graph
// writer. Intake and bug marks each need their own signed capability.

import { regroup } from '../merge.ts'
import type { TrackerStore } from './core.ts'
import { authorize } from './auth.ts'
import { api } from '@yaks/api'
import { CallError } from '@yaks/tools/errors'
import { minted } from '@yaks/graph/identity'
import { BARE } from '@yaks/id'
import { status } from '@yaks/graph/errors'
import { stopped } from '@yaks/durable-object/ceiling'
import type { Bundle } from '@yaks/graph'
import { platform } from './core.ts'
import { receipted } from '@yaks/mail'
import { batch } from './queue.ts'

let uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// A bug is named by its eid or by the hex its eid starts with, the handle a
// knock and a letter quote (@yaks/id `BARE`), which the graph resolves.
let named = (bug: string) => minted(bug) || BARE.test(bug)

export let json = (value: unknown, status = 200) =>
  Response.json(value, { status })

// The marks a fixer sets on a known bug, by their door.
let marks = {
  '/resolve': 'resolved',
  '/archive': 'archived',
  '/take': 'taken',
  '/fix-attempt': 'fix_attempt',
  '/reopen': 'reopened',
} as const

/** Whether a request sets a bug's mark: a few rows a fixer writes, which a
 * stopped tracker still takes (./object.ts). */
export let marking = (request: Request) =>
  request.method == 'POST' && new URL(request.url).pathname in marks
export let door = (
  tracker: TrackerStore,
  scope: string,
  secret: string | undefined,
  websocket?: (request: Request) => Response,
  ingest: (rows: Bundle[]) => Promise<void> = tracker.ingest,
) =>
async (request: Request): Promise<Response> => {
  let access = await authorize(request, secret, scope)
  if (!access) return json({ error: 'tracker scope denied' }, 403)
  let url = new URL(request.url)
  let path = url.pathname
  if (request.method == 'POST' && path == '/mail/receipt') {
    if (!access.admin || access.ingest !== true) {
      return json({ error: 'mail receipt denied' }, 403)
    }
    let changed = await receipted(tracker.graph, await request.json())
    return json({ ok: true, changed })
  }
  if (request.method == 'POST' && path == '/regroup') {
    if (!access.admin || access.mark !== true) {
      return json({ error: 'tracker regroup denied' }, 403)
    }
    return json(await regroup(tracker.graph))
  }
  if (request.method == 'POST' && path == '/errors') {
    if (scope != platform || !access.admin || access.ingest !== true) {
      return json({ error: 'tracker intake denied' }, 403)
    }
    let rows: Bundle[]
    try {
      let capture = batch(await request.json())
      let names = [
        'entity',
        '$actor',
        'error',
        'exception',
        'during',
        'breadcrumbs',
        'reached',
        'request',
        'unanswered',
        'outside',
      ]
      if (
        capture.scope != platform ||
        capture.rows.some((row) =>
          Object.keys(row).some((key) => !names.includes(key))
        )
      ) throw Error()
      rows = capture.rows
    } catch {
      return json(
        { error: 'tracker intake expects platform error captures' },
        400,
      )
    }
    await ingest(rows)
    return json({ ok: true })
  }
  if (request.method == 'POST' && path == '/app-errors') {
    // Only yak's vouched compatibility adapter can mark occurrences. Reader
    // tickets remain unable to write, and no arbitrary component is accepted.
    if (!access.admin || access.ingest !== true) {
      return json({ error: 'tracker marks denied' }, 403)
    }
    let body: {
      app?: unknown
      eids?: unknown
      mark?: unknown
      remove?: unknown
      fixed?: unknown
    } | null
    try {
      body = await request.json()
    } catch {
      return json({ error: 'invalid app error mark' }, 400)
    }
    if (
      !body || typeof body != 'object' || Array.isArray(body) ||
      typeof body.app != 'string' ||
      !minted(body.app) || !Array.isArray(body.eids) ||
      body.eids.length > 100 ||
      body.eids.some((eid: unknown) =>
        typeof eid != 'string' || !minted(eid)
      ) ||
      !(body.mark === 'notified' || body.mark === 'archived') ||
      (body.fixed !== undefined &&
        (!Array.isArray(body.fixed) || body.fixed.length > 100 ||
          body.fixed.some((eid: unknown) => typeof eid != 'string'))) ||
      (body.remove !== undefined && typeof body.remove != 'boolean')
    ) {
      return json({
        error:
          'app, up to 100 occurrence eids and a delivery/archive mark required',
      }, 400)
    }
    return json({
      marked: await tracker.markErrors(
        body.app,
        body.eids,
        body.mark,
        body.remove,
        body.fixed,
      ),
    })
  }
  if (path == '/ws') {
    return websocket?.(request) ??
      json({ error: 'websocket unavailable' }, 503)
  }
  if (path == '/query' || path == '/vocab') {
    return await api({ graph: tracker.graph })(request)
  }
  if (request.method == 'GET' && (path == '/traces' || path == '/trace')) {
    let count = url.searchParams.get('limit')
    let n = count == null ? (path == '/traces' ? 50 : 100) : Number(count)
    let cursor = url.searchParams.get('after') ?? undefined
    if (
      !Number.isSafeInteger(n) || n < 1 || n > 100 ||
      (cursor != null && !uuid.test(cursor))
    ) {
      return json(
        { error: 'limit must be 1..100 and after a global eid' },
        400,
      )
    }
    if (path == '/traces') {
      let app = url.searchParams.get('app') ?? undefined
      if (app != null && !uuid.test(app)) {
        return json({ error: 'app must be a global eid' }, 400)
      }
      return json(await tracker.traces(app, n, cursor))
    }
    let eid = url.searchParams.get('eid')
    if (!eid || !uuid.test(eid)) {
      return json({ error: 'trace global eid required' }, 400)
    }
    let found = await tracker.trace(eid, n, cursor)
    return found ? json(found) : json({ error: 'trace not found' }, 404)
  }
  if (request.method == 'GET' && path == '/bugs') {
    let params = url.searchParams
    if (params.get('app') == '') params.delete('app')
    let n = Number(params.get('limit') ?? 50)
    if (!Number.isSafeInteger(n) || n < 1 || n > 100) {
      return json({ error: 'limit must be 1..100' }, 400)
    }
    for (let key of ['app', 'after']) {
      if (params.has(key) && !minted(params.get(key)!)) {
        return json({ error: `${key} must be a global eid` }, 400)
      }
    }
    if (params.has('bug') && !named(params.get('bug')!)) {
      return json({ error: 'bug must be a global eid or its handle' }, 400)
    }
    // A reader that polls sends the tag it read: nothing it could read has
    // moved while the tag stands, so it is told so without a row read. The
    // tag is taken before the read, so a write during it leaves the answer's
    // tag behind and the next poll reads again. Tags compare weakly, as
    // If-None-Match's do: Cloudflare marks the tag weak (`W/`) when it
    // compresses the answer.
    let tag = tracker.tag()
    let held = request.headers.get('if-none-match')?.split(',')
      .map((t) => t.trim().replace(/^W\//, ''))
    if (held?.includes(tag)) {
      return new Response(null, { status: 304, headers: { etag: tag } })
    }
    // A reader holding an older answer asks only which entities moved since
    // its tag (`since`), and reads those again by id; read in the same turn
    // as the tag, the moves are the ones it stands at. `moved: null` says the
    // store no longer knows, and the reader reads whole.
    if (params.has('since')) {
      let answer = json({ moved: tracker.since(params.get('since')!) ?? null })
      answer.headers.set('etag', tag)
      return answer
    }
    try {
      let answer = json(
        params.has('bug')
          ? await tracker.bug(
            params.get('bug')!,
            n,
            params.get('after') ?? undefined,
          )
          : await tracker.bugs(
            params.get('app') ?? undefined,
            params.get('query') ?? '.bug',
            n,
          ),
      )
      answer.headers.set('etag', tag)
      return answer
    } catch (error) {
      if (error instanceof CallError && error.code == 'bug') {
        return json({ error: 'bug not found' }, 404)
      }
      // A stopped tracker's wait is the object's to answer.
      if (status(error) < 500 && !stopped(error)) {
        return json({ error: String(error) }, 400)
      }
      throw error
    }
  }
  if (path == '/unseen') {
    return json(await tracker.unseen(url.searchParams.get('app') ?? undefined))
  }
  // Today's digest, now, to an address of the caller's: an admin's check of
  // the letter the morning brings.
  if (request.method == 'POST' && path == '/digest') {
    if (scope != platform || !access.admin || access.mark !== true) {
      return json({ error: 'tracker digest denied' }, 403)
    }
    let body = await request.json().catch(() => null) as
      | { to?: unknown }
      | null
    let to = body?.to
    if (typeof to != 'string' || !/^[^\s@]+@[^\s@]+$/.test(to)) {
      return json({ error: 'body must be JSON naming to: an address' }, 400)
    }
    await tracker.digest(to)
    return json({ ok: true })
  }
  // A failed effect run back to the pool once its fix is live, so the fix is
  // seen to work: a bug's settling, its frames, its letter. Or a run no one
  // owes any more dropped: a failed one, or one waiting for a handler the
  // tracker no longer declares. The same capability as a bug's mark.
  let act = path == '/retry' ? 'retry' : path == '/drop' ? 'drop' : undefined
  if (request.method == 'POST' && act) {
    if (access.mark !== true) {
      return json({ error: `tracker ${act} denied` }, 403)
    }
    let body = await request.json().catch(() => null) as
      | { of?: unknown }
      | null
    let of = body?.of
    if (typeof of != 'string' || !of || of.length > 200) {
      return json(
        { error: 'body must be JSON naming of: a handler or a run' },
        400,
      )
    }
    return act == 'retry'
      ? json({ retried: await tracker.retry(of) })
      : json({ dropped: await tracker.drop(of) })
  }
  // A space's reports of breaks the platform fixed, archived for the fix as
  // `bug_settle` archives them: for the reports its tags could not name. The
  // same capability as a bug's mark.
  if (request.method == 'POST' && path == '/settle') {
    if (access.mark !== true) {
      return json({ error: 'tracker settle denied' }, 403)
    }
    let body = await request.json().catch(() => null) as
      | { eids?: unknown; reason?: unknown }
      | null
    let { eids, reason } = body ?? {}
    if (
      !Array.isArray(eids) || !eids.length || eids.length > 100 ||
      eids.some((eid) => typeof eid != 'string' || !minted(eid)) ||
      typeof reason != 'string' || !reason || reason.length > 4000
    ) {
      return json(
        {
          error:
            'body must be JSON with up to 100 occurrence eids and a reason',
        },
        400,
      )
    }
    return json({ settled: await tracker.settle(eids, reason) })
  }
  // Stored rows put through capture's redaction again: for rows captured
  // before it withheld a credential. The same capability as a bug's mark.
  if (request.method == 'POST' && path == '/scrub') {
    if (access.mark !== true) {
      return json({ error: 'tracker scrub denied' }, 403)
    }
    let body = await request.json().catch(() => null) as
      | { eids?: unknown }
      | null
    let eids = body?.eids
    if (
      !Array.isArray(eids) || !eids.length || eids.length > 100 ||
      eids.some((eid) => typeof eid != 'string' || !minted(eid))
    ) {
      return json({ error: 'body must be JSON with up to 100 eids' }, 400)
    }
    return json({ scrubbed: await tracker.scrub(eids) })
  }
  if (marking(request)) {
    let name = marks[path as keyof typeof marks]
    if (access.mark !== true) {
      return json({ error: 'tracker bug marks denied' }, 403)
    }
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return json({ error: 'body must be JSON naming the bug' }, 400)
    }
    // A fixer's mark names its task, a short name; a resolution says why, a
    // few sentences each, and an archival its reason. Neither is a body of text.
    let said: Record<string, number | 'boolean'> = name == 'taken'
      ? { task: 100 }
      : name == 'resolved'
      ? {
        broke: 2000,
        cause: 2000,
        since: 64,
        fix: 64,
        live: 64,
        recur: 2000,
        settle: 'boolean',
      }
      : name == 'fix_attempt'
      ? { session: 36, outcome: 20, commits: 6600 }
      : name == 'archived'
      ? { reason: 2000 }
      : {}
    let wrong = refusal(body, said)
    if (wrong) return json({ error: wrong }, 400)
    // What refusal admits: the bug and the fields declared above.
    let { bug, ...rest } = body as
      & { bug: string }
      & Record<string, string | boolean>
    if (
      name == 'fix_attempt' && (
        typeof rest.session != 'string' || !uuid.test(rest.session) ||
        !['unresolved', 'failed', 'stopped', 'resolved', 'archived'].includes(
          String(rest.outcome),
        ) ||
        typeof rest.commits != 'string' || rest.commits &&
          !rest.commits.split(',').every((sha) =>
            /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)
          )
      )
    ) {
      return json({
        error: 'fix attempt requires a session, outcome and full commit SHAs',
      }, 400)
    }
    try {
      await tracker.mark(bug, name, rest)
    } catch (error) {
      if (error instanceof CallError && error.code == 'bug') {
        return json({ error: 'bug not found' }, 404)
      }
      // An unexplained resolution is the caller's to fix, and says so.
      if (status(error) < 500 && !stopped(error)) {
        return json({ error: String(error) }, 400)
      }
      throw error
    }
    return json({ ok: true })
  }
  return json({ error: 'tracker route not found' }, 404)
}

/** What is wrong with a mark's body, naming the field and what it accepts. */
function refusal(
  // deno-lint-ignore no-explicit-any
  body: any,
  said: Record<string, number | 'boolean'>,
) {
  if (!body || typeof body != 'object' || Array.isArray(body)) {
    return 'body must be an object naming the bug'
  }
  let fields = ['bug', ...Object.keys(said)].join(', ')
  let stray = Object.keys(body).find((key) => key != 'bug' && !(key in said))
  if (stray) return `${stray} is not a field here; it takes ${fields}`
  if (typeof body.bug != 'string' || !named(body.bug)) {
    return 'bug global eid or handle required'
  }
  for (let [key, most] of Object.entries(said)) {
    let value = body[key]
    if (most == 'boolean') {
      if (value !== undefined && typeof value != 'boolean') {
        return `${key} must be a boolean`
      }
      continue
    }
    if (value == undefined) continue
    if (typeof value != 'string') return `${key} must be a string`
    if (value.length > most) {
      return `${key} is ${value.length} characters; it takes at most ${most}`
    }
    if (SHAS.has(key) && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) {
      return `${key} takes a commit's full sha, 40 or 64 hex characters; ` +
        `${value} is not one`
    }
  }
}

// A resolution's commits, which the tracker keeps by their full shas: it has
// no checkout to read a short one in (bug_resolve reads it on the box).
let SHAS = new Set(['since', 'fix'])
