// Bind @yaks/client to the app's API and expose the platform's app services.
import { metadata as readMetadata } from '@yaks/client'
import { WriteRefused } from '@yaks/sync'
import { STATUS } from '@yaks/graph/errors'
import { appClient } from './app-client.ts'
import { held } from './held.ts'
import { router as routes } from '@yaks/client/router'
import { mint } from '@yaks/graph/identity'
import { decode, stringify } from '@yaks/vocab/wire'
import { browserDrafts, draftEid } from '@yaks/draft/browser'
import { sleep, system } from '@yaks/fp'
import { carried } from '@yaks/platform/installs'
import { bindSync } from './edit-sync.ts'
import { CLIENT_MODULES } from './client-modules.ts'
import {
  OWNED,
  OWNED_APPLY,
  OWNER_CHANGED,
  ownerOf,
  WRITE_OWNER,
} from './write-owner.ts'
import { friendsOver } from '@yaks/platform/app-friends-api'
import { lineOf } from './page-query.ts'
import { wordsOf } from './client-words.ts'
import {
  UPLOAD_CLIENT,
  UPLOAD_OWNER,
  UPLOAD_ROW,
} from '@yaks/platform/upload-client-path'
import { morph as lay } from '@yaks/ui/navigate'
export { draftEid }
export { mint }
export { modelFamilies } from '@yaks/model/app-model-families'
let blobs = (
  base = import.meta.url,
) => /** @type {Promise<typeof import('./_client-blobs.js')>} */ (
  import(new URL(CLIENT_MODULES.blobs, base).href)
)
export let digest = /** @param {Blob} file */ async (file) =>
  (await blobs()).digest(file)
export { qr } from '@yaks/platform/qr'

// A refusal, as one Error. The kernel and the store both answer a sentence —
// `{error: {code, message}}` from the kernel, `{error, message}` from a
// store's own doors (@yaks/api), as a box serves them — and that sentence is
// the whole of what a page shows and an agent reads.
// A body that is neither is a page (a 404 answers the platform's "Nothing
// here yet." HTML), so it never rides the throw: the status and a short line
// of it say what happened without dumping a document into an error message.
//
// When signing in is the way through, the kernel also names where: the throw
// carries `signIn`, the login page already holding this page as its return
// address, so `catch (e) { if (e.signIn) location = e.signIn }` sends them
// and brings them back. It carries the answer's `status` too, so a
// refusal the page never caught reaches the reporter as the no it was
// (report.js).
let refused = (r, body) => {
  let said = null
  try {
    let { error, message, code } = JSON.parse(body)
    said = typeof error == 'string' ? { code: code ?? error, message } : error
  } catch { /* not JSON: the status and a short line of whatever it was */ }
  let line = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
    .slice(0, 120)
  let e = new Error(
    said?.message ?? said?.code ?? `${r.status} ${line || r.statusText}`,
  )
  if (said?.signIn) e.signIn = said.signIn
  if (said?.code) e.code = said.code
  e.status = r.status
  // What the reporter judges a refusal by when the page leaves this uncaught
  // (@yaks/tracker/report `meant`).
  e.answer = body.slice(0, 2000)
  e.refused = r.headers.has('x-yak-refused') ||
    r.headers.has('cf-mitigated')
  return carrying(e, r)
}

// What an answer tells the page, on the error it is thrown as: the wait it
// asks for (`retry-after`, a store past the rows it may spend for now), the
// shape the outbox reads, and that the server already filed it
// (`x-yak-filed`), so the page's reporter (@yaks/tracker/page) files it no
// second time when the page leaves it uncaught.
let carrying = (e, r) => {
  let s = Number(r.headers.get('retry-after'))
  if (s > 0) e.retry = { after: s * 1000 }
  if (r.headers.has('x-yak-filed')) e.filed = true
  return e
}

// A read already on its way answers everyone who asks it meanwhile, as one
// request: the outbox's `who` and the page's `me()` on load, a subscription's
// fill and the page's query of the same line. Each caller parses its own copy,
// so no two share an object to change. A write that lands ends the sharing:
// a read asked after it is its own, so it sees the write.
let door = (base, fetch) => {
  let flying = new Map()
  // Foreground reads and cold subscription fills share the same Store.
  // Queue the excess before sending it so its request deadline starts when
  // there is room, and release the slot before a retry backs off.
  let reading = 0
  let waiting = /** @type {Array<() => void>} */ ([])
  let query = async (path) => {
    if (reading < 3) reading++
    else await new Promise((start) => waiting.push(() => start(undefined)))
    try {
      return await send(path)
    } finally {
      let next = waiting.shift()
      if (next) next()
      else reading--
    }
  }
  let send = async (path, init) => {
    let version = pageVersion(base)
    if (version != null) {
      let headers = new Headers(init?.headers)
      headers.set('x-yak-version', version)
      init = { ...init, headers }
    }
    let r = await fetch(new URL(path, base), init)
    return { r, body: await r.text() }
  }
  let sent = (path, init) => {
    if (init) return send(path, init).finally(() => flying.clear())
    let held = flying.get(path)
    if (!held) {
      held = (path.startsWith('query?') ? query(path) : send(path)).finally(
        () => flying.get(path) == held && flying.delete(path),
      )
      flying.set(path, held)
    }
    return held
  }
  return async (path, init) => answered(path, await sent(path, init))
}

let unsupportedOwner = (path, error) =>
  path == OWNED_APPLY && error.status == 400 &&
  error.message.startsWith(`unknown option "${OWNED}";`)

let answered = (path, { r, body }) => {
  let apply = path == 'apply' || path == OWNED_APPLY
  if (!r.ok) {
    let error = refused(r, body)
    // A timeout, overload or proxy HTML is not a deliberate store refusal.
    let explicit
    try {
      explicit = JSON.parse(body).error
    } catch { /* unknown response */ }
    if (
      apply && explicit && (r.status < 500 ||
        (typeof explicit === 'string' && STATUS[explicit] < 500)) &&
      error.code != OWNER_CHANGED && !unsupportedOwner(path, error) &&
      ![408, 425, 429].includes(r.status)
    ) {
      error.outcome = 'refused'
      error.refusal = JSON.parse(body)
    }
    throw error
  }
  let receipt = body ? JSON.parse(body) : null
  if (
    apply && (r.status == 202 || receipt?.pending ||
      receipt?.ok !== true || !receipt?.aliases ||
      typeof receipt.aliases != 'object' || Array.isArray(receipt.aliases) ||
      !Array.isArray(receipt?.bundles))
  ) {
    throw carrying(
      new Error(
        receipt?.message || 'Write is still unsaved; its outcome is unknown',
      ),
      r,
    )
  }
  return receipt
}

// The page's kept release applies to its own store. A sibling store opens
// with the vocabulary it currently serves.
let pageVersion = (base) => {
  let doc = globalThis.document
  let tag = doc?.querySelector('script[data-yak-api][data-yak-version]') ??
    doc?.querySelector('script[data-yak-at][data-yak-version]')
  let { yakApi, yakAt, yakVersion } = tag?.dataset ?? {}
  if (yakVersion == null || !/^[0-9]+$/.test(yakVersion)) return null
  let mount = new URL(
    yakApi || yakAt,
    globalThis.location?.href ?? doc.baseURI,
  )
  let own = new URL('api/', mount)
  return own.origin == base.origin && own.pathname == base.pathname
    ? yakVersion
    : null
}

// The address a store's doors hang off. Every app in a space shares one
// hostname, so the address a page names is a path — `store('/lending/api/')`,
// which the guide's own line — and a path is no `new URL` base by itself:
// the documented call threw `Invalid base URL`. It is
// resolved against this origin, and a path that names the api directory
// without saying so keeps its meaning: the doors are under it, so the base
// ends in a slash or `query` would replace the last segment. A sandboxed
// app's page (./installs.ts) has an opaque origin, which reads "null" and is no
// base either, so its own address stands in: the hostname is the same.
// A path as a URL carries it, each segment escaped.
let encodedPath = (path) =>
  String(path).split('/').map(encodeURIComponent).join('/')

// Spaces and quotes are query syntax, and # can be part of a value. Send
// the line whole when the URL parser would otherwise change those characters.
let queryPath = (filter) =>
  `query?${
    /[\s"'#]/.test(filter) ? new URLSearchParams({ q: filter }) : filter
  }`

// A sandboxed page's own address carries its token, and a sibling store its
// app is attached to opens to that token (@yaks/platform/installs `carried`).
let based = (base) => {
  if (base instanceof URL) return base
  let here = globalThis.location
  let at = new URL(base, here?.origin == 'null' ? here.href : here?.origin)
  if (!at.pathname.endsWith('/')) at.pathname += '/'
  return carried(at, new URL(import.meta.url))
}

// The precondition a read-modify-write carries: the SHA-256 of a value as the
// page read it, which a bundle names under `$was` — per component, per
// property. The store refuses the whole batch if that property has moved since,
// so two tabs, two phones or an agent and a page cannot both spend one balance
// or claim one reward. `null` is "it held none", which guards a property that
// must still be empty. The hash is the store's own (@yaks/graph `token`), so a
// page and a tool guard the same value alike.
//
//     let [me] = await query(`id=${eid}&.player`)
//     await apply({
//       entity: { eid },
//       player: { gold: me.player.gold + 10, claimed: today },
//       $was: { player: { claimed: await was(me.player.claimed) } },
//     })
export let was = async (value) => {
  if (value == null) return null
  let bytes = new TextEncoder().encode(String(value))
  let sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...sum].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Make `el` hold `html` in place (@yaks/ui/navigate `morph`), keeping each
 * node that stands in both: a video or sound by its `src`, a node by its `id`
 * or `data-key`, else by its kind at its place. A `<details>` the person
 * opened stays open where `html` has no word on it.
 * @param {Element} el
 * @param {string} html */
export let morph = (el, html) => {
  let next = el.ownerDocument.createElement('template')
  next.innerHTML = html
  lay(el, next.content, { keeps: folded })
}
let folded = (e, name) => name == 'open' && e.localName == 'details'

// Whether what failed was the way there, not the answer: no connection (a
// phone asleep, a train in a tunnel), or a platform that is busy or down.
// Anything else is a refusal, as is a door saying it does not do what was
// asked (501).
let busy = (e) =>
  e.status == null || e.status >= 500 && e.status != 501 ||
  [408, 425, 429].includes(e.status)

// Whether the request never had an answer: the connection, not the platform.
let unanswered = (e) => e.status == null

// Whether no answer came in time: a gateway, or a store's door that stopped
// waiting for a store still starting (door.ts `StoreTimeout`, as after a
// deploy). The store may answer the same read a moment later.
let late = (e) => e.status == 504

// Each page hears its first dropped connection and its last recovery
// (`yak-reconnecting`). Its reporter (@yaks/tracker/page) shows the wait.
let waiting = new WeakMap()
let wait = (events, by) => {
  let before = waiting.get(events) ?? 0
  let after = before + by
  if (after) waiting.set(events, after)
  else waiting.delete(events)
  if (!!before != !!after) {
    events.dispatchEvent?.(
      new CustomEvent('yak-reconnecting', { detail: after > 0 }),
    )
  }
}

// A read: asked again only while it has no answer, or none in time, since a
// refusal or a platform failure answers the same the next time. A write keeps
// its own answer (the outbox).
let READ = { when: (e) => unanswered(e) || late(e) }

// Sent again while the way there failed (`when`, by default `busy`), which
// waits for the browser to say it is back online. A refusal is thrown at once.
// Each wait doubles, to fifteen seconds, `tries` times. Once `closed` aborts,
// a wait ends and throws its reason, so a closed store leaves nothing waiting.
let retrying =
  (clock, events, closed) => async (call, { when = busy, tries = 7 } = {}) => {
    let waited = false
    try {
      for (let n = 0;; n++) {
        try {
          return await call()
        } catch (e) {
          if (!when(e) || n >= tries) throw e
          if (!waited) wait(events, +(waited = true))
          if (globalThis.navigator?.onLine === false) {
            let heard = new AbortController()
            await new Promise((on) => {
              let once = { once: true, signal: heard.signal }
              events.addEventListener('online', on, once)
              closed.addEventListener('abort', on, once)
            }).finally(() => heard.abort())
          }
          await sleep(Math.min(1000 * 2 ** n, 15000), closed, clock)
          closed.throwIfAborted()
        }
      }
    } finally {
      if (waited) wait(events, -1)
    }
  }

/**
 * The store at `base`. Its way there is the platform's `fetch` and
 * `WebSocket`, or the `fetch` it is handed and only the socket it is handed
 * beside it: a store given its own `fetch` (a test's kernel) and no `connect`
 * opens no socket, and reads by `fetch` alone.
 *
 * @param {string | URL} base
 * @param {{
 *   clock?: import('@yaks/fp').Clock,
 *   connect?: ((url: URL) => import('@yaks/sync').Socket) | null,
 *   fetch?: (input: URL, init?: RequestInit) => Promise<Response>,
 *   events?: EventTarget,
 *   loadUploads?: (url: URL) => Promise<Pick<typeof import('@yaks/client/uploads'), 'uploads' | 'unsent'>>,
 *   indexedDB?: IDBFactory,
 * }} [options]
 */
export let store = (base, {
  clock = system,
  fetch: handed,
  connect = handed ? null : (url) => new WebSocket(url),
  events = /** @type {EventTarget} */ (globalThis),
  loadUploads = () => import(new URL(UPLOAD_CLIENT, import.meta.url).href),
  // A sandboxed page (a preview, an install) has an opaque origin, which
  // keeps nothing in IndexedDB (@yaks/client/uploads `keeping`).
  indexedDB = globalThis.origin == 'null' ? undefined : globalThis.indexedDB,
} = {}) => {
  let fetch = handed ?? ((input, init) => globalThis.fetch(input, init))
  base = based(base)
  let once = door(base, fetch)
  let closing = new AbortController()
  let again = retrying(clock, events, closing.signal)
  // A read is asked again while it has no answer, so a page that loads as
  // the connection drops, or as its store starts after a deploy, gets its
  // rows once they come, not an empty page.
  // A read asked while the page is held for its first paint holds it until
  // its answer is in (@yaks/serving/hold `held`), so the page first shows
  // drawn from it, never from defaults that its answer then replaces.
  let rawAsk = (path, init, read = READ) =>
    init ? once(path, init) : held(again(() => once(path), read))
  // The store's words: each component it declares, by name, its documents
  // (`vocab.json`) merged. Asked once, and again after a failure.
  let vocabulary, definitions, documents
  let words = () =>
    vocabulary ??= rawAsk('vocab.json', undefined, {
      when: busy,
      tries: Infinity,
    }).then((docs) => {
      documents = wordsOf(docs)
      return definitions = documents.definitions
    }).catch((error) => {
      vocabulary = undefined
      throw error
    })
  let vocab = { def: (name) => definitions?.[name] }
  let readWire = (value, payload, text) => {
    // No extra request for a page whose answers contain no byte tags. Only
    // the vocabulary, never a global JSON reviver, gives the tag meaning.
    if (!payload && !(text ?? JSON.stringify(value)).includes('"$bytes"')) {
      return value
    }
    return words().then(() => decode(vocab, value, payload))
  }
  // A payment door (`pay/checkout`, `pay/refunds`, `pay/orders/<eid>`): a
  // body is posted as JSON, none reads; a refusal throws with its message.
  let pay = (path, body) =>
    rawAsk(
      `pay/${String(path).replace(/^\/+/, '')}`,
      body === undefined ? undefined : {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    )
  let ask = async (path, init, read) => readWire(await rawAsk(path, init, read))
  // The filter line, the grammar the boards speak: '.doc.title~=cake',
  // '.opaque.format=recipe', 'id=<eid>', 'limit='. Oldest first, in the order
  // the rows were written; a windowed read is the newest page of that same
  // order.
  //
  // A row carries only the components the filter names, so name the ones the
  // page will draw: '.recipe' answers recipes with no titles, and
  // '.recipe&?doc' answers both — '&' joins filters and '?' asks for a
  // component without filtering on it. A dotted word addresses that
  // component's own property ('.recipe.minutes<=30'), never a second
  // component; '&?doc' is the way to ask for one of those.
  let read = (filter = '') => ask(queryPath(filter))
  /** @type {(filter?: string) => Promise<any>} */
  let query = (filter = '') => client.query(filter)
  // Full-text over the docs, ranked. A word names no component to leave out,
  // the way `id=` does not, so a search with no filter answers whole entities
  // — the app's own components included, which is what a page drawing cards
  // from a search needs. Pass a filter and the ordinary rule is back:
  // `search('lemon', '.recipe&?doc')` is recipes with their titles.
  let search = (text, filter = '') =>
    query(`${encodeURIComponent(text)}${filter ? `&${filter}` : ''}`)

  // Who is looking, before anything is asked of them, as the store's `who`
  // door answers: `{person, name, role, reads, writes, signIn, invited, join,
  // visit}` — `person` null when they are signed out, `name` what to call
  // them, `writes` whether this app takes a write from them, `signIn` where a
  // signed-out visitor signs in, `invited` whether an invitation waits in
  // their email to accept, `join` the role a POST to `api/join` gives them
  // where the app's own rows list them (its vocab.json `join`), else null, and
  // `visit` `{kept}` for a stranger trying a published app in a store of their
  // own. Call it on load and the page knows whether to show a sign-in link,
  // the invitation or a name field, instead of finding out from a refusal
  // after someone has typed.
  let me = () => ask('who')

  // Words from this page to the space's Operator, in its signed-in reader's
  // own conversation with it: `say` is the words, and `context` what the page
  // says beside them, such as the passage they selected and the app's
  // release. Any code on the page can call it, so they are the app's words,
  // never the reader's: the Operator reads and answers them there, and does
  // nothing with the reader's permissions because of them. The reader's own
  // note, as them, is the corner's, a page of yaks.app's own. It answers
  // `{request, conversation}`: the request's id and the address of the
  // conversation, where the Operator answers. The Operator talks with the
  // space's owners and editors: anyone else is refused (`not_a_writer`), and
  // a signed-out reader with `signIn`, where they sign in and come back.
  let operatorSend = (say, context = {}) =>
    ask('operator/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ say, context }),
    })

  // An item's own private thread, with its latest request and answer.
  let operatorRecords = (items) => {
    let query = new URLSearchParams(items.map((item) => ['item', item]))
    return ask('operator/record?' + query)
  }
  let operatorRecord = (
    item,
    say,
    context = {},
    { event, attachment, attachments } = {},
  ) =>
    ask('operator/record', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        item,
        say,
        context,
        event,
        attachment,
        attachments,
      }),
    })
  let retryOperatorRecord = (request) =>
    ask('operator/record/retry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ request }),
    })

  // A file on the public web, at a path of this app's address: from then on
  // that address answers it to anyone, before the app runs and whatever its
  // access (`PUT ./api/public/<path>`). With no path it goes to a new UUID
  // path, a link only the people given it know (`POST ./api/public`). `file`
  // is a Blob or a File, served as its own type, so a page's HTML goes in a
  // Blob of `text/html`. Answers `{path, url, sha, mime, size}`. Only the
  // app's own people who write it publish; publishing the same path again
  // replaces the file there.
  let publish = (file, path) =>
    ask(path ? `public/${encodedPath(path)}` : 'public', {
      method: path ? 'PUT' : 'POST',
      headers: { 'content-type': file.type || 'application/octet-stream' },
      body: file,
    })
  // Take a published file off the web again: its address goes back to the app.
  let unpublish = (path) =>
    ask(`public/${encodedPath(path)}`, { method: 'DELETE' })
  // Every file this app published, by path.
  let publicFiles = () => ask('public')
  // Erase entities for good, an editor's act with no undo: each is deleted,
  // its saved copies leave the trash, and an upload's bytes leave the app's
  // storage with every attachment naming it. → `{erased, uploads, files,
  // bytes}`, the bytes freed.
  let erase = (eids) =>
    ask('trash/erase', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eids: [eids].flat() }),
    })

  // Older hosts still verify the outbox owner with a separate read.
  let checksWriteOwner = false
  let identity = async (recovering = false) => {
    let who = await ask(
      'who',
      undefined,
      recovering ? { when: busy, tries: Infinity } : READ,
    )
    checksWriteOwner = who?.writeOwner === true
    return who?.person ?? null
  }
  let send = async (key, entities, person, signal) => {
    signal.throwIfAborted()
    if (!checksWriteOwner && await identity() !== person) {
      throw new Error('Write is unsaved: the signed-in person has changed')
    }
    signal.throwIfAborted()
    let headers = {
      'content-type': 'application/json',
      'idempotency-key': key,
    }
    let path = checksWriteOwner ? OWNED_APPLY : 'apply'
    if (checksWriteOwner) headers[WRITE_OWNER] = ownerOf(person)
    try {
      return await ask(path, {
        method: 'POST',
        headers,
        signal,
        body: stringify({ entities }),
      })
    } catch (error) {
      if (unsupportedOwner(path, error)) checksWriteOwner = false
      if (error.outcome === 'refused') {
        throw new WriteRefused(entities, {
          ...error.refusal,
          error: error.code ?? error.name,
          message: error.message,
          status: error.status,
          ...(error.signIn ? { signIn: error.signIn } : {}),
        })
      }
      throw error
    }
  }
  let client = appClient({
    url: base.href,
    clock,
    connect: connect && ((address) => {
      let url = new URL(address)
      let version = pageVersion(base)
      if (version != null) url.searchParams.set('version', version)
      return connect(url)
    }),
    fetch: (request) => fetch(new URL(request.url), request),
    line: (filter) => lineOf(new URL(queryPath(filter), base)) ?? '',
    read,
    identity: () => identity(true),
    send,
    vocabulary: async () => {
      await words()
      return documents
    },
    recover: 'indexedDB' in globalThis,
    firstFrame: globalThis.requestAnimationFrame &&
      (() =>
        new Promise((ready) =>
          requestAnimationFrame(() => clock.after(0, ready))
        )),
  })
  let app = new URL('..', base).href
  let moved = (e) => {
    if (String(e.detail).startsWith(app)) client.reopen()
  }
  events.addEventListener?.('yak-moved', moved)
  let close = () => {
    closing.abort(new Error('client is closed'))
    events.removeEventListener?.('yak-moved', moved)
    for (let queue of queues.values()) {
      void queue.then((opened) => opened.close(), () => {})
    }
    queues.clear()
    client.close()
  }
  // Published pages use the app's JSON envelope and named-reference rows.
  /** @type {(bundles: any, options?: { key?: string, server?: boolean }) => Promise<any>} */
  let apply = client.apply
  let edit = client.edit
  // `draw(rows, state)`: `state` is `{status, offline, refused?}`, status
  // `loading`, `cached` (an earlier answer, catching up), `live` or
  // `refused`, so a page says "none yet" only once it is known.
  // A subscription's first answer holds the first paint as a read does. The
  // draw keeps its arity: one that takes `state` is told when only it changes.
  /** @type {(filter: string, draw: (rows: any, state: { status: 'loading' | 'cached' | 'live' | 'refused', offline: boolean, refused?: string }) => void) => (() => void) & { ready: Promise<any> }} */
  let subscribe = (filter, draw) => {
    let drew = Promise.withResolvers()
    let off = client.subscribe(
      filter,
      draw.length < 2
        ? (rows) => (drew.resolve(), draw(rows))
        : (rows, state) => (drew.resolve(), draw(rows, state)),
    )
    held(Promise.race([drew.promise, off.ready]).catch(() => {}))
    return off
  }
  // And a watch's (`useRows`), once its listeners first hear rows.
  let watch = (filter) => {
    let handle = client.watch(filter)
    held(
      new Promise((heard) => {
        let off = handle.subscribe(() => (off(), heard()))
        handle.first.then(heard, heard)
      }),
    )
    return handle
  }
  let upload =
    /** @type {ReturnType<typeof import('@yaks/blob/browser').uploading>} */ (
      // In parts whatever its size: a connection that fails a file sent whole
      // every time passes it a part at a time (@yaks/forms/file).
      async (file, options) =>
        (await blobs()).uploading(ask, again)(file, {
          parts: true,
          clock,
          ...options,
        })
    )

  // A queue of this app's in this browser, by its scope (`uploads` below):
  // whose it is and its group.
  /** @type {(scope: string) => { owner: string, group: string } | null} */
  let ours = (scope) => {
    try {
      let [at, owner, group = ''] = JSON.parse(scope)
      return at == base.href ? { owner, group } : null
    } catch {
      return null
    }
  }
  let loadQueues = () => loadUploads(new URL(CLIENT_MODULES.blobs, base))

  /** @type {Map<string, Promise<import('@yaks/client/uploads').UploadQueue>>} */
  let queues = new Map()
  let uploads = (group = '') => {
    let held = queues.get(group)
    if (held) return held
    let queue = loadQueues().then(
      ({ uploads, unsent }) => {
        closing.signal.throwIfAborted()
        let owner = ''
        let scoped = () =>
          JSON.stringify(group ? [base.href, owner, group] : [base.href, owner])
        return uploads({
          scope: async (signal) => {
            for (let n = 0;; n++) {
              signal.throwIfAborted()
              try {
                let who = await ask('who', { signal })
                owner = who?.person ?? who?.by ?? 'anonymous'
                return scoped()
              } catch (error) {
                if (!busy(error)) throw error
                // With no connection, the queue is the one this person left
                // files in here before, so photos chosen offline are kept.
                let left = new Set(
                  (await unsent(
                    (scope) => ours(scope)?.group == group,
                    indexedDB,
                  ))
                    .map((scope) => ours(scope)?.owner),
                )
                if (left.size == 1) {
                  owner = /** @type {string} */ ([...left][0])
                  return scoped()
                }
                await sleep(Math.min(15_000, 1000 * 2 ** n), signal, clock)
              }
            }
          },
          store: () =>
            owner == 'anonymous' ? undefined : {
              by: owner,
              readOnce: query,
              apply: client.apply,
              group,
              blobUrl: (eid) => new URL('blob/' + eid, base).pathname,
            },
          ask: (path, init, eid) => {
            let headers = new Headers(init.headers)
            headers.set(UPLOAD_OWNER, owner)
            if (eid) headers.set(UPLOAD_ROW, eid)
            return ask(path, { ...init, headers })
          },
          clock,
          events,
          indexedDB,
        })
      },
    ).catch((error) => {
      if (queues.get(group) == queue) queues.delete(group)
      throw error
    })
    queues.set(group, queue)
    return queue
  }

  // Files left unsent when a tab closed or a phone died go on as soon as any
  // page of the app opens, whether or not that page shows its uploads.
  let resume = async () => {
    let held = await indexedDB?.databases?.() ?? []
    let named = 'yaks:uploads:' + JSON.stringify([base.href]).slice(0, -1)
    if (!held.some(({ name }) => name?.startsWith(named))) return
    let left = await (await loadQueues()).unsent(
      (scope) => !!ours(scope),
      indexedDB,
    )
    for (let group of new Set(left.map((scope) => ours(scope)?.group ?? ''))) {
      void uploads(group).catch(() => {})
    }
  }
  void resume().catch(() => {})

  return {
    apply,
    edit,
    mint,
    issue: client.issue,
    prepareEdits: client.prepareEdits,
    syncStatus: (element) => bindSync(client.outbox, element, events, apply),
    outbox: client.outbox,
    watch,
    readOnce: query,
    close,
    me,
    metadata: (blob) => readMetadata(query, blob),
    operatorSend,
    operatorRecords,
    operatorRecord,
    retryOperatorRecord,
    pay,
    words,
    query,
    search,
    subscribe,
    upload,
    uploads,
    publish,
    unpublish,
    publicFiles,
    erase,
    drafts: (opts) =>
      browserDrafts({ apply, me, subscribe }, String(base), opts),
    friends: friendsOver(
      { query, apply: (bundles) => client.apply(bundles, { server: true }) },
      new URL('allow?at=friends', base).href,
    ),
  }
}

let app = store(new URL('.', import.meta.url))
export default app

/** View URLs are relative to the app's visible mount, including its preview.
 * @param {import('@yaks/client/router').RouterOptions} options
 */
export let router = (options = {}) => {
  let win = options.window ?? window
  let served = win.document.querySelector('script[data-yak-at]')?.dataset.yakAt
  let base = new URL(served ?? '../', import.meta.url)
  // Sandboxed installs authenticate subresources with a token in their base.
  // The browser navigates at the app's public address, without that token.
  if (!win.location.pathname.startsWith(base.pathname)) {
    base.pathname = base.pathname.replace(/~[^/]+\/$/, '')
  }
  return routes({ base, ...options })
}

export let {
  apply,
  edit,
  drafts,
  erase,
  friends,
  me,
  issue,
  metadata,
  operatorSend,
  operatorRecords,
  operatorRecord,
  retryOperatorRecord,
  outbox,
  pay,
  prepareEdits,
  publicFiles,
  publish,
  query,
  readOnce,
  search,
  subscribe,
  syncStatus,
  unpublish,
  upload,
  uploads,
  watch,
  words,
} = app

export { posterUrl, videoCover } from '@yaks/ui/video-cover'
