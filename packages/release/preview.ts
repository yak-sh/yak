/**
 * `@yaks/release/preview` — a draft's private preview link, as rules a host
 * serves it by. A link is a short random code mounted under its app,
 * `/<app>/~<code>/…`, naming a stored, revocable `preview_link` row, which
 * reads as a {@link Ticket}. It shows one of the app's drafts as it
 * stands at each request, or once a release takes the draft, what was
 * released. Each state of the draft is served as a release of its own, named
 * for the source it holds, so whichever process built it, the next request
 * finds it.
 *
 * Its host does the reading and the building: yaks.app reads the link,
 * reads the directory and the draft's rows, keeps each state in R2 and runs a
 * state's worker in its dispatch namespace (app-preview.ts). This
 * module says what those readings make: a link's code and address (`codeOf`,
 * `linkMount`, `aimed`), whom
 * a ticket still admits and as whom (`admits`, `reading`, `viewer`), which
 * draft and link it shows (`shows`, `linkFor`), which of the link's doors a
 * request goes to (`door`), where a state is kept and what building it sets
 * up again (`stateOf`, `starting`, `resets`, `seeding`, `outside`), the states
 * a draft passed through (`undone`), and the headers every answer wears
 * (`PRIVATE`).
 *
 * ```ts
 * import { aimed, door } from '@yaks/release/preview'
 * import { assertEquals } from '@std/assert'
 * let at = aimed('/cookbook/~k3f9x2ab7q1z/api/apply')!
 * assertEquals(at.mount, '/cookbook/~k3f9x2ab7q1z/')
 * assertEquals(
 *   door({ path: at.path, method: 'POST', reads: true, waiting: false }),
 *   { to: 'nothing', status: 403 },
 * )
 * ```
 *
 * @module
 */
import { CLIENT_MODULES } from '@yaks/store/client-modules'
import { FEEDBACK_MODULES, NAMED_CLIENT } from '@yaks/serving/kept'
import { EDIT_CLIENT } from '@yaks/store/edit-client-path'
import { UPLOAD_CLIENT } from '@yaks/blob/upload-client-path'
import { DOORS as STORE } from '@yaks/api'
import { type Level, writes } from '@yaks/member'
import { derivedEid } from '@yaks/graph/identity'
import { decoded, inside, seedy } from '@yaks/platform/file-rules'
import { type Host, spaceHost } from '@yaks/platform/host'
import { VOCABS } from '@yaks/store/manifest'
import { PREVIEW } from '@yaks/platform/routes'
import { BUILT, type Files, LOCK, owned } from '@yaks/platform/versions'

/** How many characters a link's code has: from {@link ALPHABET}, about 62
 * bits, so nobody finds a link by guessing. */
export let CODE = 12
let ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** A link's code from `random` bytes, one character a byte. */
/// codeOf(new Uint8Array(12)) -> 'aaaaaaaaaaaa'
/// codeOf(new Uint8Array([1, 37, 255, 3, 4, 5, 6, 7, 8, 9, 10, 11])) -> 'bbddefghijkl'
export let codeOf = (random: Uint8Array): string =>
  [...random.slice(0, CODE)].map((b) => ALPHABET[b % ALPHABET.length]).join('')

/** Where a stored link's pages are mounted: under its app, at its code. */
/// linkMount('cookbook', 'k3f9x2ab7q1z') -> '/cookbook/~k3f9x2ab7q1z/'
export let linkMount = (app: string, code: string): string =>
  `/${app}/~${code}/`

/** A link's address as a request names it: its app's slug, the credential
 * it carries (its `code`), where it is mounted, and the path under that from
 * the app's root. */
export type Aimed = {
  app: string
  code: string
  mount: string
  path: string
}

let CODED = new RegExp(`^/([^/]+)/~([a-z0-9]{${CODE}})(?:/(.*))?$`)

/** The link `pathname` is under, or null where it names none. */
/// aimed('/cookbook/~k3f9x2ab7q1z/about/') -> { app: 'cookbook', code: 'k3f9x2ab7q1z', mount: '/cookbook/~k3f9x2ab7q1z/', path: '/about/' }
/// aimed('/cookbook/~k3f9x2ab7q1z') -> { app: 'cookbook', code: 'k3f9x2ab7q1z', mount: '/cookbook/~k3f9x2ab7q1z/', path: '/' }
/// aimed('/cookbook/_preview/t/') -> null
/// aimed('/cookbook/~abc.def/') -> null
/// aimed('/cookbook/about') -> null
export let aimed = (pathname: string): Aimed | null => {
  let c = CODED.exec(pathname)
  return c &&
    {
      app: c[1],
      code: c[2],
      mount: linkMount(c[1], c[2]),
      path: `/${c[3] ?? ''}`,
    }
}

/** The format shared by the preview tool's argument and refusal. */
export let PREVIEW_PATH_HELP =
  'Use a path from the app root, such as about/ or /guide/details.html?tab=2#top. ' +
  'A leading slash, query string, and fragment are optional. Omit path or use / for the front page. ' +
  'Full URLs, paths starting with //, backslashes in the path, and _preview/ directories are refused.'

/** A page reference resolved from the app's root, ready to append to its URL. */
/// within('/about/?tab=2#top') -> 'about/?tab=2#top'
/// within(null) -> ''
/// within('https://elsewhere.example/') -> null
/// within('a/_preview/t/') -> null
export let within = (value: unknown): string | null => {
  if (value == null) return ''
  if (typeof value != 'string') return null
  let path = value.replace(/[\t\r\n]/g, '').trim()
  let [pathname] = path.split(/[?#]/, 1)
  if (
    /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(pathname) || pathname.includes('\\')
  ) {
    return null
  }
  let parsed = URL.parse(path, 'https://preview.invalid/')
  if (
    !parsed || parsed.origin != 'https://preview.invalid' ||
    parsed.pathname.includes(`/${PREVIEW}/`)
  ) return null
  return parsed.pathname.slice(1) + parsed.search + parsed.hash
}

/** What a link's ticket names: the draft it shows (`of`), or else the
 * `version` of its app, and as whom. A ticket for a paired TV names its
 * `screen`: it reads the draft as a viewer, and only while that screen stays
 * paired with the person. A link has no end of its own: it opens until its
 * owner revokes it or its draft is discarded. */
export type Ticket = {
  app: string
  space: string
  person: string
  of: string
  version?: number
  screen?: string
}

/** A draft as a link reads it: its id, and the author holding it, none for
 * the draft from before each draft had an author. */
export type Drafting = { eid: string; by: string | null }

/** An app as a link reads it: its slug, the link it had before each draft had
 * its own (`followed`), and whether it is in the trash. */
export type Linked = {
  slug: string
  followed?: string | null
  trashed?: unknown
}

/** The link a draft's preview serves from and is told at: its own eid, or
 * for the draft no author holds, the app's link from before each draft had
 * its own (`followed`), where that draft's states are already kept. */
/// linkFor({ slug: 'a', followed: 'old' }, { eid: 'd', by: null }) -> 'old'
/// linkFor({ slug: 'a', followed: 'old' }, { eid: 'd', by: 'p' }) -> 'd'
export let linkFor = (app: Linked, d: Drafting): string =>
  !d.by && app.followed ? app.followed : d.eid

/** The draft a ticket shows among the app's: the one it names; null once
 * that draft is closed, when the link shows what was released, read-only, as
 * a link to one version of the app always does. */
export let shows = <D extends Drafting>(t: Ticket, drafts: D[]): D | null =>
  drafts.find((d) => d.eid == t.of) ?? null

/** What the directory holds of a ticket's space and app now, and the level
 * its person holds there. */
export type Holding = {
  space: { eid: string; slug: string; trashed?: unknown }
  app: Linked
  role: Level | null
}

/** Whether a ticket still opens its link, asked at `host` for the app `app`
 * names: its app is where it was, in the space it was made for, out of the
 * trash, and its person still writes there. A TV's holds while its screen is
 * still paired with the person (`paired`, whom it is paired with). */
export let admits = (
  t: Ticket,
  { space, app, role }: Holding,
  at: { host: string; app: string; paired?: string | null },
  env: Host = {},
): boolean =>
  typeof t.of == 'string' &&
  (!t.screen || at.paired == t.person) &&
  space.eid == t.space &&
  at.host == spaceHost(env, space.slug) &&
  app.slug == at.app &&
  !app.trashed && !space.trashed && writes(role)

/** Whether a link only reads: a TV's always, and anyone's once its draft is
 * closed (`open` false), when it shows the release over the live rows. */
/// reading({ app: 'a', space: 's', person: 'p', of: 'd' }, true) -> false
/// reading({ app: 'a', space: 's', person: 'p', of: 'd' }, false) -> true
/// reading({ app: 'a', space: 's', person: 'p', of: 'd', screen: 'tv' }, true) -> true
export let reading = (t: Ticket, open: boolean): boolean => !!t.screen || !open

/** A link has app standing, not a person's identity or browser claims.
 * The same instrument signs its branch writes and worker callbacks. */
export let viewer = (t: Ticket, role: Level, open: boolean, via: string): {
  person: null
  role: Level
  via: string
  browsers: string[]
} => ({
  person: null,
  role: reading(t, open) ? 'viewer' : role,
  via,
  browsers: [],
})

/** The store doors a link's pages reach, from the app's `/api`: every door
 * @yaks/api answers, so a page's client finds each one it asks (`me()` asks
 * `/who`), and the platform's own beside them. */
export let DOORS: string[] = [
  ...STORE,
  ...FEEDBACK_MODULES,
  '/client.js',
  '/operator-chat.js',
  ...Object.values(CLIENT_MODULES).map((name) => '/' + name),
  '/' + EDIT_CLIENT,
  '/' + UPLOAD_CLIENT,
  '/storage.js',
  '/storage',
  '/_draft.js',
  '/_outbox.js',
  '/_wire.js',
  '/me',
  '/graph',
  '/vocab.json',
  '/face/matches',
  '/line',
]

/** The app's platform doors a link's pages and worker reach as the released
 * app's do, by the first segment of their path from its `/api`: its models,
 * speech and voice, its attached stores' addresses and connections'
 * sentinels (`env`), and what its visitors have typed and not sent (`drafts`),
 * kept on the draft's branch as the link's own, asked at the link's level
 * (workers/yak apps.ts `platformDoor`). A page's calls out through a
 * connection (`fetch`) stay the released app's. */
export let PLATFORM_DOORS: string[] = ['ai', 'speech', 'rtc', 'env', 'drafts']

/** Which of a link's doors a request goes to. */
export type Door =
  /** nothing, with `status` */
  | { to: 'nothing'; status: 403 | 404 | 503; message?: string }
  /** one of the store doors, `door` from its `/api` */
  | { to: 'api'; door: string }
  /** one of the app's platform doors (`PLATFORM_DOORS`), `door` from its
   * `/api` */
  | { to: 'platform'; door: string }
  /** the app's page, its worker first and its files behind, `file` the path
   * decoded */
  | { to: 'page'; file: string }

// An upload's paths: a whole file, or one sent in parts at its sha.
let UPLOAD = /^\/blob(?:\/[0-9a-f]{64}(?:\/\d+)?)?$/

/** Which door `path`, from the app's root, goes to. An open draft's pages
 * read and write its branch alone, never the live rows, so until it has one
 * (`waiting`) its store doors wait. A link that only `reads` (a TV's, or one
 * whose draft is closed): its page's writes are refused, and what the page
 * keeps for the person stays in the page. */
/// door({ path: '/api/query', method: 'GET', reads: false, waiting: false }) -> { to: 'api', door: '/query' }
/// door({ path: '/api/who', method: 'GET', reads: true, waiting: false }) -> { to: 'api', door: '/who' }
/// door({ path: '/api/query', method: 'GET', reads: false, waiting: true }) -> { to: 'nothing', status: 503 }
/// door({ path: '/api/client.ca14b976de.js', method: 'GET', reads: true, waiting: false }) -> { to: 'api', door: '/client.ca14b976de.js' }
/// door({ path: '/api/blob', method: 'GET', reads: false, waiting: false }) -> { to: 'nothing', status: 404 }
/// door({ path: '/api/blob', method: 'POST', reads: false, waiting: false }) -> { to: 'api', door: '/blob' }
/// door({ path: '/api/blob', method: 'POST', reads: true, waiting: false }) -> { to: 'nothing', status: 403 }
/// door({ path: '/api/blob/' + 'a'.repeat(64), method: 'POST', reads: false, waiting: false }) -> { to: 'api', door: '/blob/' + 'a'.repeat(64) }
/// door({ path: '/api/blob/' + 'a'.repeat(64) + '/2', method: 'PUT', reads: false, waiting: false }) -> { to: 'api', door: '/blob/' + 'a'.repeat(64) + '/2' }
/// door({ path: '/api/blob/' + 'a'.repeat(64) + '/2', method: 'PUT', reads: true, waiting: false }) -> { to: 'nothing', status: 403 }
/// door({ path: '/api/blob/ab12', method: 'GET', reads: true, waiting: false }) -> { to: 'api', door: '/blob/ab12' }
/// door({ path: '/api/blob/ab12', method: 'DELETE', reads: false, waiting: false }) -> { to: 'nothing', status: 404 }
/// door({ path: '/api/face/matches', method: 'GET', reads: true, waiting: false }) -> { to: 'api', door: '/face/matches' }
/// door({ path: '/api/speech/speak', method: 'POST', reads: false, waiting: false }) -> { to: 'platform', door: '/speech/speak' }
/// door({ path: '/api/ai/run', method: 'POST', reads: true, waiting: false }) -> { to: 'platform', door: '/ai/run' }
/// door({ path: '/api/speech/speak', method: 'POST', reads: false, waiting: true }) -> { to: 'nothing', status: 503 }
/// door({ path: '/api/drafts', method: 'POST', reads: false, waiting: false }) -> { to: 'platform', door: '/drafts' }
/// door({ path: '/api/drafts', method: 'GET', reads: true, waiting: false }) -> { to: 'platform', door: '/drafts' }
/// door({ path: '/api/drafts', method: 'POST', reads: true, waiting: false }) -> { to: 'nothing', status: 403 }
/// door({ path: '/api/storage', method: 'PUT', reads: true, waiting: false }) -> { to: 'nothing', status: 403 }
/// door({ path: '/a%20b.css', method: 'GET', reads: false, waiting: false }) -> { to: 'page', file: '/a b.css' }
/// door({ path: '/vocab.json', method: 'GET', reads: false, waiting: false }) -> { to: 'nothing', status: 404 }
export let door = (
  { path, method, reads, waiting }: {
    path: string
    method: string
    reads: boolean
    waiting: boolean
  },
): Door => {
  if (path.startsWith('/api/')) {
    // A preview has no personal conversation in the released app.
    if (path == '/api/operator/chat') {
      return {
        to: 'nothing',
        status: 403,
        message: 'Open the live app to chat. Chat is unavailable in previews.',
      }
    }
    if (waiting) return { to: 'nothing', status: 503 }
    let at = path.slice(4)
    if (PLATFORM_DOORS.includes(at.split('/')[1])) {
      // The drafts door writes with its own standing, so a link that only
      // reads is refused here.
      if (reads && at == '/drafts' && method != 'GET') {
        return { to: 'nothing', status: 403 }
      }
      return { to: 'platform', door: at }
    }
    // The app's uploads read as on the released app: a photo, a crop.
    let file = at.startsWith('/blob/') && (method == 'GET' || method == 'HEAD')
    // And are written as there, by its pages or its worker, whole or in
    // parts: their rows go to the draft's branch (app-preview.ts).
    let upload = (method == 'POST' || method == 'PUT') && UPLOAD.test(at)
    let known = DOORS.includes(at) || NAMED_CLIENT.test(at)
    if (!file && !upload && !known) return { to: 'nothing', status: 404 }
    if (
      reads &&
      (upload || at == '/apply' || (at == '/storage' && method != 'GET'))
    ) {
      return { to: 'nothing', status: 403 }
    }
    return { to: 'api', door: at }
  }
  let file = decoded(path)
  return file && !inside(file)
    ? { to: 'page', file }
    : { to: 'nothing', status: 404 }
}

/** What every answer of a link wears: nobody keeps it, no page it links to
 * is told where it came from, and no search engine reads it. */
export let PRIVATE = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
}

/** Where one state of a draft is kept, in the store `store` keeps releases
 * under: a release of `app` named for the link and the source it holds
 * (`owned`). What a compile made of that source (`BUILT`), the serving
 * release's included, names nothing: a release compiled again as itself
 * (remake.ts) leaves every state of its drafts standing. */
/// stateOf('s', 'a', 'l', { 'a.ts': '1', 'esbuild/a.ts': '2' }) == stateOf('s', 'a', 'l', { 'a.ts': '1', 'esbuild/a.ts': '3' }) -> true
/// stateOf('s', 'a', 'l', { 'a.ts': '1' }) == stateOf('s', 'a', 'l', { 'a.ts': '2' }) -> false
export let stateOf = (
  store: string,
  app: string,
  link: string,
  files: Files,
): string =>
  `${store}/.releases/${app}/${
    derivedEid(
      `preview|${link}|${
        JSON.stringify(
          Object.entries(files).filter(([path]) => owned(path)).sort(),
        )
      }`,
    )
  }`

/** How long, in milliseconds, a write's build of the state it left waits for
 * the next write to its draft before compiling. A script's writes land a
 * second or two apart, and each build started at once compiled the whole app
 * beside the others, nothing carried, slowing the last one, which the
 * preview needs, fivefold (bug 8afb4151). */
export let SETTLE = 3_000

/** The script one worker of a link runs as, named for the link and the
 * worker's fingerprint. Each worker has its own, as each release does:
 * Cloudflare answers with a replaced script's old code for a while after it
 * confirms an upload, so a draft's new state showed its old page (bug
 * da85ef3e). Without a `worker`, the one script a link's states shared before
 * that, which states built then still run. */
/// scriptOf('a1', 'd1') -> 'app-a1-preview-d1'
/// scriptOf('a1', 'd1', 'f1') == scriptOf('a1', 'd1', 'f1') -> true
/// scriptOf('a1', 'd1', 'f1') == scriptOf('a1', 'd1', 'f2') -> false
/// scriptOf('a1', 'd1', 'f1') == scriptOf('a1', 'd2', 'f1') -> false
export let scriptOf = (app: string, link: string, worker?: string): string =>
  `app-${app}-preview-${worker ? derivedEid(`${link}|${worker}`) : link}`

/** The tag every script of one link wears, to be found by. */
/// linkTag('d1') -> 'preview-d1'
export let linkTag = (link: string): string => `preview-${link}`

/** What a built state says of itself beside its index. A missing previous
 * source identifies an older build whose branch was prepared with its files. */
export type Built = {
  worker: string | null
  /** The script `worker` runs as, none in a state built when a link's states
   * shared one ({@link scriptOf}). */
  script?: string
  previous?: string | null
  /** Release-only config sections skipped by a frontend-only draft. */
  frontend?: string[]
}
export let RECORD = `${BUILT}.preview.json`

/** The snapshot a preview alarm prepares. The private link credential stays
 * at the gateway. The alarm reads the named draft or release again. */
export type PreviewWork =
  & {
    space: string
    app: string
    person: string
    link: string
    source: string
    via?: string
    actor?: string
    viewer?: boolean
  }
  & (
    | { version: number }
    | { draft: string; branch?: number; revision?: string }
  )

export type PreparedPreview =
  & { timing?: string }
  & (
    | { built: Built }
    | { standing: true }
    | { moved: true }
    | { failed: { code: string; reason: string } }
  )

/** Stage the draft's source and reuse the build outputs of `built`, the
 * state made of `before`. Where the lock and manifest are those of `before`,
 * carry the lock `built` was compiled with too, whether the compiler wrote it
 * or rewrote the last release's: its hashes were made with that lock, and the
 * next code edit or the release installs the pinned versions without
 * resolving the same ranges again. A lock the draft wrote (including a
 * deletion) stays the draft's to control. */
/// starting({ 'a.js': '1' }, { 'a.js': '0', 'esbuild/x': '9', [RECORD]: '8' }) -> { 'a.js': '1', 'esbuild/x': '9', [RECORD]: '8' }
/// starting({ 'a.js': '1' }, null) -> { 'a.js': '1' }
/// starting({ 'package.json': '1' }, { 'package-lock.json': '2' }, { 'package.json': '1' }) -> { 'package.json': '1', 'package-lock.json': '2' }
/// starting({ 'package.json': '1' }, { 'package-lock.json': '2' }, { 'package.json': '1' }, true) -> { 'package.json': '1' }
/// starting({ 'package.json': '2' }, { 'package-lock.json': '2' }, { 'package.json': '1' }) -> { 'package.json': '2' }
/// starting({ 'package.json': '1', 'package-lock.json': '3' }, { 'package-lock.json': '2' }, { 'package.json': '1' }) -> { 'package.json': '1', 'package-lock.json': '3' }
/// starting({ 'package.json': '2', 'package-lock.json': '1' }, { 'package-lock.json': '2' }, { 'package.json': '2', 'package-lock.json': '1' }) -> { 'package.json': '2', 'package-lock.json': '2' }
export let starting = (
  files: Files,
  built: Files | null,
  before?: Files,
  lockEdited = false,
): Files => ({
  ...files,
  ...Object.fromEntries(
    Object.entries(built ?? {}).filter(([path]) => path.startsWith(BUILT)),
  ),
  ...built?.[LOCK] && before && !lockEdited &&
      files[LOCK] === before[LOCK] &&
      files['package.json'] === before['package.json']
    ? { [LOCK]: built[LOCK] }
    : {},
})

// The files whose change sets the store's words up again.
let WORDS = [...VOCABS, 'package.json']

/** Whether a state's store is given its words again: the first state, and
 * any whose declaration or package.json differs from the state before. */
/// resets({ 'vocab.json': '1' }, { 'vocab.json': '1', 'a.js': '0' }) -> false
/// resets({ 'vocab.json': '2' }, { 'vocab.json': '1' }) -> true
/// resets({}, null) -> true
export let resets = (files: Files, before: Files | null): boolean =>
  !before || WORDS.some((path) => before[path] != files[path])

/** The seed files a state's store takes rows from: those the state before
 * did not hold as they are. */
/// seeding({ 'seed.json': '2', 'seed/a.yml': '1', 'a.js': '3' }, { 'seed/a.yml': '1' }) -> ['seed.json']
export let seeding = (files: Files, before: Files | null): string[] =>
  Object.keys(files).filter((path) =>
    seedy(path) && (!before || before[path] != files[path])
  )

/** The bindings a preview never runs with: the live app's own D1, R2,
 * Vectorize and Durable Objects. App-owned resources take a release; the
 * graph store is the preview's own. */
export let OUTSIDE = [
  'd1_databases',
  'r2_buckets',
  'vectorize',
  'durable_objects',
  'migrations',
] as const

/** Which of {@link OUTSIDE} a draft's wrangler config binds. */
/// outside({ r2_buckets: [], vars: {} }) -> ['r2_buckets']
/// outside({}) -> []
export let outside = (config: Record<string, unknown>): string[] =>
  OUTSIDE.filter((name) => config[name] != null)

/** A write of a draft as undoing it reads: when, to which path, and the sha
 * it replaced, none where it made the file. */
export type Undo = { at: string | null; path: string; was: string | null }

/** The files of each state a draft passed through, newest first: `files` as
 * they stand, then as they were before each moment of `rows` (newest first),
 * down to what the draft began from. The writes of one moment are undone
 * together. */
/// [...undone({ a: '2', b: '1' }, [{ at: 't2', path: 'a', was: '1' }, { at: 't1', path: 'b', was: null }])] -> [{ a: '2', b: '1' }, { a: '1', b: '1' }, { a: '1' }]
export function* undone(files: Files, rows: Undo[]): Generator<Files> {
  let now = { ...files }
  let left = [...rows]
  yield { ...now }
  while (left.length) {
    let at = left[0].at
    while (left.length && left[0].at == at) {
      let row = left.shift()!
      if (row.was) now[row.path] = row.was
      else delete now[row.path]
    }
    yield { ...now }
  }
}

/** `files` each named with the compiled page entries that import it, by
 * `pages` (entry to the paths it was built from); a file no entry imports is
 * left as it is. */
/// entered([{ path: 'a.js' }, { path: 'b.css' }], { 'index.html': ['a.js'] }) -> [{ path: 'a.js', entries: ['index.html'] }, { path: 'b.css' }]
export let entered = <F extends { path: string }>(
  files: F[],
  pages: Record<string, string[]>,
): (F & { entries?: string[] })[] =>
  files.map((file) => {
    let entries = Object.entries(pages).filter(([, paths]) =>
      paths.includes(file.path)
    ).map(([entry]) => entry)
    return entries.length ? { ...file, entries } : file
  })

/** The object an app's preview jobs are kept in (preview.ts `prepare`), and
 * the job's name in it: the state it builds, and the branch it sets up or
 * the files. Every preview of an app finds its object made but the first,
 * where an object per job was made for each new state, before the job began.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let work = { space: 's', app: 'a', person: 'p', link: 'l', source: 'f00d' }
 * assertEquals(previewHome(work), 'preview:a')
 * assertEquals(previewJob({ ...work, draft: 'd', revision: '3:e' }), 'f00d:draft-files:3:e')
 * assertEquals(previewJob({ ...work, draft: 'd', branch: 2 }), 'f00d:2')
 * assertEquals(previewJob({ ...work, version: 4 }), 'f00d:files')
 * ```
 */
export let previewHome = (work: Pick<PreviewWork, 'app'>): string =>
  `preview:${work.app}`

export let previewJob = (work: PreviewWork): string =>
  // Draft builds no longer share old job receipts that refused release-only bindings.
  `${work.source}:${
    'branch' in work ? work.branch : 'draft' in work ? 'draft-files' : 'files'
  }${'draft' in work && work.revision ? `:${work.revision}` : ''}`
