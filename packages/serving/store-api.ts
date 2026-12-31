// An app's store API: its rows read and written, who is asking, its uploads,
// its page reports and its trash, as the person the page belongs to.
import {
  type Answer,
  apiAsk,
  type Asked,
  flooding,
  formFile,
  invitedHere,
  judged,
  readOr,
  redirect,
  rejection,
  senders,
} from './api-answers.ts'
import { type AppUploads, type UploadEnv } from './app-uploads.ts'
import {
  firstImport,
  poured,
  readBody,
  refuse as refusedOptions,
  whoDoor,
  writeBytes,
  writeOptions,
} from '@yaks/api'
import { IDEMPOTENCY } from '@yaks/api/headers'
import { Pending } from '@yaks/api/log'
import { sourceParam } from '@yaks/blob/blob-images'
import { uploadRefusal } from '@yaks/blob/uploads'
import { type Door } from '@yaks/durable-object/door'
import { type Bundle } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { mint, minted as generated } from '@yaks/graph/identity'
import { edits, mode } from '@yaks/member'
import { appReads, writer } from '@yaks/member/app-authority'
import {
  passCookie,
  passesHeld,
  passLink,
  passRows,
  passToken,
  type Rows,
  type Standing,
  standings,
  uploadedWith,
} from '@yaks/member/pass-links'
import { vouched, type Who } from '@yaks/platform/caller'
import { type Directory } from '@yaks/platform/directory-client'
import { type App, type Role, type Space } from '@yaks/platform/directory-types'
import { type Host } from '@yaks/platform/host'
import { instrumentEid } from '@yaks/platform/instrument'
import { listed, type Row } from '@yaks/platform/listing'
import { bearing } from '@yaks/platform/routes'
import { bundles, whole } from '@yaks/query'
import { carrying } from './answers.ts'
import { namedClient, platformFile } from './app-pages.ts'
import { blobImageSource } from './app-uploads.ts'
import { CLIENT, NAMED_CLIENT } from './kept.ts'
import { appSignIn } from './page-corner.ts'
import { ACROSS } from '@yaks/store/door'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { batched, lineOf, receipt, resend } from '@yaks/store/page-wire'
import { OWNED, writeOwnerRefusal } from '@yaks/store/write-owner'
import { MOVED } from '@yaks/sync'
import { SOCKET_ATTEMPT, socketAttempt } from '@yaks/trace/browser'
import type { Breaks, Watched } from '@yaks/tracker/app-breaks'
import { mistaken } from '@yaks/tracker/mistake'
import { json } from '@yaks/tracker/refused'
import { door as reportDoor } from '@yaks/tracker/report'
import { reportAudience } from '@yaks/tracker/report-audience'
import { tellBorn } from '@yaks/visits/visit-serving'
import { onSample, unborn, type Visit } from '@yaks/visits/visits'
import { BINARY } from '@yaks/vocab/wire'
import { noStore } from '@yaks/workerd/cache'
import { caught } from '@yaks/workerd/defects'
import { type Clock } from '@yaks/workerd/timing'

/** The deployment an app's store API answers in. */
export type StoreApiEnv = UploadEnv & Host & Watched & {
  ASSETS: { fetch(req: Request): Promise<Response> }
  SESSION_SECRET?: string
}

/** What only the host answering an app's store API can do. */
export type StoreApiHost<E extends StoreApiEnv> =
  & Pick<AppUploads<E>, 'belowFloor' | 'blobDoor'>
  & Pick<Breaks<E, Space, App, Who>, 'noted' | 'serving'>
  & {
    /** The door to an app's store. */
    store: (env: E, space: Space, app: App) => Door
    /** What to call the writer, for the store to keep beside their rows. */
    named: (env: E, who: Who, app?: App) => Promise<Record<string, string>>
    /** Why the space has no room for `bytes` more, or ''. */
    full: (env: E, space: Space, bytes: number) => Promise<string>
    /** The words a page of an older release speaks. */
    pageSpeaks: (
      env: E,
      req: Request,
      dir: Directory,
      space: Space,
      app: App,
    ) => Promise<Record<string, string>>
    lineAnswer: Answer<E>
    queryFriends: (
      dir: Directory,
      app: App,
      person: string | null,
      line: string,
      env?: Host,
    ) => Promise<Response | undefined>
    inviteFriend: (
      env: E,
      dir: Directory,
      space: Space,
      app: App,
      who: Who,
      bundles: Bundle[],
      check: boolean,
    ) => Promise<Bundle[] | undefined>
    /** The role joining gives someone the app's own rows list. */
    joinable: (
      env: E,
      dir: Directory,
      space: Space,
      app: App,
      who: Who,
    ) => Promise<Role | null>
    join: (
      env: E,
      dir: Directory,
      space: Space,
      app: App,
      person: string,
      role: Role,
    ) => Promise<unknown>
    /** The refusal of a file sent to one of the app's forms, or null. */
    formUpload: (req: Request, store: Door) => Promise<Response | null>
    repairStatus: (
      env: E,
      space: Space,
      who: Who,
      app: string,
      report: { reportKey: string; index: number },
    ) => Promise<Map<string, string>>
  }

/** An app's store API, as {@link storeApis} answers it. */
export type StoreApi<E> = {
  appRows: (env: E, space: Space, app: App) => Rows
  queried: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    line: string,
    live?: boolean,
    headers?: Record<string, string>,
    signal?: AbortSignal,
  ) => Promise<unknown>
  queryStore: (
    ask: Asked<E>,
    dir: Directory,
    c: Clock,
    friendPage: boolean,
  ) => Promise<Response>
  storeApi: (
    req: Request,
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    path: string,
    who: Who,
    c: Clock,
    mount: string,
    friendPage?: boolean,
    visitor?: Request,
    first?: FirstWrite,
  ) => Promise<Response>
}

/** Gives a visitor's first write a store of its own, or null when none is left. */
export type FirstWrite = (req: Request) => Promise<Visit | null>

// What a browser is told when every pass it holds has uploaded all it may.
let PASS_USED = 'This link has added all the files it may. ' +
  'Ask whoever shared it for a new one.'

/** An app's store API, answered with what `host` lends. */
export let storeApis = <E extends StoreApiEnv>(
  host: StoreApiHost<E>,
): StoreApi<E> => {
  // What the page's own code got wrong, as the store refused it: a break in the
  // app, filed here at its door because the page may catch the refusal. The page
  // still hears the refusal as it always has. It names the release the page
  // ran, which client.js sends (mistake.ts).
  let mistake = async (
    req: Request,
    env: E,
    space: Space,
    app: App,
    e: unknown,
    entrypoint: 'query' | 'apply',
  ) => {
    try {
      let reportKey: string | undefined
      await mistaken(req, e, entrypoint, {
        note: (report) => {
          reportKey = mint()
          return host.noted(report, {
            env,
            space,
            app,
            request: req,
            entrypoint,
            reportKey,
            index: 0,
          })
        },
      })
      return reportKey
    } catch (why) {
      caught(why, {
        request: `report ${entrypoint} failure`,
        space: space.slug,
        app: app.slug,
      })
    }
  }

  // An app's own rows, read as the platform: what a pass says, and how many
  // files a browser uploaded with one (@yaks/member/pass-links).
  let appRows = (env: E, space: Space, app: App): Rows => (q) =>
    metaOf(host.store(env, space, app)).query(q, { trusted: true })

  // What this browser may still do with each pass it holds: its uploads left,
  // counted by the files it uploaded with each (`attachment{pass}`, its
  // instrument). A browser with no instrument has nothing to count by, so it
  // uploads nothing.
  let passStandings = async (
    env: E,
    space: Space,
    app: App,
    who: Who,
  ): Promise<Standing[]> => {
    if (!who.passes?.length) return []
    let read = appRows(env, space, app)
    let via = who.via ? instrumentEid(who.via) : null
    return standings(
      await passRows(read, who.passes),
      who.passes,
      async (pass, most) =>
        via ? (await read(uploadedWith(pass, via, most))).length : most,
      Date.now(),
    )
  }

  let pageVouch = async (
    { req, env, space, app, who }: Asked<E>,
    dir: Directory,
    c: Clock,
    lenses: boolean,
  ) => {
    let headers = vouched(who)
    if (lenses && app.lenses) {
      try {
        Object.assign(
          headers,
          await c.time(
            'speaks',
            () => host.pageSpeaks(env, req, dir, space, app),
          ),
        )
      } catch (e) {
        return rejection(e, {
          request: 'page vocabulary',
          space: space.slug,
          app: app.slug,
        })
      }
    }
    return headers
  }

  /** A page's query of its app's store, as `who` with `headers` beside. The
   * page wrote `line` whole, so it is read as written. */
  let queried = async (
    env: E,
    space: Space,
    app: App,
    who: Who,
    line: string,
    live = false,
    headers: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<unknown> => {
    let rows = await metaOf(host.store(env, space, app), {
      ...vouched(who),
      ...headers,
      [ACROSS]: '1',
    }).query(whole(line), { live, listing: true, names: true, signal })
    if (!Array.isArray(rows)) return rows
    let parts = bundles(line)
    return parts.length == 1
      ? listed(rows as Row[], line)
      : (rows as unknown[]).map((one, i) =>
        Array.isArray(one) ? listed(one as Row[], parts[i]) : one
      )
  }

  let queryStore = async (
    ask: Asked<E>,
    dir: Directory,
    c: Clock,
    friendPage: boolean,
  ) => {
    let { req, env, space, app, who } = ask
    let headers = await pageVouch(ask, dir, c, true)
    if (headers instanceof Response) return headers
    if (!appReads(app.access, who)) return ask.refuse('not_a_reader')
    // The page writes its filter as the query string itself, or escaped once
    // as `?q=`, and either way in the page's grammar (`id=`, `limit=`), which
    // @yaks/store/page-wire `lineOf` turns into the Store's line. The ask
    // then carries the listing's own screen (listing.ts `asking`), so what a
    // count counts is what a list lists.
    let line: string | null = null
    try {
      let url = new URL(req.url)
      line = lineOf(url)
      if (line == null) throw new Refused('/query needs a query: ?q=…')
      let friends = await host.queryFriends(
        dir,
        app,
        friendPage ? who.person : null,
        line,
        env,
      )
      if (friends) return friends
      let live = url.searchParams.get('live') == '1'
      if (noStore(req)) headers['cache-control'] = 'no-store'
      return Response.json(
        await queried(env, space, app, who, line, live, headers, req.signal),
      )
    } catch (e) {
      if (req.signal.aborted && e === req.signal.reason) throw e
      // A missing query is a request error at this door. Once a line is
      // present, the Store can identify a query that fails against the app.
      let key = line != null && await mistake(req, env, space, app, e, 'query')
      let { queryRefusal } = await import('@yaks/store/query-refusal')
      let answer = rejection(
        e,
        { request: 'GET /api/query', space: space.slug, app: app.slug },
        (await queryRefusal(e, line ?? '', `${space.slug}/${app.slug}`, true))
          ?.message,
      )
      return judged(answer, key)
    }
  }

  // The graph and its uploaded files use the store and standing of the visit.
  let storeApi = async (
    req: Request,
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    path: string,
    who: Who,
    c: Clock,
    mount: string,
    friendPage = false,
    visitor = req,
    first?: FirstWrite,
  ) => {
    // The store client and its named modules come from the platform's assets.
    if (path == '/client.js') return platformFile(req, env, '/_client.js')
    if (path == '/operator-chat.js') {
      return platformFile(req, env, '/_operator-chat.js')
    }
    if (path == '/embedded-payment.js') {
      return platformFile(req, env, '/_embedded-payment.js')
    }
    if (NAMED_CLIENT.test(path)) return namedClient(req, env, path)
    if (CLIENT.includes(path)) return platformFile(req, env, path)
    let ask = apiAsk(req, env, dir, space, app, path, who)
    if (path == '/query') return queryStore(ask, dir, c, friendPage)
    if (path == '/line') return (await host.lineAnswer(ask))!
    let { refuse: refused } = ask
    let store = host.store(env, space, app)
    // What the page (or the browser itself) says broke, filed as the app's
    // (@yaks/tracker/report `door`). A no somebody answered on purpose is not a
    // break, whoever answered it: the platform's own doors, or the app's worker
    // relaying an outside service's refusal (@yaks/tracker/report `meant` is
    // the rule). A break whose page named no version ran the one serving, read past
    // the directory's cache. Automated reports are counted apart from bugs.
    if (path == '/report') {
      // A beacon cannot send headers, so it carries its key in the URL.
      let key = new URL(req.url).searchParams.get('repair')
      let reportKey = key && generated(key)
        ? key
        : req.headers.get(IDEMPOTENCY) || undefined
      if (key && req.method == 'GET') {
        if (
          !reportKey || !who.person || !who.role || who.guest ||
          !appReads(app.access, who)
        ) {
          return refused('not_a_reader')
        }
        let { FIXED } = await import('@yaks/tracker/app-recovery')
        let found = await host.repairStatus(env, space, who, app.eid, {
          reportKey,
          index: 0,
        })
        let message = found.get(app.eid)
        return Response.json({ message, fixed: message == FIXED }, {
          headers: { 'cache-control': 'private, no-store' },
        })
      }
      return reportDoor({
        ...reportAudience(visitor, 'app', senders),
        flooding: () => flooding(space, app),
        serving: () => host.serving(env, space, app),
        file: (broke, index) =>
          host.noted(broke, {
            env,
            space,
            app,
            request: req,
            reportKey,
            index,
          }),
      })(req)
    }
    let headers = await pageVouch(
      first ? { ...ask, who: { ...who, role: 'editor' } } : ask,
      dir,
      c,
      ['/apply', '/ws', '/vocab', '/vocab.json'].includes(path),
    )
    if (headers instanceof Response) return headers
    let mayRead = appReads(app.access, who)
    let mayPost = edits(mode(app.access), who.role)
    // A pass writes the rows it names, which the store holds it to, and
    // uploads by its own count.
    let mayApply = mayPost || !!who.passWrites
    // Who is looking, before the first write (T-32679), as @yaks/api's `/who`
    // answers it: the actor the store signs this caller's writes as, and beside
    // it their standing here. A page could only learn this from a refusal,
    // which is too late twice over: on an `open` app a signed-out write has no
    // `created.by`, so the page must ask a guest their name and nothing said
    // so; on a `public` one the sign-in bounce arrives after the guest typed,
    // and their work goes with them (C-32675 items 5 and 6). `person` is null
    // signed out, `name` is what to call them (never an address — T-32654),
    // `reads`/`writes` are this app's own access answered for this caller, and
    // `signIn` is where a signed-out visitor signs in, holding this page as its
    // return address — null once they are in. `invited` is what a refusal would
    // tell a signed-in friend the owner let in (WAITING): their way through is
    // the click in the letter, so the page can say so before they type rather
    // than offer them nothing (T-124071). `visit` is null unless this is a
    // stranger served the app from its sample or a store of their own
    // (visit.ts), when `kept` says whether that store is an app of theirs yet:
    // an app can word its own prompt to keep what they made, beside the
    // platform's bar. Answered to anyone: a stranger learning they must sign in
    // is the point. `/me` is the same door by the name shipped pages ask it by
    // (@yaks/store/client.js `me()` before it asked `who`, and store.md's).
    if (path == '/who' || path == '/me') {
      return await whoDoor({
        authenticate: () => writer(new Request(req.url, { headers })),
        standing: async () => {
          let person = who.person
          // Asked together, so they travel as one trip (directory-copy.ts
          // `gathered`): each in turn was a round trip of the page's first
          // wait.
          let [name, invited, join, passes] = await Promise.all([
            who.title !== undefined
              ? who.title
              : person
              ? dir.nameAt(person)
              : null,
            invitedHere(dir, space, app, person, mayRead, mayPost),
            // The role pressing Join gives them, where the app's own rows list
            // them and it is more than they hold (join.ts), else null.
            host.joinable(env, dir, space, app, who),
            // Each pass this browser holds that works, and its uploads left
            // (@yaks/member/pass-links).
            passStandings(env, space, app, who),
          ])
          return {
            person,
            name,
            role: who.role,
            roles: who.roles ?? (who.role ? [who.role] : []),
            reads: mayRead,
            // A stranger reading the sample writes, and their first write gives
            // them a store of their own (visit.ts).
            writes: mayApply || onSample(app),
            writeOwner: true,
            signIn: person ? null : appSignIn(req, env, app, true),
            invited,
            join,
            visit: who.visit ?? null,
            passes,
          }
        },
      })(req)
    }
    // Joining an app whose own rows list them (join.ts): signed in, and the
    // rows asked again here rather than taken from the page that offered it.
    // A browser's form lands back on the app; anything else hears the role.
    if (path == '/join') {
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      if (!who.person) return await refused('not_a_reader')
      let role = await host.joinable(env, dir, space, app, who)
      if (!role) return json(403, 'not_listed')
      await host.join(
        env,
        dir,
        space,
        app,
        who.person,
        role,
      )
      return req.headers.get('accept')?.includes('text/html')
        ? redirect(mount, 303)
        : Response.json({ joined: role })
    }
    if (path == '/graph') {
      if (!mayRead) return refused('not_a_reader')
      let r = await store.consume(
        '/graph',
        readOr((res) => res.json() as Promise<Record<string, unknown>>),
        {},
        headers,
      )
      if ('failed' in r) return r.failed
      return Response.json({ ...r.read, person: who.person, role: who.role })
    }
    // The app's trash, its editors' to read, restore from, and erase from for
    // good (@yaks/store/graph-trash).
    if (
      path == '/trash' || path == '/trash/restore' || path == '/trash/erase'
    ) {
      if (!who.person || !['owner', 'editor'].includes(who.role ?? '')) {
        return refused('not_a_writer')
      }
      let read = path == '/trash'
      if (req.method != (read ? 'GET' : 'POST')) {
        return json(405, 'method_not_allowed')
      }
      return store(
        path + new URL(req.url).search,
        read ? {} : {
          method: 'POST',
          body: req.body,
        },
        headers,
      )
    }
    // A pass's link (@yaks/member/pass-links), for whoever hands passes out: the
    // app's owners and editors, as its `pass` floor says. `page` is where the
    // link lands, relative to the app's root.
    // A browser drops a pass it holds with DELETE, so a shared computer keeps
    // no guest's way in.
    let passing = /^\/pass\/([\w-]+)$/.exec(path)
    if (passing && req.method == 'DELETE') {
      if (!env.SESSION_SECRET) return json(503, 'no_secret')
      let held = await passesHeld(req, env.SESSION_SECRET, app.eid)
      let kept = held.filter((p) => p != passing![1])
      return Response.json({ ok: true }, {
        headers: {
          'set-cookie': passCookie(
            await passToken(env.SESSION_SECRET, app.eid, kept),
            mount,
          ),
        },
      })
    }
    if (passing) {
      if (req.method != 'GET') return json(405, 'method_not_allowed')
      if (!who.person || !['owner', 'editor'].includes(who.role ?? '')) {
        return refused('not_a_writer')
      }
      if (!env.SESSION_SECRET) return json(503, 'no_secret')
      let [row] = await passRows(appRows(env, space, app), [passing[1]])
      if (!row) return json(404, 'no_pass', 'No pass has that id.')
      let pass = row.pass as { from?: string; until?: string }
      return Response.json({
        link: await passLink(
          env.SESSION_SECRET,
          app.eid,
          new URL(mount, req.url).href,
          row.entity.eid,
          new URL(req.url).searchParams.get('page') ?? '',
        ),
        from: pass.from ?? null,
        until: pass.until ?? null,
      })
    }
    // The vocabulary a page's local graph loads: this store's words and the
    // borrowed words its own manifest uses, from their component homes, as
    // documents (`vocab.json`) or with the keywords they are written in.
    if (path == '/vocab') {
      if (req.method != 'GET') return json(405, 'method_not_allowed')
      if (!mayRead) return refused('not_a_reader')
      return store('/api/vocab', {}, { ...headers, [ACROSS]: '1' })
    }
    if (path == '/vocab.json') {
      if (!mayRead) return refused('not_a_reader')
      return store('/vocab.json', {}, { ...headers, [ACROSS]: '1' })
    }
    // A page listens to its store, which answers a watch of another app's word
    // across that word's home, told by the home of each commit (graph.ts
    // `#lending`). The handshake is a read, and writes use /apply.
    if (path == '/ws') {
      if (req.headers.get('upgrade') != 'websocket') {
        return json(426, 'expected_websocket')
      }
      if (!mayRead) return refused('not_a_reader')
      let attempt = socketAttempt(new URL(req.url))
      return store(
        attempt ? `/ws?${SOCKET_ATTEMPT}=${attempt}` : '/ws',
        req,
        headers,
        { readOnly: true },
      )
    }
    if (path == '/choose') {
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      // An open visitor can edit game rows, not pick the account's generated
      // media. This is the same editor-only door the connector offers.
      if (!who.person || !['owner', 'editor'].includes(who.role ?? '')) {
        return refused()
      }
      let body = await req.json() as { output?: unknown }
      if (typeof body.output != 'string') return json(400, 'output_required')
      try {
        let { callStored } = await import('@yaks/store/store-roster')
        let [answer] = await callStored(
          store,
          'builder_choose',
          { output: body.output },
          who,
          { title: await host.named(env, who) },
        )
        return Response.json({
          output: (answer.content as { body: string }).body,
        })
      } catch (e) {
        return rejection(e, {
          request: 'POST /api/choose',
          space: space.slug,
          app: app.slug,
        })
      }
    }
    if (path == '/apply') {
      let check: boolean
      try {
        check = writeOptions(req, [OWNED]).check
      } catch (e) {
        return refusedOptions(e)
      }
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      let changed = writeOwnerRefusal(req, who.person)
      if (changed) return changed
      if (!first && !mayApply && (!mayRead || !who.person || !friendPage)) {
        return refused()
      }
      let type = req.headers.get('content-type')?.split(';')[0].trim()
      let write = async (
        send: (target: typeof store, check: boolean) => Promise<Response>,
      ) => {
        if (!first) return send(store, check)
        // The sample only rehearses the write. In particular, a caller's own
        // dry run never starts a visitor store or claims a birth slot.
        let checked = await send(store, true)
        if (check || !checked.ok) return checked
        await checked.body?.cancel()
        return commit((target) => send(target, false))
      }
      let commit = async (
        send: (target: typeof store) => Promise<Response>,
      ) => {
        let own = await first!(req)
        if (!own) return unborn(req, env, app.eid)
        let target = host.store(env, space, {
          ...app,
          store: own.store,
          blobs: own.blobs,
        })
        let answer = await send(target)
        if (answer.ok && !bearing(req)) {
          tellBorn(visitor, who.via!, app.eid)
          answer = new Response(answer.body, answer)
          answer.headers.set(MOVED, '1')
        }
        return answer
      }
      if (poured(req)) {
        if (!mayApply && !first) return refused()
        let length = Number(req.headers.get('content-length'))
        let stopped = await host.full(
          env,
          space,
          Number.isSafeInteger(length) && length > 0 ? length : 0,
        )
        if (stopped) return json(413, 'space_full', stopped)
        let author = { ...headers, ...await host.named(env, who, app) }
        let send = (
          target: typeof store,
          checking: boolean,
          body: typeof req.body,
        ) =>
          target(`/apply${checking ? '?check=1' : ''}`, {
            method: 'POST',
            body,
            headers: { 'content-type': 'application/x-ndjson' },
          }, author)
        return first && !check
          ? firstImport(
            req,
            (body) => send(store, true, body),
            (body) => commit((target) => send(target, false, body)),
          )
          : send(store, check, req.body)
      }
      if (type == BINARY) {
        if (!mayApply && !first) return refused()
        let bytes = await writeBytes(req).catch((error) => {
          if (error instanceof Refused) return refusedOptions(error)
          throw error
        })
        if (bytes instanceof Response) return bytes
        let stopped = await host.full(env, space, bytes.byteLength)
        if (stopped) return json(413, 'space_full', stopped)
        let title = await host.named(env, who, app)
        return write((target, checking) =>
          target(`/apply${checking ? '?check=1' : ''}`, {
            method: 'POST',
            body: bytes,
            headers: { 'content-type': BINARY },
          }, {
            ...headers,
            ...(!first || !checking ? resend(req) : {}),
            ...title,
          })
        )
      }
      // A page that sends the write again after a 202 names it, and the store
      // answers the resend as it answered the first (@yaks/api/log `first`) rather
      // than keeping a second copy that its guards refuse once the first lands.
      // Each wire in, the same wire out (@yaks/store/page-wire): the page's
      // envelope is answered `{ok, aliases, bundles}`, and the Store's bare
      // array, which a page keeping its own copy sends, is answered with the
      // batch as applied.
      let sent: unknown
      try {
        let raw = await readBody(req)
        let stopped = await host.full(env, space, raw.length)
        if (stopped) return json(413, 'space_full', stopped)
        let bundles
        try {
          sent = JSON.parse(raw)
          bundles = batched(sent)
        } catch (e) {
          if (!mayApply && !first) return refused()
          throw e
        }
        let invited = !first && mayRead && friendPage &&
          await host.inviteFriend(env, dir, space, app, who, bundles, check)
        if (invited) return Response.json(receipt(sent, invited))
        if (!mayApply && !first) return refused()
        let title = await host.named(env, who, app)
        return await write(async (target, checking) => {
          let applied = await metaOf(target).apply(bundles, {
            ...headers,
            ...title,
            ...(!first || !checking ? resend(req) : {}),
            [ACROSS]: '1',
          }, { check: checking })
          return Response.json(receipt(sent, applied))
        })
      } catch (e) {
        // Kept by the store's write log (@yaks/api/log): the page's edit is safe
        // and lands when the app recovers, so it is not told it failed. Nothing
        // is applied yet, so the Store's wire hears an empty batch.
        if (e instanceof Pending) {
          return Response.json(
            Array.isArray(sent) ? [] : {
              ok: true,
              pending: true,
              message: e.message,
              aliases: {},
              bundles: [],
            },
            { status: 202, headers: carrying(e) },
          )
        }
        // A write the store's words cannot keep is the page's code wrong about
        // its own vocabulary. Every other no here (a name somebody holds, a
        // bound the schema sets, access, a pace) was meant.
        let key = await mistake(req, env, space, app, e, 'apply')
        let answer = rejection(e, {
          request: 'POST /api/apply',
          space: space.slug,
          app: app.slug,
        })
        return judged(answer, key)
      }
    }
    // What a sandboxed page keeps in localStorage (installed.ts,
    // public/storage.js): the person's own keys in this app's store, never
    // graph rows, which the app's other readers could query. Anybody who may
    // read the app keeps their own; a visitor who is not signed in keeps
    // theirs in the page alone.
    if (path == '/storage') {
      if (!who.person && !(app.shows && app.branch != null && who.via)) {
        return refused('not_a_reader')
      }
      if (!mayRead) return refused('not_a_reader')
      if (req.method != 'GET' && req.method != 'POST') {
        return json(405, 'method_not_allowed')
      }
      let body = req.method == 'POST'
        ? await readBody(req).catch((e) =>
          rejection(e, {
            request: 'POST /api/storage',
            space: space.slug,
            app: app.slug,
          })
        )
        : undefined
      if (body instanceof Response) return body
      return store('/storage', { method: req.method, body }, headers)
    }
    if (path == '/face/matches') {
      if (req.method != 'GET') return json(405, 'method_not_allowed')
      if (!mayRead || (who.role != 'editor' && who.role != 'owner')) {
        return refused()
      }
      let query = new URL(req.url).search
      let answer = await store('/face/matches' + query, {}, {
        ...headers,
        ...KERNEL,
      })
      let headersOut = new Headers(answer.headers)
      headersOut.set('cache-control', 'private, no-store')
      return new Response(answer.body, {
        status: answer.status,
        headers: headersOut,
      })
    }
    // The file door: bytes in, one content-addressed address out. Uploaded
    // bytes are app data, not the app's own files — a vote page's photo is the
    // visitor's, not the deploy's — so the app's `access` governs both halves:
    // its write rule the upload, its read rule the download. Deleting is the
    // content row's: its bytes follow it out (`delete_upload`), so whoever may
    // delete that row deletes the file, and this door takes no DELETE.
    // Who may upload (app-authority.ts `uploadFloor`), held here before any
    // bytes are kept, as the store's guard holds the rows that name them.
    let unfloored = async () => {
      let denied = await host.belowFloor(env, space, app, who)
      return denied
        ? rejection(
          denied,
          {
            request: 'POST /api/blob',
            space: space.slug,
            app: app.slug,
          },
        )
        : null
    }
    if (path == '/blob' || path.startsWith('/blob/')) {
      let source = new URL(req.url).searchParams.get(sourceParam)
      if (source != null) {
        return blobImageSource(req, env, space, app, path, source)
      }
      let writes = req.method == 'POST' || req.method == 'PUT'
      let looks = req.method == 'GET' || req.method == 'HEAD'
      let pass: string | null = null
      if (path == '/blob' ? req.method != 'POST' : !writes && !looks) {
        return json(405, 'method_not_allowed')
      }
      // A form's uploads are the app's own, whoever sends them (./app-forms.ts): a
      // file whole, or a large one in parts, begun and finished at its address.
      let form = formFile(path, req)
      if (form) {
        let denied = await host.formUpload(req, store)
        if (denied) return denied
      } else if (writes) {
        // Somebody the app's access does not let write uploads with a pass
        // that has uploads left for their browser, and the file is marked
        // with it, which is how the next one is counted (@yaks/member/pass-links).
        // The owner who made the pass chose who uploads, so its floor is theirs.
        pass = mayPost ? null : (await passStandings(env, space, app, who))
          .find((s) => s.left > 0)?.pass ?? null
        if (!mayPost && !pass) {
          return who.passes?.length
            ? json(403, 'pass_used', PASS_USED)
            : refused()
        }
        let owner = uploadRefusal(req, who.person)
        if (owner) return owner
        let below = pass ? null : await unfloored()
        if (below) return below
      } else if (!mayRead) return refused('not_a_reader')
      return await host.blobDoor(req, env, space, app, store, path, {
        reader: headers,
        pass,
        owner: form ? null : who.person,
        writer: async () =>
          form ? headers : { ...headers, ...await host.named(env, who, app) },
      })
    }
    return json(404, 'not_found')
  }

  return { appRows, queried, queryStore, storeApi }
}
