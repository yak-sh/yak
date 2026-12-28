// The day's trash pass: what is due to be erased or trashed, a piece at a time,
// and the bytes nothing names any more, over what a host lends
// (./erasing-host.ts).
import { deleted, retiring } from '@yaks/blob/retirement'
import { SHA } from '@yaks/blob/pin'
import { purgeCredential } from '@yaks/connections/credential-trash'
import { vaultOf } from '@yaks/connections/vault'
import { heldInGit } from '@yaks/git/app-source'
import { dead } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { returnNumber } from '@yaks/phone/number-release'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space, Trashed } from '@yaks/platform/directory-types'
import { idOf } from '@yaks/platform/listing'
import { platformSpace, protectedSpace } from '@yaks/platform/names'
import { joined, type Line, line, sub } from '@yaks/query'
import { answered } from '@yaks/store/meta'
import { due } from '@yaks/store/trash-expiry'
import { buried } from './account-trash.ts'
import { clamped, lineOf } from './directory.ts'
import { gitLoan, held } from './directory-git.ts'
import type { TrashPiece } from './effects.ts'
import { diedWith, doomed, nobodys } from './erase.ts'
import { claimed, erase, erased, filesOf, refused, under } from './erasing.ts'
import type { ErasingHost, Pinned } from './erasing-host.ts'
import { rowsAt, rowsNamed } from './erasure-outbox.ts'
import {
  CENSUS,
  censusOf,
  idleSpaces,
  inactive,
  type Row,
} from './idle-spaces.ts'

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
  host: ErasingHost,
  now: Date = new Date(),
): Promise<TrashPiece[]> => {
  let dir = host.directory()
  let at = now.getTime()
  let spaces = await dir.all()
  let going = new Set<string>()
  for (let space of spaces) {
    let { trashed } = space
    if (!trashed || !due(trashed, at) || protectedSpace(space)) continue
    // One still subscribed waits until its subscription ends.
    if (!await refused(space, host)) going.add(space.eid)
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
  let idle = (await abandoned(host, now)).filter((eid) => {
    let space = standing.get(eid)
    return space && !protectedSpace(space)
  })
  let cutOff = await host.erasures(dir)?.unfinished(at - 60 * 60_000) ?? []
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
  host: ErasingHost,
  { kind, eid = '' }: TrashPiece,
  now: Date = new Date(),
): Promise<boolean> => {
  let dir = host.directory()
  try {
    return await piece[kind](host, dir, eid, now)
  } catch (why) {
    // Restored since it was read: it is not in the trash any more.
    if (why instanceof Stale && why.comp == 'trashed') return false
    throw why
  }
}

type Doing = (
  host: ErasingHost,
  dir: Directory,
  eid: string,
  now: Date,
) => Promise<boolean>

let piece: Record<TrashPiece['kind'], Doing> = {
  space: async (host, dir, eid, now) => {
    let space = await dir.at(eid)
    if (
      !space?.trashed || !due(space.trashed, now.getTime()) ||
      protectedSpace(space) || await refused(space, host)
    ) return false
    let who = await ownerOf(dir, space, space.trashed)
    await erase(
      host,
      dir,
      await doomed(dir, space, who.person ?? undefined),
      who,
    )
    return true
  },
  number: async (host, dir, eid, now) => {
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
    await claimed(host, dir, eid, held.trashed, who)
    return await returnNumber(host.numbers(), eid)
  },
  app: async (host, dir, eid, now) => {
    let at = await dir.appAt(eid)
    let gone = at?.app.trashed
    if (!at || !gone || !due(gone, now.getTime()) || platformSpace(at.space)) {
      return false
    }
    await erased(
      host,
      dir,
      at.space,
      at.app,
      await ownerOf(dir, at.space, gone),
    )
    return true
  },
  idle: async (host, dir, eid, now) => {
    let space = await dir.at(eid)
    if (
      !space || protectedSpace(space) ||
      !(await abandoned(host, now, eid)).includes(eid)
    ) return false
    let d = await doomed(dir, space)
    if (
      await refused(space, host) || !await nobodys(dir, d) ||
      d.apps.some((a) => a.published)
    ) return false
    await host.trashSpace(dir, space, {
      person: d.members[0]?.person ?? null,
      role: 'owner',
    }, true)
    return true
  },
  // One whose app or space still stands is finished by that piece.
  erasure: async (host, dir, eid) => {
    let box = host.erasures(dir)
    let left = await box?.at(eid)
    if (!box || !left) return false
    let { of, addresses } = left
    let rows = rowsAt(of)
    if (rows) {
      if (await dir.appAt(rows.app)) {
        let r = await host.store(rows.store)('/trash/erase', {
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
      let [eid] = saved.id.split('/')
      // Recorded under its own eid, every value recorded goes, and none saved
      // since; else one saved version.
      if (of == eid) {
        await vaultOf(host).eraseValues(
          addresses.map(({ id }) => id.split('/') as [string, string]),
        )
      } else await purgeCredential(host, dir, { id: of, eid })
      await box.finish(of)
      return true
    }
    let name = addresses.find(({ kind }) =>
      kind == 'number' || kind == 'hostname'
    )
    if (name) {
      // A returned number may still owe carrier cleanup. Its own wake retries.
      if (
        name.kind == 'number' &&
        (await host.meta().query(line`.entity.eid=${name.id}&.phone_line`, {
          live: true,
        })).length
      ) return false
      await dir.purgeTrashEntities(
        addresses.filter((a) => a == name || a.kind == 'domain_zone').map((a) =>
          a.id
        ),
      )
      await box.finish(of)
      return true
    }
    let person = addresses.some(({ kind }) => kind == 'person')
    let [standing] = await host.meta().query(
      line`.entity.eid=${of}&(.app|.space|.person)`,
      { live: true },
    )
    if (standing && !person) return false
    if (!standing) await leftovers(host, dir, addresses.map(({ id }) => id))
    if (person) await buried(host, dir, of, { person: of, role: 'owner' })
    else await box.finish(of)
    return true
  },
  pins: async (host, dir, _eid, now) => {
    let n = await unpinned(host, dir, now)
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
let unpinned = async (host: ErasingHost, dir: Directory, now: Date) => {
  let spaces = await dir.all()
  // Trashed apps retain their files and versions alongside active apps. Every
  // app of these spaces, a page at a time: one read of them all held the
  // directory.
  let of = new Map(spaces.map((s) => [s.eid, s]))
  let apps = await dir.allApps(spaces)
  await retitled(dir, [...spaces, ...apps])
  let standing: Pinned[] = apps.flatMap((app) => {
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
  return await host.releases.pruned(
    dir,
    r2RawObjects(host.BLOBS),
    standing,
    now.getTime(),
    async (keys) => {
      let blobs = r2RawObjects(host.BLOBS)
      let went = new Set(
        await deleted(
          filesOf(host),
          blobs,
          keys,
          now.getTime(),
          async (keys) => {
            let shas = keys.map((key) => key.slice(SHA.length))
            let needed = await heldInGit(
              gitLoan(host)!,
              held(host.meta(), true),
              await dir.all(),
              shas,
            )
            return new Set([...needed].map((sha) => SHA + sha))
          },
        ),
      )
      await retiring(
        filesOf(host),
        keys.filter((key) => !went.has(key)),
        now.getTime(),
      )
    },
  )
}

/** The test spaces gone unused long enough to trash. */
// No app store is woken by the preview. A file write is a `written` row, which
// keeps the edit's own time and author whoever stamped the row. Asked about
// one space, it reads only what that space holds.
export let abandoned = async (
  host: ErasingHost,
  now: Date = new Date(),
  only?: string,
): Promise<string[]> => {
  let read = (q: Line) => host.meta().query(q) as unknown as Promise<Row[]>
  let rows = only ? await censusOf(read, only) : await read(CENSUS)
  let eligible = new Set(idleSpaces(rows, now.getTime()))
  let dir = host.directory()
  let spaces = only ? [await dir.at(only)] : await dir.all()
  let result: string[] = []
  for (let space of spaces) {
    if (!space || !eligible.has(space.eid) || await refused(space, host)) {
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
      let writes = await host.meta().query(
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

// The saved copies an erasure cut off after its row died left behind: every row
// that died in the same commit and has not come back.
let leftovers = async (host: ErasingHost, dir: Directory, eids: string[]) => {
  let died = await diedWith((of, page) => dir.trash(of, page), eids)
  // What was named goes last, since its copy is what finds the others again.
  let all = [
    ...new Set(died.map((b) => b.entity.eid)).difference(new Set(eids)),
    ...eids,
  ]
  for (let n = 0; n < all.length; n += 50) {
    let some = all.slice(n, n + 50)
    let back = new Set(
      (await host.meta().query(line`.entity.eid=${some}`, { live: true }))
        .filter((b) => !dead(b)).map((b) => b.entity.eid),
    )
    await dir.purgeTrashEntities(some.filter((eid) => !back.has(eid)))
  }
}
