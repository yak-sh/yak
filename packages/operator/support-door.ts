/**
 * Shep's door to the support threads (@yaks/feedback/support): the recent threads,
 * narrowed to those still open, by words or by whose they are, one thread whole, and an answer in it. Only an owner of the
 * platform's own space is answered, the seat every platform act answers to
 * (comp.ts), and an answer is written as that person through their verified
 * instrument, never as anyone the request names.
 *
 * @module
 */
import { screenshot } from '@yaks/feedback/page'
import { r2RawObjects } from '@yaks/platform/bucket'
import { vouched } from '@yaks/platform/caller'
import {
  context,
  messageIn,
  placed,
  type Thread,
  transcript,
} from '@yaks/feedback/thread'
import { placesOf } from '@yaks/directory/commit-place'
import {
  answerAfter,
  appAddress,
  earlier,
  link,
  listed,
  markFor,
  read,
  reportedApp,
} from '@yaks/feedback/support'
import type { Directory } from '@yaks/platform/directory-client'
import type { Host } from '@yaks/platform/host'
import type { Role } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import type { Meta } from '@yaks/store/meta'

/** Where the door stands. */
export let PATH = '/api/support'

/** What the door reads of a host's settings. */
export type SupportEnv = Host & Parameters<typeof placesOf>[0] & {
  BLOBS: Parameters<typeof r2RawObjects>[0]
}

/** What a host lends the door. */
export type SupportHost<E> = {
  directory: (env: E) => Directory
  /** the directory's store, which keeps the threads */
  meta: (env: E) => Meta
  /** who asks as the platform's admin, by session or token */
  adminWho: (
    env: E,
    req: Request,
    roleOf: (person: string) => Promise<Role | null>,
  ) => Promise<Who>
}

let no = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

// A thread as Shep reads it: everything the store holds about it, and
// the same as words, each message with the id an answer names in reply_to.
let whole = (t: Thread, env: SupportEnv, address?: string) => ({
  ...t,
  ...address ? { appAddress: address } : {},
  link: link(env, t.eid),
  text: `${context(t, address)}\n\n${transcript(t, null, true)}`,
})

let reader = (dir: Directory, env: SupportEnv) => {
  let addresses = new Map<string, ReturnType<typeof reportedApp>>()
  return async (t: Thread) => {
    if (!t.app) return whole(t, env)
    let at = addresses.get(t.app)
    if (!at) addresses.set(t.app, at = reportedApp(dir, t.app))
    let app = await at
    return whole(t, env, app ? appAddress(app.space, app.app) : undefined)
  }
}

// One thread whole with who its person is, by name and address, and whether
// they are nobody's (@yaks/platform/bots `testIs`), so a conversation copied
// to the platform's owner names them, and one of a test account is not copied
// (@yaks/admin support-copy.ts). Each commit it was answered with says whether
// it is on main and live, so an answer is checked by whoever gave it.
let shown = async (
  env: SupportEnv,
  dir: Directory,
  show: (t: Thread) => Promise<object>,
  t: Thread,
) => ({
  ...await show(await placed(t, placesOf(env))),
  who: t.person
    ? {
      name: await dir.nameAt(t.person),
      email: await dir.emailAt(t.person),
      phone: await dir.phoneAt(t.person),
      test: await dir.tested(t.person),
    }
    : null,
})

/** The door, over what a host lends. */
export let supportThreads = <E extends SupportEnv>(
  host: SupportHost<E>,
): (req: Request, env: E) => Promise<Response> =>
async (req: Request, env: E): Promise<Response> => {
  if (req.method != 'GET' && req.method != 'POST') {
    return no(405, 'method_not_allowed', 'get a thread, or post an answer')
  }
  let form = req.method == 'POST' ? await req.formData() : null
  let said = (key: string) => {
    let v = form ? form.get(key) : new URL(req.url).searchParams.get(key)
    return typeof v == 'string' && v.trim() ? v.trim() : null
  }
  let dir = host.directory(env)
  let platform = await dir.platform()
  if (!platform) {
    return no(503, 'no_platform', 'the directory has not seeded yet')
  }
  let who = await host.adminWho(
    env,
    req,
    (person) => dir.role(platform, person),
  )
  if (who.role != 'owner') {
    return no(
      403,
      'not_owner',
      `support threads are answered by an owner of ${platform.slug}`,
    )
  }
  let store = host.meta(env)
  let show = reader(dir, env)
  let eid = said('thread')
  if (!eid) {
    if (form) return no(400, 'no_thread', 'name the thread to answer')
    // Whose threads, by the email they signed in with: someone the platform
    // has never met opened none.
    let email = said('person')
    let person = email ? await dir.personAt(email) : null
    let threads = email && !person ? [] : await listed(store, {
      open: said('open') == 'true',
      words: said('words'),
      person,
    })
    let messages = threads.flatMap((t) => t.messages)
    if (!threads.length) return Response.json({ threads: [] })
    let checked = await placed({ ...threads[0], messages }, placesOf(env))
    let byId = new Map(checked.messages.map((m) => [m.eid, m]))
    return Response.json({
      threads: await Promise.all(
        threads.map((t) =>
          show({ ...t, messages: t.messages.map((m) => byId.get(m.eid) ?? m) })
        ),
      ),
    })
  }
  let t = await read(store, eid)
  if (!t) return no(404, 'no_thread', `no thread ${eid}`)
  if (!form && said('screenshot')) {
    return screenshot(t.page?.screenshot, r2RawObjects(env.BLOBS))
  }
  // A reader who may answer next gets what they should have read first: the
  // thread's mark, and what support already told the space an agent wrote from.
  if (!form) {
    let [thread, told] = await Promise.all([
      shown(env, dir, show, t),
      earlier(store, t),
    ])
    return Response.json({ ...thread, seen: markFor(t), earlier: told })
  }
  let named = said('reply_to')
  let reply_to = named && messageIn(t, named)?.eid
  if (named && !reply_to) {
    return no(400, 'no_message', `no message ${named} in ${eid}`)
  }
  let words = said('text') ?? '', fix = said('fix')
  let complete = said('complete') == 'true'
  if (!words && !fix && !complete) {
    return no(400, 'nothing', 'give text, a fix or complete')
  }
  let review = await answerAfter(
    store,
    t,
    {
      words,
      reply_to,
      // What the box's graph holds of the fix, which this store cannot read:
      // a commit's message, or another entity's title (@yaks/feedback/support `Fixing`).
      fix: fix
        ? { eid: fix, message: said('fix_message'), title: said('fix_title') }
        : null,
      complete,
    },
    said('seen'),
    vouched({
      person: who.person,
      role: 'owner',
      ...who.via ? { via: who.via } : {},
    }),
  )
  if (review) return Response.json({ review })
  return Response.json(
    await shown(env, dir, show, (await read(store, t.eid))!),
  )
}
