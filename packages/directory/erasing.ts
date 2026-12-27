// Erasing an app, a space or a saved credential for good, once its time in the
// trash is over or its owner confirms it, over what a host lends
// (./erasing-host.ts). What outlives the graph goes first and the row last, so
// one that dies halfway is finished by asking again.
import type { Address } from '@yaks/backup/exclusions'
import { storagePrefixes } from '@yaks/billing/space-held'
import { purgeParts } from '@yaks/blob'
import { blobPrefix, receiptPrefix, uploadPrefix } from '@yaks/blob/blob-prefix'
import {
  declarationsPrefix,
  ownedPrefix,
  releasesPrefix,
} from '@yaks/blob/file-root'
import {
  type deleted,
  owing,
  purgedPrefix,
  retiringPrefix,
} from '@yaks/blob/retirement'
import { drop, hasAppAccount } from '@yaks/cloudflare/app-scripts'
import {
  type Credential,
  eraseCredential,
  trashedCredential as credentialKind,
} from '@yaks/connections/credential-trash'
import type { Kind } from '@yaks/dashboard/confirm-kind'
import { eraseAppGit } from '@yaks/git/app-source'
import { commitsOf } from '@yaks/git/app-collect'
import { retiringCommits } from '@yaks/git/app-history'
import { type Bundle, dead } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { callsPrefix } from '@yaks/model/inference-keys'
import { returnWork } from '@yaks/phone/number-release'
import { r2RawObjects } from '@yaks/platform/bucket'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type {
  App,
  Ledger,
  Space,
  Trashed,
} from '@yaks/platform/directory-types'
import { apex } from '@yaks/platform/host'
import { storeName } from '@yaks/platform/names'
import { own } from '@yaks/platform/versions'
import type { Line } from '@yaks/query'
import { erasure } from '@yaks/store/erasure'
import { KERNEL } from '@yaks/store/meta'
import { goesOn } from '@yaks/store/trash-expiry'
import { refuse } from '@yaks/tools/arguments'
import { type Given, VISITS, visits } from '@yaks/visits/visits'
import { caught } from '@yaks/workerd/defects'
import { deleteBindings } from './app-bindings.ts'
import { gitLoan, held } from './directory-git.ts'
import { reachable, release } from './domains.ts'
import { dropZone } from './domain-zone.ts'
import { type Doomed, going, refused as blocked } from './erase.ts'
import type { ErasingHost } from './erasing-host.ts'
import { mark, nowOf } from './trashing.ts'

/** Why a space may not be erased now, or nothing. */
export let refused = (space: Space, host: ErasingHost): Promise<string> =>
  blocked(space, host, host.plans)

/** The record of the stores visitors were given. */
export let ledger = (host: ErasingHost): Ledger => ({
  query: (line, opts) => host.meta().query(line as Line, opts),
  apply: (bundles) => host.meta().apply(bundles, KERNEL),
})

// Erasing one app from retained trash, as a person
// confirms it (@yaks/identity/confirm). Two steps, and an agent takes at most the first:
// app_delete puts it in the trash, and app_erase asks. The door names the app
// by eid, because a trashed app's slug may already be another app's.
export let trashedApp: Kind<App, ErasingHost> = {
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
  lines: (space, a, host) => [
    `${a.title || a.slug} (${a.slug}), from ${space.slug}.${
      apex(host)
    }'s trash`,
    'its files, its versions and everything it saved',
  ],
  press: (a) => `Erase ${a.slug} forever`,
  act: async (host, dir, space, a, who) => {
    let files = await erased(host, dir, space, a, who)
    return `${a.slug} is erased from ${space.slug}'s trash: ${files} ${
      files == 1 ? 'file' : 'files'
    } and everything it saved.`
  },
}

/** Where the directory keeps which bucket keys are owed to the trash. */
export let filesOf = (
  host: ErasingHost,
): Parameters<typeof deleted>[0] => ({
  read: (query: Line) => host.meta().query(query),
  apply: (entities: Bundle[]) => host.meta().apply(entities, KERNEL),
})

// Ordinary cleanup retains bytes. Only a person's confirmed purge removes them.
let swept = (
  host: ErasingHost,
  prefix: string,
  owner: string,
  purge = false,
  except: string[] = [],
) => {
  let ledger = filesOf(host)
  let blobs = r2RawObjects(host.BLOBS)
  return purge
    ? purgedPrefix(ledger, blobs, prefix, except)
    : retiringPrefix(ledger, blobs, prefix, owner)
}

/** Where a space's or an app's own bytes are: beneath the space's handle, which
 * no address change moves. */
export let under = (space: Space, app?: App): string =>
  app ? `${ownedPrefix(space, app)}/` : `${space.store}/`

// A visitor's store gone (@yaks/visits/visits): what it saved, its uploads,
// and the record on its browser's edge that sent them there, last, so a purge
// that dies halfway remains available for an explicit retry. Their next write
// at the app starts a store afresh from its sample.
export let unvisited = async (
  host: ErasingHost,
  { eid, visit }: Given,
  purge = false,
): Promise<void> => {
  if (purge) {
    await purgeParts(r2RawObjects(host.BLOBS), host.BLOBS, {
      prefix: visit.blobs,
      ledger: uploadPrefix(visit.blobs),
    })
  }
  await host.cleared(visit.store)
  // Only ever a visitor's own prefix: an empty one would be the whole bucket.
  if (visit.blobs.startsWith(VISITS) && visit.blobs != VISITS) {
    await swept(host, visit.blobs, eid, purge)
    await swept(host, uploadPrefix(visit.blobs), eid, purge)
  }
  await host.meta().apply([{ entity: { eid }, visit: null }], KERNEL)
}

// One app's storage emptied — its bytes, the worker script that answers for
// it, and the store that holds what it saved. Everything but the row, which
// is the caller's to bury after confirmed purge; a space's death cascades to
// it. Answers the file paths the editor saw before erasure, so
// the caller can say how many files a person wrote.
export let emptied = async (
  host: ErasingHost,
  space: Space,
  app: App,
  who: Who,
  purge = false,
): Promise<string[]> => {
  let dir = host.directory()
  let files = own(
    await host.releases.holding(r2RawObjects(host.BLOBS), dir, app),
  )
  if (purge) {
    // Its files' bytes are shared by content, so they are owed here and go once
    // a sweep finds nothing else naming them.
    await owing(
      filesOf(host),
      await host.releases.contentOf(
        dir,
        r2RawObjects(host.BLOBS),
        under(space, app),
        app,
      ),
      app.eid,
    )
    await purgeParts(r2RawObjects(host.BLOBS), host.BLOBS, {
      prefix: blobPrefix(space, app),
      ledger: uploadPrefix(blobPrefix(space, app)),
    })
  }
  // The app's own code, which is not in the bucket: a script left in the
  // dispatch namespace would still answer at an address nothing stands at.
  if (hasAppAccount(host)) {
    if (app.script) await drop(host, app.script, true)
    await drop(host, storeName(space, app), true)
    for (let v of await dir.deploys(app)) {
      if (v.script && v.script != app.script) await drop(host, v.script, true)
    }
    await drop(host, `app-${app.eid}-r-${(app.version ?? 0) + 1}`, true)
  }
  await deleteBindings(host, host.meta(), app)
  await swept(host, under(space, app), app.eid, purge)
  // Uploads beside its files went with them; a store it was given at
  // adoption keeps its uploads where the store was born.
  if (!blobPrefix(space, app).startsWith(under(space, app))) {
    await swept(host, blobPrefix(space, app), app.eid, purge)
  }
  await swept(host, releasesPrefix(space, app), app.eid, purge)
  await swept(host, declarationsPrefix(space, app), app.eid, purge)
  await swept(host, receiptPrefix(app), app.eid, purge)
  // Its hosted model calls: their requests, answers and media.
  if (purge && host.MODEL_RECEIPTS) {
    let calls = r2RawObjects(host.MODEL_RECEIPTS)
    await calls.delete(await calls.list(callsPrefix(app.eid)))
  }
  await swept(host, uploadPrefix(blobPrefix(space, app)), app.eid, purge)
  // The store is named for where the app was born (directory.ts storeName),
  // so emptying it is what keeps a later app at the same address from waking
  // up in this one's graph.
  let r = await host.store(storeName(space, app))('/', {
    method: 'DELETE',
  }, { ...vouched(who), 'x-yak-kernel': '1' })
  if (!r.ok) throw new Error(await r.text())
  await r.body?.cancel()
  if (app.demo) await host.cleared(app.demo.store)
  for (let given of await visits(ledger(host), { app: app.eid })) {
    await unvisited(host, given, purge)
  }
  return files
}

/** Remove the recoverable copies of the rows a confirmed purge buried. */
export let purgedRows = (
  dir: Directory,
  rows: Bundle[],
  eids: string[] = [],
): Promise<void> =>
  dir.purgeTrashEntities([
    ...new Set([
      ...eids,
      ...rows.filter(dead).map((b) => b.entity.eid),
    ]),
  ])

/** What an erased space took with it. */
export type Gone = {
  files: number
  apps: number
  hosts: number
  /** it was not in the trash yet, and only went there */
  trashed?: boolean
  /** the numbers going back to their carrier */
  returning?: string[]
}

// The act. Everything outside the directory first, the space row last; what
// it answers is what the person is told went.
export let erase = async (
  host: ErasingHost,
  dir: Directory,
  d: Doomed,
  who: Who,
): Promise<Gone> => {
  let no = await refused(d.space, host)
  if (no) throw refuse('access', no)
  if (!d.space.trashed) {
    await host.trashSpace(dir, d.space, who)
    return { files: 0, apps: 0, hosts: 0, trashed: true }
  }
  await claimed(host, dir, d.space.eid, d.space.trashed, who, [
    { kind: 'space', id: d.space.eid },
    ...d.apps.map(({ eid }) => ({ kind: 'app', id: eid })),
  ])
  // Cloudflare before anything else, and only if it can be reached: a domain
  // whose row we buried and whose custom hostname we did not is a billable
  // hostname nothing here remembers (T-33038 domain_detach holds the same
  // order for one domain).
  let hosts = going(d)
  if (hosts.length) reachable(host)
  for (let h of hosts) {
    await release(host, h.name)
    await host.mail.remove(h.mail)
  }
  // Their zones too, before the rows that say whose they are die with the
  // space: a zone no row names is one nobody can connect again.
  for (let name of d.zones) await dropZone(host, d.space.eid, name)
  await host.purgeTunnel(dir, d.space, who)
  // And the mail domains at its subdomains, each one of the plan's.
  await host.spaceMail(dir).remove(d.space)
  let files = 0
  for (let app of d.apps) {
    files += (await emptied(host, d.space, app, who, true)).length
  }
  // And whatever else stands under the space's own name — bytes an app that
  // was deleted before this tool existed left behind, or a delete that died
  // halfway and is being finished now. The slug is about to be somebody
  // else's; this is the owner's confirmed permanent purge.
  let departed = (await dir.departedApps(d.space)).flatMap((app) =>
    storagePrefixes(d.space, app)
  )
  await swept(host, under(d.space), d.space.eid, true, departed)
  // What the space kept outside the graph, and therefore outside the cascade
  // below: the Operator's store, in an object of its own keyed by the eid
  // (build.ts), and each member's workbench (sandbox.ts, same key). `/privacy` says both go with the space. Before the
  // row, like everything else here — a wipe that throws leaves the space still
  // named, and asking again finishes it, where the other order would leave a
  // transcript nothing points at and nobody can ask about again.
  await host.wiped(d.space)
  // The row that says the space exists. Its death cascades in the store to
  // every app, deploy, hostname and membership that named it (the platform
  // contract's `death = "cascade"`), so this one tombstone buries the
  // directory's whole record of the space — and frees the slug, which is
  // unique across the platform and now belongs to nobody.
  // Keep the carrier work in the same commit as the space's death. A line
  // stays held until the carrier confirms its return, even past its space.
  let returns =
    (await Promise.all(d.lines.map((l) => returnWork(host.numbers(), l.eid))))
      .flat()
  let at = new Date().toISOString()
  let commits = await commitsOf(
    held(host.meta(), true),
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
        nowOf(host),
        d.space.trashed,
      ),
      ...d.apps.map((a) =>
        erasure('app', a.eid, d.space.eid, nowOf(host), a.trashed)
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
    await host.reachChanged(m.person)
    await vacated(host, dir, m.person, who)
  }
  await host.erased(dir, d.space.eid)
  return {
    files,
    apps: d.apps.length,
    hosts: hosts.length,
    returning: d.lines.map((l) => l.number),
  }
}

// Take a trashed thing for erasure before anything of it goes. A restore that
// lands first wins, and one that comes later is refused. The claim stands
// through a failure, so the next sweep finishes the erasure. What a restored
// backup must leave out (`gone`) is recorded in the same commit.
export let claimed = async (
  host: ErasingHost,
  dir: Directory,
  eid: string,
  trashed: Trashed | null | undefined,
  who: Who,
  gone: Address[] = [],
): Promise<void> => {
  let claim: Bundle[] = trashed && !trashed.erasing
    ? [{
      entity: { eid },
      trashed: { erasing: new Date(nowOf(host)).toISOString() },
      $was: { trashed: { at: token(trashed.at), erasing: null } },
    }]
    : []
  let box = gone.length ? host.erasures(dir) : undefined
  if (box) await box.record(eid, gone, claim, vouched(who))
  else if (claim.length) await dir.stamp({ entities: claim }, vouched(who))
}

/** Erasing a saved credential, recorded for a restored backup to leave out. It
 * is named by its stored bytes, which an older backup may hold as the current
 * value, before the saved version had an id. */
export let trashedCredential: Kind<Credential, ErasingHost> = {
  ...credentialKind,
  act: async (host, dir, _space, one, who) => {
    let box = host.erasures(dir)
    if (!box) return eraseCredential(host, dir, one, who)
    if (!one.digest) {
      caught(new Error('a saved credential has no digest to record'), {
        request: 'record a backup erasure',
      })
      return eraseCredential(host, dir, one, who)
    }
    let gone = [{ kind: 'credential', id: `${one.eid}/${one.digest}` }]
    let said = await eraseCredential(
      host,
      dir,
      one,
      who,
      (work) => box.record(one.id, gone, work, vouched(who)),
    )
    await host.erased(dir, one.id)
    return said
  },
}

// One app gone for good: its storage (`emptied` above, the same call a
// space's death makes), then the row that says the app exists — that order,
// because the row is the app. Answers how many of the keys were files a
// person wrote rather than bytes a version pinned (@yaks/platform/versions `own`), which
// is what a delete says back.
export let erased = async (
  host: ErasingHost,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
): Promise<number> => {
  await claimed(host, dir, app.eid, app.trashed, who, [
    { kind: 'app', id: app.eid },
  ])
  let declarations = await host.rehoming(dir, space, app, who)
  if (declarations.length) {
    await dir.stamp({ entities: declarations }, vouched(who))
  }
  let files = await emptied(host, space, app, who, true)
  // Every name that opened the app stays with the space, serving nothing. A
  // custom hostname is billed until it is given back, which the domain's own
  // confirmed release and the space's erasure do, both found by its row.
  let aliases = (await dir.hosts(space))
    .filter((h) => h.serves == app.eid && !h.space)
  let gone = await eraseAppGit(
    gitLoan(host),
    held(host.meta(), true),
    space,
    app.eid,
    async (guard) =>
      await dir.stamp({
        entities: [
          ...guard ? [guard] : [],
          ...retiringCommits(
            await commitsOf(held(host.meta(), true), [app.eid]),
            app.eid,
          ),
          ...aliases.map((h) => ({
            entity: { eid: h.eid },
            hostname: { space: space.eid, to: null },
          })),
          { entity: { eid: app.eid }, tombstone: {} },
          erasure('app', app.eid, space.eid, nowOf(host), app.trashed),
        ],
      }, vouched(who)),
  )
  await purgedRows(dir, gone, [app.eid])
  await host.erased(dir, app.eid)
  return files.length
}

/**
 * A newcomer leaves the roster once sign-in handed over all their seats
 * (@yaks/identity), or after confirmed erasure of their last space.
 */
export let vacated = async (
  _host: ErasingHost,
  dir: Directory,
  person: string,
  who: Who,
): Promise<void> => {
  if (!await dir.newcomer(person) || (await dir.seated(person)).length) return
  await mark(dir, person, who, {})
}
