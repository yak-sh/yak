// The directory's writes that change what an address serves, purged from the
// edge before the write answers (T-124418). A page Site keeps (page-cache.ts)
// is tagged with the app that answered it and its space, so a deploy or a
// setting of one app purges that app's pages, and a change to how a space
// routes its paths (an app renamed, trashed or made home, the space
// renamed, its plan or its quota), or what its index lists of an app (its
// title, its gallery pill, who may open it), purges the whole space.
//
// After the commit and before the answer, because the writer's next look at
// the address must be what it wrote: app_deploy, app_set and the rest answer
// only once their purge has, or once the account's purge bucket holds it
// back, which keeps the page serving for everyone however long the writer
// waits. Every door writes the directory through here, so none has to
// remember to.
//
// The purge is also stored work, written in the write's own transaction (a
// `page_purge` row and its `purge_pages` run, ./pages-effects.ts): the purge
// after the commit takes the row away once Cloudflare confirms it, and one
// lost to a crash between the two, or refused past the Purger's last try, is
// purged again by the run until it lands. Until then a page or asset kept at
// the edge stands no longer than its short lifetime (@yaks/platform/kept
// `SHORT`).
//
// A release is the exception (T-124483). It purges its app's pages as it
// raises its fence (tools.ts `released`), beside its own work rather than
// after it, and while the fence is up Site keeps none of them (page-cache.ts
// `keep`). Save purges after its release commits, in the background. A
// release's gallery card image also refreshes in the background.
//
// So is an app before its first release (T-143070). It answers nothing at its
// address, so what Site kept there (the space's 404, or that nothing) still
// stands, and no write to it owes a purge: its birth answers without waiting
// on one. Its first release purges its space as it raises its fence, which
// takes those pages out before it serves anything. A file it published is
// shown, so an app with one, or a write to what it publishes, owes as any
// other does. A file written owes its app's pages whatever its write does to
// the paths the app lists: a file replaced in place leaves the list as it
// was (T-709).
//
// The edge's space pages are for strangers. Signed-in pages read the
// person's current access, so changing a seat leaves the shared pages valid.
//
// A custom domain's own address keeps its pages tagged with its hostname row
// (site.ts `atDomain`), so a domain attached, detached, moved or shown to be
// its owner's purges them, and a detach answers once its pages are gone.
//
// The listings (home and /gallery, site.ts) are the site's, and a write to a
// published app owes them only when it changes what they show of it
// (`LISTING`, T-143236): a purge empties them in every colo, and agents
// release published examples many times an hour.
//
// A delete owes what the entity it took could have shown: an app, a space, a
// listed row. A row no page shows owes nothing, so neither a sign-in code
// buried nor an effect's finished run purges a page (T-148652): each was a
// purge of every listing, waiting on the account's purge bucket before the
// write answered. Read a row before an explicit delete or a component
// removal that could tombstone it. An unread casualty of a cascade still
// owes a purge.
import type { Bundle, Hook, Plugin, Tx } from '@yaks/graph'
import type { HookContext } from '@yaks/graph/plugin'
import { comps, dead, TOMBSTONE } from '@yaks/graph/bundle'
import { mint } from '@yaks/graph'
import { owe } from '@yaks/effects'
import { after } from '@yaks/fp'
import type { Options } from './store.ts'
import { background, caught } from '@yaks/workerd/defects'
import { APP_PARTS, idOf, publishingOf, SPACE_PARTS } from '../directory.ts'
import { promptly, purge } from '@yaks/workerd/purge'
import {
  appTag,
  cardTag,
  hostTag,
  SITE_TAG,
  spaceTag,
  uploadTag,
} from '@yaks/platform/kept'

// What a row is made of (directory.ts) is what its pages can show, except
// these: an app's draft, its counters, the mark of its last withdrawn upload
// and its gallery listing (but for the pill its space's index shows,
// `indexed`), a space's bills and letters, and the birth stamp the graph
// writes on every row, which an app's ranking reads (directory.ts `ranked`)
// but which no write after its birth changes.
// A part added to either row is purged until it is named here.
let UNSEEN = [
  'created',
  'meter',
  'withdrawn',
  'gallery',
  'code_review',
  'featured',
  'screenshot',
  'notified',
  'seller',
  'fee',
  'budget',
  'starter',
  'visitor_share',
  'files_extra',
  'compute_allowance',
]
// Git backfill attaches history to the release Site already serves. A
// release change also writes the version and source through the release door.
let UNSHOWN_APP = ['draft', 'fence', 'followed', 'commit', 'git_slug']
// A space's routing: which app answers which path, and whether any does.
let ROUTING = ['home', 'trashed', 'former']
// What the kept apex pages show beside apps: the listings (an integration's
// among them, which `published` puts in the integration directory), what
// yaks.app says of each (gallery-row.ts `reputation`: our review, an install,
// the featured mark), and the platform's fee, which /pricing quotes (sell.ts
// `priceAt`).
let LISTED = [
  'gallery',
  'code_review',
  'featured',
  'install',
  'screenshot',
  'integration',
  'published',
  'fee',
]
// What home and /gallery show of a published app beside its listing
// (gallery.ts `shown`): its offer, its title, where it answers, and who may
// open it. A release changes none of these, so it leaves them in the cache.
let LISTING = ['published', 'doc', 'installed', 'demo', ...ROUTING]
let lists = (b: Bundle) =>
  has(b, LISTING) || sets(b.app, ['slug', 'space', 'access'])
// What a space's index lists of an app beside its routing (apps.ts `shelf`):
// its title, its gallery pill and who may open it. Before its first release a
// stranger is shown it only once it publishes a file.
let indexed = (b: Bundle) =>
  has(b, ['doc', 'gallery']) || sets(b.app, ['access'])
let released = (row: Bundle) =>
  !!(row.app as { version?: number | null }).version
let PARTS = [...new Set(['app', 'space', ...APP_PARTS, ...SPACE_PARTS])]
let SHOWN = PARTS.filter((part) => !UNSEEN.includes(part))

// How long the purge after a write's commit has before its stored run purges
// the same tags itself (ms): past the Purger's wait for its bucket's tokens.
export let PURGING = 60_000
let iso = (ms: number) => new Date(ms).toISOString()

let has = (b: Bundle, names: string[]) => names.some((name) => name in b)
let sets = (comp: unknown, props: string[]) =>
  !!comp && typeof comp == 'object' && props.some((p) => p in comp)
// Whether a patch lowers a release fence: the release's commit, or its
// refusal, which shows nothing.
let lowers = (b: Bundle) =>
  sets(b.app, ['fence']) && (b.app as { fence: unknown }).fence == null
// Whether a patch leaves an app that shows nothing: never released, and
// publishing no file.
let unshown = (b: Bundle, row: Bundle) =>
  !released(row) && !('publishing' in b) &&
  !publishingOf(row.publishing as { paths?: string | null }).length
// Whether an app's row has a chosen screenshot.
let shot = (row: Bundle) =>
  !!(row.screenshot as { blob?: string | null } | undefined)?.blob
// A custom domain's row: what its own address answers (site.ts `atDomain`).
let DOMAIN = ['hostname', 'verified']
// Whether an entity as it stands holds anything a page shows.
let shown = (row: Bundle) => has(row, [...SHOWN, ...LISTED, 'hostname'])
// Whether a patch writes something a page could show.
let shows = (b: Bundle) =>
  SHOWN.some((part) =>
    part in b &&
    (part != 'app' || b.app == null ||
      Object.keys(b.app).some((p) => !UNSHOWN_APP.includes(p)))
  )

/**
 * The tags a committed batch made wrong, given the rows it left (`rows`
 * reads them back).
 *
 * ```ts
 * import { owed } from './pages-graph.ts'
 * import { assertEquals } from '@std/assert'
 * let rows = async (eids: string[]) =>
 *   eids.map((eid) => ({
 *     entity: { eid },
 *     app: { slug: 'a', space: 's', version: 1 },
 *   }))
 * assertEquals(
 *   await owed([{ entity: { eid: 'x' }, app: { source: 'r2' } }], rows),
 *   ['app:x'],
 * )
 * assertEquals(
 *   await owed([{ entity: { eid: 'x' }, rooted: {} }], rows),
 *   ['app:x'],
 * )
 * assertEquals(
 *   await owed([{ entity: { eid: 'x' }, app: { slug: 'b' } }], rows),
 *   ['space:s'],
 * )
 * assertEquals(
 *   await owed([{ entity: { eid: 'x' }, app: { draft: 'd' } }], rows),
 *   [],
 * )
 * // A file published or unpublished at an app's address, which lists it.
 * assertEquals(
 *   await owed([{ entity: { eid: 'x' }, publishing: { paths: '["p"]' } }], rows),
 *   ['app:x'],
 * )
 * // A file replaced in place, which leaves its app's paths as they were.
 * let files = async (eids: string[]) =>
 *   eids.map((eid) => ({ entity: { eid }, public_file: { app: 'x', path: 'p' } }))
 * assertEquals(
 *   await owed([{ entity: { eid: 'f' }, public_file: { sha: 'b' } }], files),
 *   ['app:x'],
 * )
 * // A release's commit: its pages went as its fence rose.
 * assertEquals(
 *   await owed([{ entity: { eid: 'x' }, app: { version: 2, fence: null } }], rows),
 *   [],
 * )
 * // An app born, or anything else before its first release: it shows nothing.
 * let unreleased = async (eids: string[]) =>
 *   eids.map((eid) => ({
 *     entity: { eid },
 *     app: { slug: 'b', space: 's', version: 0 },
 *   }))
 * let born = { entity: { eid: 'y' }, app: { slug: 'b', space: 's', version: 0 } }
 * assertEquals(await owed([born], unreleased), [])
 * // Until it publishes a file there, which its space's index lists.
 * assertEquals(
 *   await owed([{ entity: { eid: 'y' }, publishing: { paths: '["p"]' } }], unreleased),
 *   ['space:s'],
 * )
 * // A published app's release moves its card, and nothing the listings say;
 * // retitling it changes them.
 * let offered = async (eids: string[]) =>
 *   eids.map((eid) => ({
 *     entity: { eid },
 *     app: { slug: 'a', space: 's', version: 2 },
 *     published: { name: 'a' },
 *   }))
 * let release = { entity: { eid: 'x' }, app: { version: 2, source: 'r', fence: null } }
 * assertEquals(await owed([release], offered), ['card:x'])
 * assertEquals(
 *   await owed([{ entity: { eid: 'x' }, doc: { title: 'b' } }], offered),
 *   ['site', 'space:s'],
 * )
 * // A seat changes what the kernel serves to one person.
 * let seats = async (eids: string[]) =>
 *   eids.map((eid) => ({ entity: { eid }, member: { space: 's', person: 'p' } }))
 * assertEquals(await owed([{ entity: { eid: 'm' }, member: { role: 'owner' } }], seats), [])
 * // A custom domain attached, moved or shown to be its owner's: what its
 * // own address answers.
 * let domain = async (eids: string[]) =>
 *   eids.map((eid) => ({ entity: { eid }, hostname: { name: 'her.com', serves: 'x' } }))
 * assertEquals(await owed([{ entity: { eid: 'h' }, hostname: { to: null } }], domain), ['host:h'])
 * assertEquals(await owed([{ entity: { eid: 'h' }, verified: { at: 'now' } }], domain), ['host:h'])
 * // A new fee changes what /pricing quotes.
 * assertEquals(await owed([{ entity: { eid: 'm' }, fee: { bps: 250 } }], offered), ['site'])
 * // A delete owes every page its entity could have been on, unless it was
 * // one no page shows.
 * let buried = { entity: { eid: 'c' }, tombstone: {} }
 * assertEquals(await owed([buried], rows), ['site', 'app:c', 'space:c', 'host:c'])
 * assertEquals(await owed([buried], rows, new Set(['c'])), [])
 * ```
 */
export let owed = (
  applied: Bundle[],
  rows: (eids: string[]) => Bundle[] | Promise<Bundle[]>,
  quiet: ReadonlySet<string> = new Set(),
): string[] | Promise<string[]> => {
  let transfers = applied.filter((b) =>
    b.app_transfer_answer && (b.app_transfer_answer as { slugs?: string }).slugs
  )
  let touched = applied.filter((b) =>
    !b.tombstone &&
    (shows(b) ||
      has(b, ['gallery', 'public_file', 'withdrawn', ...DOMAIN]))
  )
  let eids = [...new Set([...transfers, ...touched].map((b) => b.entity.eid))]
  return after(eids.length ? rows(eids) : [], (found) => {
    let now = new Map(found.map((row) => [row.entity.eid, row]))
    let tags = new Set<string>()
    for (let b of transfers) {
      let transfer = now.get(b.entity.eid)?.app_transfer as
        | { from: string; app: string }
        | undefined
      if (!transfer) continue
      tags.add(spaceTag(idOf(transfer.from)))
      tags.add(appTag(idOf(transfer.app)))
    }
    let gone = applied.filter((b) => b.tombstone && !quiet.has(b.entity.eid))
    if (gone.length || applied.some((b) => has(b, LISTED))) tags.add(SITE_TAG)
    for (let b of gone) {
      tags.add(appTag(b.entity.eid))
      tags.add(spaceTag(b.entity.eid))
      tags.add(hostTag(b.entity.eid))
    }
    for (let b of touched) {
      let row = now.get(b.entity.eid)
      let file = row?.public_file as
        | { app: string | { eid: string } }
        | undefined
      if (file && 'public_file' in b) tags.add(appTag(idOf(file.app)))
      if (row?.hostname && has(b, DOMAIN)) tags.add(hostTag(b.entity.eid))
      if (row?.app) {
        if ('withdrawn' in b) tags.add(uploadTag(b.entity.eid))
        if ((row.published || 'published' in b) && lists(b)) tags.add(SITE_TAG)
        // A card with no screenshot points where its files say (gallery.ts
        // `CARD`), so a release of a published app moves it.
        if (row.published && sets(b.app, ['source']) && !shot(row)) {
          tags.add(cardTag(b.entity.eid))
        }
        if (unshown(b, row)) continue
        let app = row.app as { space: string | { eid: string } }
        if (
          has(b, ROUTING) || sets(b.app, ['slug', 'space']) || indexed(b) ||
          'publishing' in b && !released(row)
        ) {
          tags.add(spaceTag(idOf(app.space)))
        } else if (shows(b) && !lowers(b)) tags.add(appTag(b.entity.eid))
      } else if (row?.space) {
        if (sets(b.space, ['slug']) || has(b, ROUTING)) tags.add(SITE_TAG)
        if (shows(b)) tags.add(spaceTag(b.entity.eid))
      }
    }
    return [...tags]
  })
}

// Removing the last substantive component also tombstones the row.
let losing = (bundles: Bundle[]) => [
  ...new Set(
    bundles
      .filter((b) => dead(b) || comps(b).some(([, comp]) => comp === null))
      .map((b) => b.entity.eid),
  ),
]

export let plugins = (_host: unknown, options: Options): Plugin[] => {
  // Each attempt's deleted entities that held nothing a page shows, read
  // while they stand and heard by the same attempt's effect.
  let quiet = new WeakMap<object, Set<string>>()
  let quietened: Hook = (bundles, tx, _err, context) => {
    let at = context?.transaction
    let { env, meta } = options.store
    if (!at || !meta || !env.PURGER) return bundles
    let losses = losing(bundles)
    if (!losses.length) return bundles
    return after(tx.get(losses), (rows) => {
      quiet.set(
        at,
        new Set(rows.filter((r) => !shown(r)).map((r) => r.entity.eid)),
      )
      return bundles
    })
  }
  // What each attempt owes the edge, worked out in its transaction (`owes`)
  // and purged after its commit (`effect`): the gallery cards, which no
  // access decides, and the rest, kept as the `page_purge` row `eid`.
  let owing = new WeakMap<
    object,
    { cards: string[]; rest: string[]; eid: string }
  >()
  let keys = [
    ...new Set([
      ...PARTS,
      ...LISTED,
      'public_file',
      'withdrawn',
      ...DOMAIN,
      TOMBSTONE,
    ]),
  ]
  let owes: Hook = Object.assign(
    (applied: Bundle[], tx: Tx, _err?: unknown, context?: HookContext) => {
      let { env, meta } = options.store
      let at = context?.transaction
      if (!at || !meta || !env.PURGER) return applied
      return after(
        owed(applied, (eids) => tx.get(eids), quiet.get(at)),
        (tags) => {
          if (!tags.length) return applied
          let cards = tags.filter((tag) => tag.startsWith('card:'))
          let rest = tags.filter((tag) => !tag.startsWith('card:'))
          let eid = mint()
          owing.set(at, { cards, rest, eid })
          if (!rest.length) return applied
          let now = options.store.now()
          return after(
            tx.patch([{
              entity: { eid },
              page_purge: { tags: rest.join(','), at: iso(now) },
            }]),
            () =>
              after(
                owe(tx, context, 'purge_pages', eid, iso(now + PURGING)),
                () => applied,
              ),
          )
        },
      )
    },
    { keys },
  )
  let effect: Hook = Object.assign(
    async (
      applied: Bundle[],
      _tx: Tx,
      _err?: unknown,
      context?: HookContext,
    ) => {
      let { env, graph } = options.store
      let owes = context?.transaction && owing.get(context.transaction)
      if (!owes) return applied
      if (owes.cards.length) {
        background(
          purge(env.PURGER, owes.cards).catch((e) =>
            caught(e, { request: 'gallery card purge' })
          ),
        )
      }
      if (!owes.rest.length) return applied
      // A purge refused here is its stored run's to purge again, and to
      // report once it stays undone (./pages-effects.ts). One the account's
      // bucket holds back lands behind the answer, as its run would.
      let { whole, landed } = promptly(env.PURGER, owes.rest)
      let booked = whole.then(
        () => graph.book([{ entity: { eid: owes.eid }, $delete: true }]),
        () => {},
      ).then(() => {})
      if (await landed.catch(() => true)) await booked
      else {
        background(
          booked.catch((e) => caught(e, { request: 'page purge landed' })),
        )
      }
      return applied
    },
    { keys },
  )
  return [{
    name: 'yak/pages',
    admission: () => true,
    // What `quietened` reads, gathered with the batch.
    wants: (bundles) => {
      let { env, meta } = options.store
      if (!meta || !env.PURGER) return []
      let losses = losing(bundles)
      return losses.length ? [{ eids: losses }] : []
    },
    hooks: { precondition: quietened, commit: owes, effect },
  }]
}
