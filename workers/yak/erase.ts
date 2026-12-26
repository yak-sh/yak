import { childrenOf, lentStore } from './machine.ts'
import { gitLoan, held } from '@yaks/directory/directory-git'
import {
  type Doomed,
  doomed,
  going,
  nobodys,
  refused as blocked,
  returnsOf,
} from '@yaks/directory/erase'
export {
  type Doomed,
  doomed,
  door,
  going,
  keeping,
  kept,
  letter,
  LIFE,
  naming,
  nobodys,
  restoredAddress,
  restoredWords,
  type Ticket,
  ticket,
  ticketed,
  went,
} from '@yaks/directory/erase'
import { type Row as DirRow } from '@yaks/platform/directory-row'
import { platformSpace, protectedSpace } from '@yaks/platform/names'
import { declarationsPrefix, releasesPrefix } from '@yaks/blob/file-root'
import { ownedPrefix } from '@yaks/blob/file-root'
import { rehomed } from '@yaks/store/rehomed'
import { storagePrefixes } from '@yaks/billing/space-held'
// Deletion first keeps a recoverable trash mark. App stores, files and shared
// names go when the mark's date comes (@yaks/store/trash-expiry), on the
// daily sweep, or sooner by an owner's confirmed purge.
import { r2RawObjects } from '@yaks/platform/bucket'
import { purgeParts } from '@yaks/blob'
import { blobPrefix, receiptPrefix, uploadPrefix } from '@yaks/blob/blob-prefix'
import { type Bundle, dead, minted } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { erasure } from '@yaks/store/erasure'
import { due, goes, goesOn } from '@yaks/store/trash-expiry'
import { declarationOf, keepDeclaration, releasedDoc } from './declaration.ts'
import { sandboxed } from '@yaks/platform/installs'
import { isTestAddress, isTestNumber } from '@yaks/platform/bots'
import {
  CENSUS,
  censusOf,
  expendable,
  idleSpaces,
  inactive,
  type Row,
} from '@yaks/admin/idle-spaces'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { outbox, rowsAt, rowsNamed } from '@yaks/directory/erasure-outbox'
import {
  type Credential,
  eraseCredential,
  purgeCredential,
  trashedCredential as credentialKind,
} from '@yaks/connections/credential-trash'
import type { Address } from '@yaks/backup/exclusions'
import type { TrashPiece } from '@yaks/directory/effects'
import { type Given, VISITS, visits } from '@yaks/visits/visits'
import { ledgerOf } from './visit.ts'
import type { Kind } from '@yaks/dashboard/confirm-kind'
import { purgeTunnel } from './tunnel.ts'
import { wiped } from './build-door.ts'
import { reachChanged, toolsOf, viewsMoved } from './declared.ts'
import {
  addresses,
  appStore,
  clamped,
  type Directory,
  directory,
  draftStore,
  idOf,
  lineOf,
  type PhoneLine,
  ranked,
  storeName,
} from './directory.ts'
import type { App, Space, Trashed } from '@yaks/platform/directory-types'
import * as dirPart from './directory.ts'
import { drop } from '@yaks/cloudflare/app-scripts'
import { deleteBindings } from '@yaks/directory/app-bindings'
import { reachable, release } from './domains.ts'
import { dropZone } from './domain-zone.ts'
import { domainMail, spaceMail } from './mail-domains.ts'
import { bound, type Env } from './env.ts'
import { hasAppAccount } from '@yaks/cloudflare/app-scripts'
import { apex, type Host as HostEnv } from '@yaks/platform/host'
import { purgedAll } from './sandbox.ts'
import { type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { storeOf } from './speaks.ts'
import { cleared } from './sample.ts'
import { answered } from '@yaks/store/meta'
import { plans } from './payments.ts'
import { type Pinner, versions } from '@yaks/release/release-record'
import { own } from '@yaks/platform/versions'
import { contentOf, holding, pruned } from '@yaks/release/written'
import {
  deleted,
  owing,
  purgedPrefix,
  retiring,
  retiringPrefix,
} from '@yaks/blob/retirement'
import { refuse } from '@yaks/tools/arguments'
import { returnNumber, returnWork } from '@yaks/phone/number-release'
import { keeping } from './numbers.ts'
import { caught } from '@yaks/workerd/defects'
import { delivered, type Rows } from '@yaks/directory/trash'
import { eraseAppGit, heldInGit } from '@yaks/git/app-source'
import { commitsOf } from '@yaks/git/app-collect'
import { retiringCommits } from '@yaks/git/app-history'
import { SHA } from '@yaks/blob/pin'
import {
  and,
  eq,
  every,
  joined,
  type Line,
  line,
  list,
  stringify,
  sub,
  whole,
} from '@yaks/query'

export let refused = (space: Space, env: HostEnv): Promise<string> =>
  blocked(space, env, plans)

// Erasing one app from retained trash, as a person
// confirms it (@yaks/identity/confirm). Two steps, and an agent takes at most the first:
// app_delete puts it in the trash, and app_erase asks. The door names the app
// by eid, because a trashed app's slug may already be another app's.
export let trashedApp: Kind<App, Env> = {
  kind: 'app',
  find: async (dir, space, eid) => {
    let found = await dir.binned(space, eid)
    return found?.space == space.eid ? found : null
  },
  typed: (a) => a.slug,
  title: (a) => `Erase ${a.title || a.slug} for good?`,
  until: (a) =>
    goesOn(a.trashed)
      ? `If you do nothing, it is erased on ${goesOn(a.trashed)}.`
      : 'It stays in the trash until restored or an owner confirms erasure.',
  stop: (a) =>
    a.trashed ? '' : `${a.slug} is not in the trash. An app is erased only ` +
      'from the trash: delete it first, then choose permanent erasure separately.',
  lines: (space, a, env) => [
    `${a.title || a.slug} (${a.slug}), from ${space.slug}.${apex(env)}'s trash`,
    'its files, its versions and everything it saved',
  ],
  press: (a) => `Erase ${a.slug} forever`,
  act: async (env, dir, space, a, who) => {
    let files = await erased(env, dir, space, a, who)
    return `${a.slug} is erased from ${space.slug}'s trash: ${files} ${
      files == 1 ? 'file' : 'files'
    } and everything it saved.`
  },
}

// Where the directory keeps which bucket keys are owed to the trash.
let filesOf = (env: Env) => ({
  read: (query: Line) => meta(env).query(query),
  apply: (entities: Bundle[]) => meta(env).apply(entities, KERNEL),
})

// Ordinary cleanup retains bytes. Only a person's confirmed purge removes them.
let swept = (
  env: Env,
  prefix: string,
  owner: string,
  purge = false,
  except: string[] = [],
) => {
  let ledger = filesOf(env)
  let blobs = r2RawObjects(env.BLOBS)
  return purge
    ? purgedPrefix(ledger, blobs, prefix, except)
    : retiringPrefix(ledger, blobs, prefix, owner)
}

// App-owned bytes stay beneath the space's handle across address changes.
let under = (space: Space, app?: App) =>
  app ? `${ownedPrefix(space, app)}/` : `${space.store}/`

// A visitor's store gone (@yaks/visits/visits): what it saved, its uploads,
// and the record on its browser's edge that sent them there, last, so a purge
// that dies halfway remains available for an explicit retry. Their next write
// at the app starts a store afresh from its sample.
export let unvisited = async (
  env: Env,
  { eid, visit }: Given,
  purge = false,
) => {
  if (purge) {
    await purgeParts(r2RawObjects(env.BLOBS), env.BLOBS, {
      prefix: visit.blobs,
      ledger: uploadPrefix(visit.blobs),
    })
  }
  await cleared(env, visit.store)
  // Only ever a visitor's own prefix: an empty one would be the whole bucket.
  if (visit.blobs.startsWith(VISITS) && visit.blobs != VISITS) {
    await swept(env, visit.blobs, eid, purge)
    await swept(env, uploadPrefix(visit.blobs), eid, purge)
  }
  await meta(env).apply([{ entity: { eid }, visit: null }], KERNEL)
}

// One app's storage emptied — its bytes, the worker script that answers for
// it, and the store that holds what it saved. Everything but the row, which
// is the caller's to bury after confirmed purge; a space's death cascades to
// it. Answers the file paths the editor saw before erasure, so
// the caller can say how many files a person wrote.
export let emptied = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
  purge = false,
) => {
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let files = own(await holding(r2RawObjects(env.BLOBS), dir, app))
  if (purge) {
    // Its files' bytes are shared by content, so they are owed here and go once
    // a sweep finds nothing else naming them.
    await owing(
      filesOf(env),
      await contentOf(dir, r2RawObjects(env.BLOBS), under(space, app), app),
      app.eid,
    )
    await purgeParts(r2RawObjects(env.BLOBS), env.BLOBS, {
      prefix: blobPrefix(space, app),
      ledger: uploadPrefix(blobPrefix(space, app)),
    })
  }
  // The app's own code, which is not in the bucket: a script left in the
  // dispatch namespace would still answer at an address nothing stands at.
  if (hasAppAccount(env)) {
    if (app.script) await drop(env, app.script, true)
    await drop(env, storeName(space, app), true)
    for (let v of await versions(dir, app)) {
      if (v.script && v.script != app.script) await drop(env, v.script, true)
    }
    await drop(env, `app-${app.eid}-r-${(app.version ?? 0) + 1}`, true)
  }
  await deleteBindings(env, meta(env), app)
  await swept(env, under(space, app), app.eid, purge)
  // Uploads beside its files went with them; a store it was given at
  // adoption keeps its uploads where the store was born.
  if (!blobPrefix(space, app).startsWith(under(space, app))) {
    await swept(env, blobPrefix(space, app), app.eid, purge)
  }
  await swept(env, releasesPrefix(space, app), app.eid, purge)
  await swept(env, declarationsPrefix(space, app), app.eid, purge)
  await swept(env, receiptPrefix(app), app.eid, purge)
  await swept(env, uploadPrefix(blobPrefix(space, app)), app.eid, purge)
  // The store is named for where the app was born (directory.ts storeName),
  // so emptying it is what keeps a later app at the same address from waking
  // up in this one's graph.
  let r = await storeOf(env.STORE, storeName(space, app))('/', {
    method: 'DELETE',
  }, { ...vouched(who), 'x-yak-kernel': '1' })
  if (!r.ok) throw new Error(await r.text())
  await r.body?.cancel()
  if (app.demo) await cleared(env, app.demo.store)
  for (let given of await visits(ledgerOf(env), { app: app.eid })) {
    await unvisited(env, given, purge)
  }
  return files
}

// A confirmed purge also removes recoverable copies of the rows it buried.
let purgedRows = (dir: Directory, rows: Bundle[], eids: string[] = []) =>
  dir.purgeTrashEntities([
    ...new Set([
      ...eids,
      ...rows.filter(dead).map((b) => b.entity.eid),
    ]),
  ])

// The act. Everything outside the directory first, the space row last; what
// it answers is what the person is told went.
export let erase = async (
  env: Env,
  dir: Directory,
  d: Doomed,
  who: Who,
) => {
  let no = await refused(d.space, env)
  if (no) throw refuse('access', no)
  if (!d.space.trashed) {
    await trashSpace(env, dir, d.space, who)
    return { files: 0, apps: 0, hosts: 0, trashed: true }
  }
  await claimed(env, dir, d.space.eid, d.space.trashed, who, [
    { kind: 'space', id: d.space.eid },
    ...d.apps.map(({ eid }) => ({ kind: 'app', id: eid })),
  ])
  // Cloudflare before anything else, and only if it can be reached: a domain
  // whose row we buried and whose custom hostname we did not is a billable
  // hostname nothing here remembers (T-33038 domain_detach holds the same
  // order for one domain).
  let hosts = going(d)
  if (hosts.length) reachable(env)
  for (let host of hosts) {
    await release(env, host.name)
    await domainMail(env).remove(host.mail)
  }
  // Their zones too, before the rows that say whose they are die with the
  // space: a zone no row names is one nobody can connect again.
  for (let name of d.zones) await dropZone(env, d.space.eid, name)
  await purgeTunnel(env, dir, d.space, who)
  // And the mail domains at its subdomains, each one of the plan's.
  await spaceMail(env, dir).remove(d.space)
  let files = 0
  for (let app of d.apps) {
    files += (await emptied(env, d.space, app, who, true)).length
  }
  // And whatever else stands under the space's own name — bytes an app that
  // was deleted before this tool existed left behind, or a delete that died
  // halfway and is being finished now. The slug is about to be somebody
  // else's; this is the owner's confirmed permanent purge.
  let departed = (await dir.departedApps(d.space)).flatMap((app) =>
    storagePrefixes(d.space, app)
  )
  await swept(env, under(d.space), d.space.eid, true, departed)
  // What the space kept outside the graph, and therefore outside the cascade
  // below: the Operator's store, in an object of its own keyed by the eid
  // (build.ts), and each member's workbench (sandbox.ts, same key). `/privacy` says both go with the space. Before the
  // row, like everything else here — a wipe that throws leaves the space still
  // named, and asking again finishes it, where the other order would leave a
  // transcript nothing points at and nobody can ask about again.
  await wiped(env, d.space.eid)
  await purgedAll(env, d.space)
  // The row that says the space exists. Its death cascades in the store to
  // every app, deploy, hostname and membership that named it (the platform
  // contract's `death = "cascade"`), so this one tombstone buries the
  // directory's whole record of the space — and frees the slug, which is
  // unique across the platform and now belongs to nobody.
  // Keep the carrier work in the same commit as the space's death. A line
  // stays held until the carrier confirms its return, even past its space.
  let returns =
    (await Promise.all(d.lines.map((l) => returnWork(keeping(env), l.eid))))
      .flat()
  let at = new Date().toISOString()
  let commits = await commitsOf(
    held(meta(env), true),
    d.apps.map((app) => app.eid),
    [d.space.eid],
  )
  let gone = await dir.stamp({
    entities: [
      ...returns,
      ...retiringCommits(commits, d.space.eid),
      // In the same commit as the space's death, for place_domains to move.
      ...d.bought.map((b) => ({
        entity: { eid: b.eid },
        domain_unplaced: { person: d.person ?? who.person, at },
      })),
      // A bought domain's hostnames leave the space before it dies, so its
      // death doesn't take them.
      ...d.hosts.filter((h) => !hosts.includes(h)).map((h) => ({
        entity: { eid: h.eid },
        hostname: { space: null, serves: null, to: null },
      })),
      { entity: { eid: d.space.eid }, tombstone: {} },
      erasure(
        'space',
        d.space.eid,
        d.space.eid,
        nowOf(env),
        d.space.trashed,
      ),
      ...d.apps.map((a) =>
        erasure('app', a.eid, d.space.eid, nowOf(env), a.trashed)
      ),
      ...hosts.filter((h) => !h.space).map((h) => ({
        entity: { eid: h.eid },
        tombstone: {},
      })),
    ],
  }, vouched(who))
  await purgedRows(dir, gone, [
    d.space.eid,
    ...d.apps.map((a) => a.eid),
    ...hosts.map((h) => h.eid),
  ])
  // Everyone who was in it just lost every view its apps declared
  // (declared.ts, T-33004) — the same move being removed from a space makes.
  // A newcomer who was in it now holds nothing, and goes with it.
  for (let m of d.members) {
    await reachChanged(env, m.person)
    await vacated(env, dir, m.person, who)
  }
  await finished(env, dir, d.space.eid)
  return {
    files,
    apps: d.apps.length,
    hosts: hosts.length,
    returning: d.lines.map((l) => l.number),
  }
}

// ---- the trash: deleted, and brought back (T-34430, T-34431) ----
//
// Jeff, 2026-09-05: "can deleted apps be brought back if done by mistake?" —
// "there should be a grace period. like a 30 day trash". What a person deletes
// is erased 30 days later (M-679). What a sweep put here has no date and is
// kept (@yaks/store/trash-expiry). `app_delete`
// keeps everything and writes one word on the app row (vocab.ts `trashed`),
// and every reader of an app asks it: the web serves nothing, the roster
// drops its tools and views, the front page is not it, its mail bounces, and
// its store fires none of its wakes (graph.ts `tick`).
// Nothing is copied anywhere and nothing is moved — which is what makes
// `app_restore` exact rather than approximate.
//
// A space wears the same word one row up (T-34431), and the readers that ask
// an app ask its space first: every hostname of a trashed space answers the
// platform's 404, every app in it leaves every roster at once, its mail
// bounces and its slug is held. One mark rather than a mark per app, because
// a restore has to put the space back exactly as it was — including which of
// its apps were already in the trash of their own.
//
// A trashed app frees its owner-scoped slug. Space addresses and shared
// names remain held so restoration cannot give a person's address away.

// What an app's coming or going does to everyone's resource list (T-33004): a
// trashed app's views leave it and a restored one's rejoin it, so both ask the
// same question of its store — did any command of its own draw in a page — and
// the space is told only when one did.
//
// The tool list is not asked about any more (T-34541): an app's commands live
// inside `command`, which is there whether or not the app is, so nothing an
// app does moves a tool name.
export let rostered = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
) => {
  let had = await toolsOf(env, space, app)
  if (Object.values(had).some((t) => t.view)) {
    await viewsMoved({ env, dir }, space)
  }
}

// The word on, or off. `trashed: {}` is the ask, and the store dates it and
// signs it (@yaks/directory/trash-graph, the `trashed` rule) the way it dates a
// birth — so a caller never carries a clock. `trashed: null` drops the whole
// component, which is the whole of a restore — every other word the row wears
// was never touched, and that is what makes a restore exact rather than a
// rebuild. A person's delete also says when its thing goes (`until`). A restore
// holds only while no erasure has begun, so nothing comes back half erased.
let mark = (
  dir: Directory,
  eid: string,
  who: Who,
  trashed: { until?: string } | null,
  declarations: Bundle[] = [],
) =>
  dir.stamp({
    entities: [{
      entity: { eid },
      trashed,
      ...trashed ? {} : { $was: { trashed: { erasing: null } } },
    }, ...declarations],
  }, vouched(who)).catch((error) => {
    if (trashed || !(error instanceof Stale) || error.comp != 'trashed') {
      throw error
    }
    throw refuse(
      'conflict',
      'Its 30 days in the trash are over and it is being erased, so it can ' +
        'no longer be restored.',
    )
  })

let nowOf = (env: Pick<Env, 'CLOCK'>) => env.CLOCK?.now() ?? Date.now()

// Take a trashed thing for erasure before anything of it goes. A restore that
// lands first wins, and one that comes later is refused. The claim stands
// through a failure, so the next sweep finishes the erasure. What a restored
// backup must leave out (`gone`) is recorded in the same commit.
let claimed = async (
  env: Env,
  dir: Directory,
  eid: string,
  trashed: Trashed | null | undefined,
  who: Who,
  gone: Address[] = [],
) => {
  let claim: Bundle[] = trashed && !trashed.erasing
    ? [{
      entity: { eid },
      trashed: { erasing: new Date(nowOf(env)).toISOString() },
      $was: { trashed: { at: token(trashed.at), erasing: null } },
    }]
    : []
  let box = gone.length ? excluding(env, dir) : undefined
  if (box) await box.record(eid, gone, claim, vouched(who))
  else if (claim.length) await dir.stamp({ entities: claim }, vouched(who))
}

// Where erasures are recorded for a restored backup to leave out, when they are.
let excluding = (env: Env, dir: Directory) =>
  env.BACKUP_ERASURES == '1'
    ? outbox({
      read: (query) => meta(env).query(query, { live: true }),
      apply: (entities, headers) => dir.stamp({ entities }, headers),
    }, { now: () => nowOf(env) })
    : undefined

// The erasure itself is over, so failing to say so fails nobody: the day's
// sweep says it again.
let finished = async (env: Env, dir: Directory, of: string) => {
  try {
    await excluding(env, dir)?.finish(of)
  } catch (why) {
    caught(why, { request: 'finish a backup erasure' })
  }
}

// The saved copies an erasure cut off after its row died left behind: every row
// that died in the same commit and has not come back.
let leftovers = async (env: Env, dir: Directory, eids: string[]) => {
  let died = new Set(eids)
  for (let after: string | undefined;;) {
    let page = await dir.trash(eids, { limit: 100, after })
    for (let { bundles } of page) {
      let whole = bundles.some((b) =>
        eids.includes(b.entity.eid) && (b.app || b.space || b.person)
      )
      if (whole) { for (let b of bundles) died.add(b.entity.eid) }
    }
    if (page.length < 100) break
    after = page.at(-1)!.id
  }
  let all = [...died]
  for (let n = 0; n < all.length; n += 50) {
    let some = all.slice(n, n + 50)
    let back = new Set(
      (await meta(env).query(line`.entity.eid=${some}`, { live: true }))
        .filter((b) => !dead(b)).map((b) => b.entity.eid),
    )
    await dir.purgeTrashEntities(some.filter((eid) => !back.has(eid)))
  }
}

/** Erasing a saved credential, recorded for a restored backup to leave out. It
 * is named by its stored bytes, which an older backup may hold as the current
 * value, before the saved version had an id. */
export let trashedCredential: Kind<Credential, Env> = {
  ...credentialKind,
  act: async (env, dir, _space, one, who) => {
    let box = excluding(env, dir)
    if (!box) return eraseCredential(env, dir, one, who)
    if (!one.digest) {
      caught(new Error('a saved credential has no digest to record'), {
        request: 'record a backup erasure',
      })
      return eraseCredential(env, dir, one, who)
    }
    let gone = [{ kind: 'credential', id: `${one.eid}/${one.digest}` }]
    let said = await eraseCredential(
      env,
      dir,
      one,
      who,
      (work) => box.record(one.id, gone, work, vouched(who)),
    )
    await finished(env, dir, one.id)
    return said
  },
}

/** A released number uses the same trash mark and sweep as apps. */
export let trashNumber = (
  dir: Directory,
  line: PhoneLine,
  who: Who,
  now: number,
  declarations: Bundle[] = [],
) =>
  line.trashed
    ? Promise.resolve()
    : mark(dir, line.eid, who, { until: goes(now) }, declarations)

/** Restore the held number at its retained assignment. */
export let untrashNumber = (dir: Directory, line: PhoneLine, who: Who) =>
  mark(dir, line.eid, who, null)

// An app's borrowed words move to their borrowers as it goes (@yaks/store
// rehomed.ts).
let rehoming = (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
): Promise<Bundle[]> =>
  rehomed(space, app, {
    apps: () => dir.apps(space),
    declared: (one) => declarationOf(env, space, one),
    uses: (one) =>
      appStore(env.STORE, space, one).consume('/uses', async (r) => {
        if (!r.ok) throw await answered(r)
        return await r.json() as Record<string, string>
      }),
    released: (one) => releasedDoc(dir, r2RawObjects(env.BLOBS), one),
    redeclare: async (one, release, { vocab, tools }, uses) => {
      let draft = draftStore(env.STORE, space, one, release)
      let slot = (path: string, value: unknown) =>
        draft.consume(
          path,
          async (r) => {
            if (!r.ok) throw await answered(r)
            return await r.json()
          },
          { method: 'POST', body: JSON.stringify(value) },
          vouched(who),
        )
      await slot('/vocab', vocab)
      await slot('/uses', uses)
      await keepDeclaration(env, space, one, release, {
        tools,
        vocab: await draft.consume('/vocab', async (r) => {
          if (!r.ok) throw await answered(r)
          return await r.json()
        }),
      })
    },
  })

// The bytes keep their identity; the address returns to the space immediately.
export let trash = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
) => {
  let declarations = await rehoming(env, dir, space, app, who)
  // One already in the trash keeps the date it has, or its having none.
  let until = app.trashed ? {} : { until: goes(nowOf(env)) }
  await mark(dir, app.eid, who, until, [{
    entity: { eid: app.eid },
    app: { slug: null, files: ownedPrefix(space, app) },
    untrashed: null,
    former: addresses([
      app.slug,
      ...app.slugs.filter((slug) => slug != app.slug),
    ]),
  }, ...declarations])
  await viewsMoved({ env, dir }, space)
}

// And out of it. Both doors call this, the tool and the space page's form.
// `untrash` rather than `restore` because app_files already owns that word
// for putting an app's files back, and these are two different acts on the
// same app.
export let untrash = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
  slug?: string,
) => {
  let to = slug ?? app.slug
  if (!slug) {
    for (let n = 2;; n++) {
      let taken = await dir.app(space, to)
      if (!taken || taken.trashed || taken.eid == app.eid) break
      let suffix = `-${n}`
      to = app.slug.slice(0, 63 - suffix.length) + suffix
    }
  }
  let taken = await dir.app(space, to)
  if (taken && taken.eid != app.eid && !taken.trashed) {
    throw refuse(
      'conflict',
      `app ${to} exists in ${space.slug} — choose another slug`,
    )
  }
  if (taken?.trashed && taken.eid != app.eid) {
    await trash(env, dir, space, taken, who)
  }
  await mark(dir, app.eid, who, null, [{
    entity: { eid: app.eid },
    app: { slug: to, files: ownedPrefix(space, app) },
    untrashed: {},
    ...(app.home && await dir.home(space) ? { home: null } : {}),
    former: addresses(
      (await dir.apps(space))
        .filter((one) => !one.trashed && one.eid != app.eid)
        .reduce(
          (slugs, one) =>
            slugs.filter((s) => s != one.slug && !one.slugs.includes(s)),
          app.slugs.filter((s) => s != to),
        ),
    ),
  }, ...await dir.claimApp(space, to, app.eid)])
  await woken(env, [app])
  let restored = { ...app, slug: to, trashed: null }
  await rostered(env, dir, space, restored)
  return restored
}

/** The words a restored app declares that another app serving in its space
 * homes too, by that app's slug: taken while this one was in the trash, they
 * stay that app's for the space (directory.ts `ranked`), and the restored app
 * keeps its own for its own pages and rows. */
export let sharedWords = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
): Promise<Record<string, string[]>> => {
  if (sandboxed(app)) return {}
  let mine = Object.keys(
    (await declarationOf(env, space, app)).vocab.$defs ?? {},
  )
  if (!mine.length) return {}
  let peers = ranked(await dir.apps(space)).filter((one) =>
    one.eid != app.eid && !one.trashed && !sandboxed(one) && one.version
  )
  let by: Record<string, string[]> = {}
  let left = new Set(mine)
  for (let one of peers) {
    let defs = (await declarationOf(env, space, one)).vocab.$defs ?? {}
    let theirs = [...left].filter((name) => name in defs)
    for (let name of theirs) left.delete(name)
    if (theirs.length) by[one.slug] = theirs
  }
  return by
}

// A restore answers once its stores are awake. The mark alone leaves each one
// asleep until the directory's effect delivers it (@yaks/directory/trash
// `delivered`), and meanwhile the directory names the app while its store
// answers a page or a letter that it is in the trash. The effect still runs,
// and stays the delivery that cannot be lost: one that fails here is reported
// and left to it.
let woken = async (env: Env, apps: App[]) => {
  let rows: Rows = {
    get: (eids) =>
      meta(env).query(
        // A tree printed, every eid written as `parse` reads it back.
        whole(stringify(and(eq('entity.eid', list(...eids)), every()))),
        {
          trusted: true,
        },
      ),
  }
  for (let app of apps) {
    await delivered(childrenOf(env.STORE), rows, app.eid)
      .catch((why) => caught(why, { request: 'wake a restored store' }))
  }
}

// Everyone in the space, told their reach moved (declared.ts, T-33004) — the
// same news being added to or removed from a space makes, because that is
// exactly what happened to them: every view every app here declared appeared
// or went. Not `rostered`, which asks one app's store what it declares: the
// whole space went, so nothing is asked and everybody is told.
let reachMoved = async (env: Env, dir: Directory, space: Space) => {
  for (let person of await dir.members(space)) await reachChanged(env, person)
}

// A whole space into the trash, and out of it: the one word on the space row,
// and everyone in it told their views moved. The apps are not touched — not
// their marks, not their stores, not their bytes — so a space that comes back
// comes back with the same apps in the same states it had (`space_restore`,
// tools.ts). A sweep's own trashing is `kept`: it has no date and never
// expires, because no person asked for it.
export let trashSpace = async (
  env: Env,
  dir: Directory,
  space: Space,
  who: Who,
  kept = false,
) => {
  await mark(dir, space.eid, who, kept ? {} : { until: goes(nowOf(env)) })
  await reachMoved(env, dir, space)
}

export let untrashSpace = async (
  env: Env,
  dir: Directory,
  space: Space,
  who: Who,
) => {
  await mark(dir, space.eid, who, null)
  await woken(env, await dir.apps(space))
  await reachMoved(env, dir, space)
}

// One app gone for good: its storage (`emptied` above, the same call a
// space's death makes), then the row that says the app exists — that order,
// because the row is the app. Answers how many of the keys were files a
// person wrote rather than bytes a version pinned (@yaks/platform/versions `own`), which
// is what a delete says back.
export let erased = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
) => {
  await claimed(env, dir, app.eid, app.trashed, who, [
    { kind: 'app', id: app.eid },
  ])
  let declarations = await rehoming(env, dir, space, app, who)
  if (declarations.length) {
    await dir.stamp({ entities: declarations }, vouched(who))
  }
  let files = await emptied(env, space, app, who, true)
  // Every name that opened the app stays with the space, serving nothing. A
  // custom hostname is billed until it is given back, which the domain's own
  // confirmed release and the space's erasure do, both found by its row.
  let aliases = (await dir.hosts(space))
    .filter((h) => h.serves == app.eid && !h.space)
  let gone = await eraseAppGit(
    gitLoan(lentStore(env)),
    held(meta(env), true),
    space,
    app.eid,
    async (guard) =>
      await dir.stamp({
        entities: [
          ...guard ? [guard] : [],
          ...retiringCommits(
            await commitsOf(held(meta(env), true), [app.eid]),
            app.eid,
          ),
          ...aliases.map((h) => ({
            entity: { eid: h.eid },
            hostname: { space: space.eid, to: null },
          })),
          { entity: { eid: app.eid }, tombstone: {} },
          erasure('app', app.eid, space.eid, nowOf(env), app.trashed),
        ],
      }, vouched(who)),
  )
  await purgedRows(dir, gone, [app.eid])
  await finished(env, dir, app.eid)
  return files.length
}

// Kept at this public seam for callers that describe the trash schedule.
export { DAILY } from '@yaks/directory/trash'

// Whoever an expired thing is erased for: the owner who deleted it, or the
// space's first owner where an agent did it for them.
let ownerOf = async (
  dir: Directory,
  space: Space,
  { by }: Trashed,
): Promise<Who> => {
  let owners = await dir.owners(space)
  return {
    person: owners.includes(by) ? by : owners[0] ?? by,
    role: 'owner',
  }
}

/** What the day's trash pass has to do at `now`, a piece at a time: each
 * expired space, number and app to erase, each abandoned space to trash, each
 * recorded erasure left unfinished, and the bytes nothing names. What is in a
 * space that goes is the space's. */
export let trashDue = async (
  env: Env,
  now = new Date(),
): Promise<TrashPiece[]> => {
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let at = now.getTime()
  let spaces = await dir.all()
  let going = new Set<string>()
  for (let space of spaces) {
    let { trashed } = space
    if (!trashed || !due(trashed, at) || protectedSpace(space)) continue
    // One still subscribed waits until its subscription ends.
    if (!await refused(space, env)) going.add(space.eid)
  }
  let standing = new Map(
    spaces.filter((s) => !going.has(s.eid)).map((s) => [s.eid, s]),
  )
  let lines = (await dir.read(
    line`.phone_line&.trashed&!phone_line.returned`,
  )).map(lineOf).filter((held) =>
    standing.has(held.space) && held.trashed && !held.ordering &&
    due(held.trashed, at)
  )
  let apps = (await dir.allApps([...standing.values()])).filter((app) =>
    app.trashed && due(app.trashed, at) &&
    !platformSpace(standing.get(app.space)!)
  )
  // Never the directory itself, whatever its row says: the app that holds
  // every space on the platform is not one a sweep may erase (`refused`
  // above and tools.ts app_delete hold the same line at the doors).
  let idle = (await abandoned(env, now)).filter((eid) => {
    let space = standing.get(eid)
    return space && !protectedSpace(space)
  })
  let cutOff = await excluding(env, dir)?.unfinished(at - 60 * 60_000) ?? []
  let pieces = (kind: TrashPiece['kind'], eids: string[]) =>
    eids.map((eid): TrashPiece => ({ kind, eid }))
  return [
    ...pieces('space', [...going]),
    ...pieces('number', lines.map((l) => l.eid)),
    ...pieces('app', apps.map((a) => a.eid)),
    ...pieces('idle', idle),
    ...pieces('erasure', cutOff.map((e) => e.eid)),
    { kind: 'pins' },
  ]
}

/** Do one piece of the pass, from what stands now: whether anything went. A
 * piece run twice finds its thing gone, or finishes what the first began. */
export let trashed = async (
  env: Env,
  { kind, eid = '' }: TrashPiece,
  now = new Date(),
): Promise<boolean> => {
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  try {
    return await piece[kind](env, dir, eid, now)
  } catch (why) {
    // Restored since it was read: it is not in the trash any more.
    if (why instanceof Stale && why.comp == 'trashed') return false
    throw why
  }
}

type Doing = (
  env: Env,
  dir: Directory,
  eid: string,
  now: Date,
) => Promise<boolean>

let piece: Record<TrashPiece['kind'], Doing> = {
  space: async (env, dir, eid, now) => {
    let space = await dir.at(eid)
    if (
      !space?.trashed || !due(space.trashed, now.getTime()) ||
      protectedSpace(space) || await refused(space, env)
    ) return false
    let who = await ownerOf(dir, space, space.trashed)
    await erase(
      env,
      dir,
      await doomed(dir, space, who.person ?? undefined),
      who,
    )
    return true
  },
  number: async (env, dir, eid, now) => {
    let [row] = await dir.read(
      line`.entity.eid=${eid}&.phone_line&.trashed&!phone_line.returned`,
    )
    let held = row && lineOf(row)
    let space = held && await dir.at(held.space)
    if (
      !space || !held.trashed || held.ordering ||
      !due(held.trashed, now.getTime())
    ) return false
    let who = await ownerOf(dir, space, held.trashed)
    await claimed(env, dir, eid, held.trashed, who)
    return await returnNumber(keeping(env), eid)
  },
  app: async (env, dir, eid, now) => {
    let at = await dir.appAt(eid)
    let gone = at?.app.trashed
    if (!at || !gone || !due(gone, now.getTime()) || platformSpace(at.space)) {
      return false
    }
    await erased(
      env,
      dir,
      at.space,
      at.app,
      await ownerOf(dir, at.space, gone),
    )
    return true
  },
  idle: async (env, dir, eid, now) => {
    let space = await dir.at(eid)
    if (
      !space || protectedSpace(space) ||
      !(await abandoned(env, now, eid)).includes(eid)
    ) return false
    let d = await doomed(dir, space)
    if (
      await refused(space, env) || !await nobodys(dir, d) ||
      d.apps.some((a) => a.published)
    ) return false
    await trashSpace(env, dir, space, {
      person: d.members[0]?.person ?? null,
      role: 'owner',
    }, true)
    return true
  },
  // One whose app or space still stands is finished by that piece.
  erasure: async (env, dir, eid) => {
    let box = excluding(env, dir)
    let left = await box?.at(eid)
    if (!box || !left) return false
    let { of, addresses } = left
    let rows = rowsAt(of)
    if (rows) {
      if (await dir.appAt(rows.app)) {
        let r = await storeOf(env.STORE, rows.store)('/trash/erase', {
          method: 'POST',
          body: JSON.stringify({ eids: rowsNamed(addresses), resumed: true }),
        }, { 'x-yak-kernel': '1' })
        if (!r.ok) throw await answered(r)
        await r.body?.cancel()
      }
      await box.finish(of)
      return true
    }
    let saved = addresses.find(({ kind }) => kind == 'credential')
    if (saved) {
      await purgeCredential(env, dir, { id: of, eid: saved.id.split('/')[0] })
      await box.finish(of)
      return true
    }
    let person = addresses.some(({ kind }) => kind == 'person')
    let [standing] = await meta(env).query(
      line`.entity.eid=${of}&(.app|.space|.person)`,
      { live: true },
    )
    if (standing && !person) return false
    if (!standing) await leftovers(env, dir, addresses.map(({ id }) => id))
    if (person) await buried(env, dir, of, { person: of, role: 'owner' })
    else await box.finish(of)
    return true
  },
  pins: async (env, dir, _eid, now) => {
    let n = await unpinned(env, dir, now)
    if (n) console.log(`yak-trash: ${n} pinned blobs let go`)
    return false
  },
}

let retitled = async (
  dir: Directory,
  rows: { eid: string; title: string }[],
) => {
  let entities = rows.filter((r) => r.title != clamped(r.title))
    .map((r) => ({ entity: { eid: r.eid }, doc: { title: clamped(r.title) } }))
  if (entities.length) await dir.apply({ entities })
}

// The bytes no app names any more, let go; how many.
let unpinned = async (env: Env, dir: Directory, now: Date) => {
  let spaces = await dir.all()
  // Trashed apps retain their files and versions alongside active apps. Every
  // app of these spaces, a page at a time: one read of them all held the
  // directory.
  let of = new Map(spaces.map((s) => [s.eid, s]))
  let apps = await dir.allApps(spaces)
  await retitled(dir, [...spaces, ...apps])
  let standing: Pinner[] = apps.flatMap((app) => {
    let space = of.get(app.space)
    // One whose erasure began and has yet to finish names no bytes to keep.
    return space && !app.trashed?.erasing && !space.trashed?.erasing
      ? [{ prefix: under(space, app), app }]
      : []
  })
  // And then what those apps are still holding on to: the bytes a write or a
  // deploy pinned that nothing names any more (written.ts `pruned`, T-34508).
  // It rides here rather than on every write because the rule needs to see the
  // whole bucket at once, and rather than only on a deploy because an app that
  // stopped deploying would then keep its pins forever.
  return await pruned(
    dir,
    r2RawObjects(env.BLOBS),
    standing,
    now.getTime(),
    async (keys) => {
      let blobs = r2RawObjects(env.BLOBS)
      let went = new Set(
        await deleted(
          filesOf(env),
          blobs,
          keys,
          now.getTime(),
          async (keys) => {
            let shas = keys.map((key) => key.slice(SHA.length))
            let needed = await heldInGit(
              gitLoan(lentStore(env))!,
              held(meta(env), true),
              await dir.all(),
              shas,
            )
            return new Set([...needed].map((sha) => SHA + sha))
          },
        ),
      )
      await retiring(
        filesOf(env),
        keys.filter((key) => !went.has(key)),
        now.getTime(),
      )
    },
  )
}

// ---- an account's end ----
//
// Test accounts use the same retained trash as their spaces. Revoking their
// credentials happens only during an explicit permanent purge.
export type Closing = {
  person: string
  trashed: boolean
  /** The account remains in trash until its owner confirms a purge. */
  pending?: boolean
  /** The account as it was named: its address, or its eid. */
  address: string
  spaces: Space[]
  seats: Space[]
  /** The seat each kept space's ownership passes to. */
  heirs: { space: Space; seat: string }[]
}

// An account is named by its address, or by its eid when its row has none: a
// person a credential wrote back after their erase is a bare `person{}`
// (T-147822). Such a row is nobody who signs in, so it is as expendable as a
// test account, unless it is a newcomer still building or has a number that
// is a person's. One of the fleet's numbers is no person's: what the platform
// made for it, as for a fleet address, is a test account (T-7587).
let accountRow = async (env: Env, named: string) => {
  let [row] = await meta(env).query(
    minted(named)
      ? line`.entity.eid=${named}&.person ?email ?phone ?newcomer ?trashed`
      : line`.person&.email.address=${named} ?trashed`,
  ) as unknown as DirRow[]
  return row ?? null
}

let account = async (env: Env, named: string) => {
  let row = await accountRow(env, named)
  if (!row) return null
  let address = row.email?.address
  let number = row.phone?.number
  let spent = address
    ? expendable(address)
    : number
    ? isTestNumber(number)
    : !row.newcomer
  if (!spent) {
    throw refuse(
      'access',
      `${named} is not an expendable test account: only those are erased here`,
    )
  }
  return row
}

export let closing = async (
  env: Env,
  dir: Directory,
  address: string,
): Promise<Closing | null> => {
  let row = await accountRow(env, address)
  if (!row) return null
  let person = row.entity.eid
  let out: Closing = {
    person,
    address,
    trashed: !!row.trashed,
    spaces: [],
    seats: [],
    heirs: [],
  }
  for (let { space } of await dir.seated(person)) {
    if ((await dir.owners(space)).some((p) => p != person)) {
      out.seats.push(space)
      continue
    }
    let left = (await dir.members(space)).filter((p) => p != person)
    let people = []
    for (let p of left) {
      if (!isTestAddress(await dir.emailAt(p) ?? '')) people.push(p)
    }
    if (!people.length && !protectedSpace(space)) {
      out.spaces.push(space)
      continue
    }
    let heir = people[0] ?? left[0]
    if (!heir) {
      throw refuse(
        'conflict',
        `${address} is the only one in ${space.slug}, which the platform ` +
          'keeps: seat its fixture there first',
      )
    }
    out.seats.push(space)
    out.heirs.push({ space, seat: (await dir.member(space, heir))!.eid })
  }
  return out
}

// The row last, so an erase that dies halfway is finished by asking again.
export let closed = async (
  env: Env,
  dir: Directory,
  address: string,
  who: Who,
) => {
  if (!await account(env, address)) return null
  let c = (await closing(env, dir, address))!
  for (let space of c.spaces) {
    if (!space.trashed) await trashSpace(env, dir, space, who)
  }
  await mark(dir, c.person, who, {})
  return { ...c, pending: true }
}

/** Restore the account record; its owner can restore each space separately. */
export let untrashAccount = (dir: Directory, person: string, who: Who) =>
  mark(dir, person, who, null)

export let trashedAccount: Kind<Closing, Env> = {
  kind: 'account',
  find: async (dir, space, target, env) =>
    platformSpace(space) && await account(env, target)
      ? await closing(env, dir, target)
      : null,
  typed: (c) => c.address,
  title: (c) => `Erase ${c.address} from the trash?`,
  until: () =>
    'The account and its saved work remain in the trash until restored or purged.',
  stop: (c) => c.trashed ? '' : 'Move the account to the trash first.',
  lines: (
    _space,
    c,
  ) => [
    c.address,
    ...c.spaces.map((s) => `${s.slug}: its apps and everything saved`),
  ],
  press: () => 'Erase account forever',
  act: async (env, dir, _space, c, who) => {
    let numbers = [] as string[]
    for (let space of c.spaces) {
      let out = await erase(env, dir, await doomed(dir, space, c.person), who)
      if (out.trashed) {
        return 'Newly owned spaces moved to trash. Confirm the account purge separately.' +
          returnsOf(numbers)
      }
      numbers.push(...out.returning ?? [])
    }
    if (c.heirs.length) {
      await dir.stamp({
        entities: c.heirs.map(({ seat }) => ({
          entity: { eid: seat },
          member: { role: 'owner' },
        })),
      }, vouched(who))
    }
    await buried(env, dir, c.person, who)
    return `${c.address} is erased from the trash.${returnsOf(numbers)}`
  },
}

// A person gone: their credentials before their row, so none of them can
// write the row back, then the row, whose death cascades to every seat,
// grant and invite naming them, then the stores their browsers were given
// and they never installed, which nobody else can reach.
let buried = async (env: Env, dir: Directory, person: string, who: Who) => {
  if (env.BACKUP_ERASURES == '1') {
    let row = await accountRow(env, person)
    await claimed(env, dir, person, row?.trashed as Trashed | undefined, who, [
      { kind: 'person', id: person },
    ])
  }
  let held = await dir.read(
    line`(.browser_session.person=${person} | .oauth_grant.person=${person} | .cli_grant.person=${person} | .standing_link.person=${person} | .grant.person=${person} | .app_customer.person=${person})`,
  )
  let { unheld } = await import('./identity.ts')
  await unheld(env, person)
  if (env.WIRE) {
    await (await import('@yaks/connector/person-wire')).eraseActivity(
      env,
      person,
    )
  }
  let gone = await dir.stamp({
    entities: [{ entity: { eid: person }, tombstone: {} }],
  }, vouched(who))
  await purgedRows(dir, gone, [person, ...held.map((b) => b.entity.eid)])
  for (let given of await visits(ledgerOf(env), { by: person })) {
    await unvisited(env, given, true)
  }
  await finished(env, dir, person)
}

/**
 * A newcomer leaves the roster once sign-in handed over all their seats
 * (`newcomer.ts`), or after confirmed erasure of their last space.
 */
export let vacated = async (
  _env: Env,
  dir: Directory,
  person: string,
  who: Who,
) => {
  if (!await dir.newcomer(person) || (await dir.seated(person)).length) return
  await mark(dir, person, who, {})
}

// No app store is woken by the preview. A file write is a `written` row, which
// keeps the edit's own time and author whoever stamped the row. Asked about
// one space, it reads only what that space holds.
export let abandoned = async (env: Env, now = new Date(), only?: string) => {
  let read = (q: Line) => meta(env).query(q) as unknown as Promise<Row[]>
  let rows = only ? await censusOf(read, only) : await read(CENSUS)
  let eligible = new Set(idleSpaces(rows, now.getTime()))
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let spaces = only ? [await dir.at(only)] : await dir.all()
  let result: string[] = []
  for (let space of spaces) {
    if (!space || !eligible.has(space.eid) || await refused(space, env)) {
      continue
    }
    // Directory references carry their creation and use clocks: memory,
    // connections, deploys, space or app hostnames, invitations and reports.
    // Ask generically so a new space-owned record needs no cleanup whitelist.
    let apps = rows.filter((r) => r.app && idOf(r.app.space) == space.eid)
    let refs = [space.eid, ...apps.map((app) => app.entity.eid)]
    let used = false
    // Plus plan spaces have no app ceiling; each read must stay under the
    // directory's parameter and SQL statement-size limits.
    for (let i = 0; i < refs.length && !used; i += 5) {
      let writes = await meta(env).query(
        line`(${
          sub(
            joined(refs.slice(i, i + 5).map((eid) => line`.refs=${eid}`), '|'),
          )
        }) ?created ?used ?written`,
      ) as unknown as Row[]
      used = !inactive(
        writes.filter((row) =>
          row.used || row.created?.by || row.created?.via || row.written?.by
        ),
        now.getTime(),
      )
    }
    if (!used) result.push(space.eid)
  }
  return result
}
