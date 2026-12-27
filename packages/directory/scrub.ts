// What was erased after a backup's cut, taken out of what was restored from it
// (@yaks/platform/restore `scrub`): the directory's rows, one app store's, and
// which vault rows go with them. A live erase already did the work outside the
// graph (./erasing.ts), so this only removes rows, saved copies and history.
//
// Everything lands in one commit, then is purged. A run cut off is finished by
// running it again.
import type { Address, Exclusions } from '@yaks/backup/exclusions'
import { erase, type Freed } from '@yaks/blob/upload-erase'
import {
  browserRevision,
  checkpointId,
  savedId,
} from '@yaks/browser/managed-identity'
import { toolsEid, vaultEids } from '@yaks/connections'
import { draftReference } from '@yaks/connections/credential-drafts'
import { type Bought, boughtOf } from '@yaks/domains/erasure'
import { bites } from '@yaks/fp'
import { commitsOf } from '@yaks/git/app-collect'
import { retiringCommits } from '@yaks/git/app-history'
import { about, type Bundle, dead, type Graph } from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import { keyId } from '@yaks/mail/mail-senders'
import { isTestAddress } from '@yaks/platform/bots'
import { ERASABLE } from '@yaks/platform/restore'
import { type Built, type Line, line } from '@yaks/query'
import { sendingKeyId } from '@yaks/resend/domains'
import { erasure } from '@yaks/store/erasure'
import { visits } from '@yaks/visits/visits'
import { hostsAt } from './directory.ts'
import { appBurial, type Buried, diedWith, spaceBurial } from './erase.ts'
import { outbox, rowsNamed } from './erasure-outbox.ts'

/** The exclusions a restore returns. */
export type Omitted = Pick<Exclusions, 'addresses' | 'omits' | 'through'>

/** What a scrub leaves for whoever runs the restore. */
export type Scrubbed = {
  /** apps that had moved out of a space erased since. The backup doesn't say
   * where to, so each stands in no space until someone gives it one. */
  unplaced: string[]
}

type Row = Bundle & Record<string, Record<string, unknown> | undefined>

// A read or purge names at most this many entities.
let SOME = 50

let id = (value: unknown): string =>
  typeof value == 'string'
    ? value
    : (value as { eid?: string } | null | undefined)?.eid ?? ''
let eidOf = (b: Bundle) => b.entity.eid

let known = ({ addresses }: Omitted): readonly Address[] => {
  let odd = addresses.find(({ kind }) => !ERASABLE.has(kind))
  if (odd) throw new Error(`cannot leave out an erased ${odd.kind}`)
  return addresses
}

let reading = (graph: Graph) => {
  let read = async (of: (eids: string[]) => Built, eids: string[]) => {
    let out: Row[] = []
    for (let some of bites(eids, SOME)) {
      out.push(...await graph.read(of(some)) as Row[])
    }
    return out
  }
  let standing = async (eids: string[]) => {
    let out: Row[] = []
    for (let some of bites(eids, SOME)) {
      out.push(...await graph.get(some) as Row[])
    }
    return out.filter((b) => !dead(b))
  }
  return { read, standing }
}

let idsOf = (addresses: readonly Address[]) => {
  let of = Map.groupBy(addresses, ({ kind }) => kind)
  return (kind: string) => [
    ...new Set((of.get(kind) ?? []).map((address) => address.id)),
  ]
}

let buriedOf = (row: Row): Buried => ({
  eid: eidOf(row),
  trashed: row.trashed as Buried['trashed'],
})

let hostOf = (row: Row) => ({
  eid: eidOf(row),
  name: String(row.hostname!.name),
  space: id(row.hostname!.space) || undefined,
  serves: id(row.hostname!.serves) || null,
})

// The seats that take over the spaces losing their last owner. The live erase
// chose one and recorded nothing, so this chooses by its rule: a person before
// a test account.
let heirs = async (graph: Graph, people: string[], spaces: Set<string>) => {
  let { read } = reading(graph)
  let gone = new Set(people)
  let owned = await read(
    (some) => line`.member.person=${some}&.member.role=owner`,
    people,
  )
  let left = [...new Set(owned.map((b) => id(b.member!.space)))]
    .filter((space) => space && !spaces.has(space))
  let out: Bundle[] = [], ownerless: string[] = []
  for (let space of left) {
    let seats = (await read((some) => line`.member.space=${some}`, [space]))
      .filter((b) => !gone.has(id(b.member!.person)))
    if (seats.some((b) => b.member!.role == 'owner')) continue
    let addressed = new Map(
      (await read(
        (some) => line`.entity.eid=${some}&.email`,
        seats.map((b) => id(b.member!.person)),
      )).map((b) => [eidOf(b), String(b.email!.address)]),
    )
    let heir = seats.find((b) =>
      !isTestAddress(addressed.get(id(b.member!.person)) ?? '')
    ) ?? seats[0]
    if (heir) {
      out.push({ entity: heir.entity, member: { role: 'owner' } })
    } else ownerless.push(space)
  }
  if (ownerless.length) {
    throw new Error(
      `the erased person was alone in ${ownerless.join(', ')}, which was not ` +
        'erased: seat an owner there, then scrub again',
    )
  }
  return out
}

// An app that left a space before it was erased keeps its storage names, as a
// transfer has it keep them (./app-transfer.ts). A connection the space owned
// goes with the space, whichever app used it.
let left = (space: Row, app: Row): Bundle => {
  let { slug, files, store } = app.app!
  let at = space.space!
  return {
    entity: { eid: eidOf(app) },
    app: {
      space: null,
      files: files ?? `${at.store ?? at.slug}/${slug}`,
      store: store ?? `${at.slug}/${slug}`,
    },
  }
}

let boughtBy = async (graph: Graph, space: string, now: number) => {
  let rows = await graph.read(
    line`.domain_order.space=${space}&?domain_registered&?domain_refused&?domain_renewal`,
  ) as Row[]
  return boughtOf(
    rows.map((b) => ({
      eid: eidOf(b),
      order: b.domain_order,
      registered: b.domain_registered,
      refused: b.domain_refused?.why,
      renewal: b.domain_renewal,
    })) as Parameters<typeof boughtOf>[0],
    now,
  ) as Bought[]
}

// The kinds naming an entity that dies, and those naming one of its rows here.
let DYING = ['space', 'app', 'person', 'number', 'hostname']
let ENTITIES = [...DYING, 'domain_zone']

// The saved copies of what died beside the named things and stays dead.
let copies = async (graph: Graph, exclusions: Omitted) => {
  let ids = idsOf(exclusions.addresses)
  let named = [...new Set(ENTITIES.flatMap(ids))]
  let died: Bundle[] = []
  for (let some of bites(named, SOME)) {
    died.push(
      ...await diedWith(
        (eids, page) => graph.storage.trash?.(eids, page) ?? [],
        some,
      ),
    )
  }
  let back = new Set(
    (await reading(graph).standing([...new Set(died.map(eidOf))])).map(eidOf),
  )
  return { named, died: died.filter((b) => !back.has(eidOf(b))) as Row[] }
}

// Every entity a declared `cascade` takes with these. The graph's own cascade
// leaves server-owned references to server code (@yaks/vocab `deaths`), so a
// sign-in, a draft or a file's record outlives its person or app unless it is
// named here. What `plan` moves elsewhere in the same commit stays.
let falling = async (
  graph: Graph,
  seeds: string[],
  plan: Bundle[],
): Promise<string[]> => {
  let { vocab } = graph
  let refs = vocab.refProps()
    .filter(([comp, prop]) => vocab.prop(comp, prop)?.death == 'cascade')
  let planned = new Map<string, Row>()
  for (let b of plan) {
    planned.set(eidOf(b), { ...planned.get(eidOf(b)), ...b } as Row)
  }
  let named = (b: Row, comp: string, prop: string) => {
    let to = planned.get(eidOf(b))?.[comp]
    return to === null ? '' : id(to && prop in to ? to[prop] : b[comp]?.[prop])
  }
  let seen = new Set(seeds), out: string[] = []
  for (let front = [...seen]; front.length;) {
    let next: string[] = []
    for (let some of bites(front, SOME)) {
      let targets = new Set(some)
      for (let names of bites([...new Set(refs.map(([c]) => c))], SOME)) {
        let props = refs.filter(([c]) => names.includes(c))
        let found = await about(graph.storage, vocab, some, names) as Row[]
        for (let b of found) {
          if (seen.has(eidOf(b)) || dead(b)) continue
          if (!props.some(([c, p]) => targets.has(named(b, c, p)))) continue
          seen.add(eidOf(b))
          next.push(eidOf(b))
        }
      }
    }
    out.push(...next)
    front = next
  }
  return out
}

// Every write that takes the named things out, for one commit.
let burial = async (
  graph: Graph,
  exclusions: Omitted,
  now: number,
): Promise<Bundle[]> => {
  let ids = idsOf(known(exclusions))
  let { read, standing } = reading(graph)
  let [spaceIds, people] = [ids('space'), ids('person')]
  let spaces = (await standing(spaceIds)).filter((b) => b.space)
  let erased = new Set(spaceIds), gone = new Set<string>()
  let out: Bundle[] = [], commits: { of: string; shas: string[] }[] = []
  let git = {
    read: async (q: Parameters<Graph['read']>[0]) => await graph.read(q),
    write: () => Promise.reject(new Error('a scrub only reads Git refs')),
  }

  for (let space of spaces) {
    let eid = eidOf(space)
    let apps = await graph.read(line`.app.space=${eid}&?trashed`) as Row[]
    let [going, moved] = [true, false].map((named) =>
      apps.filter((app) => exclusions.omits('app', eidOf(app)) == named)
    )
    let away = new Set(moved.map(eidOf))
    let hosts = (await graph.read(hostsAt(line`=${eid}`)) as Row[]).map(hostOf)
    let follows = (h: typeof hosts[number]) =>
      !h.space && away.has(h.serves ?? '')
    let names = new Set(hosts.filter(follows).map((h) => h.name))
    let owners = await graph.read(
      line`.member.space=${eid}&.member.role=owner`,
    ) as Row[]
    out.push(
      ...moved.map((app) => left(space, app)),
      ...names.size
        ? (await graph.read(line`.domain_zone.space=${eid}`) as Row[])
          .filter((b) => names.has(String(b.domain_zone!.name)))
          .map(({ entity }) => ({ entity, domain_zone: { space: null } }))
        : [],
      ...spaceBurial(
        {
          space: buriedOf(space),
          apps: going.map(buriedOf),
          hosts: hosts.filter((h) => !follows(h)),
          bought: await boughtBy(graph, eid, now),
        },
        // Who confirmed is not recorded, so its domains are kept for an owner.
        owners.map((b) => id(b.member!.person)).find((p) =>
          p && !people.includes(p)
        ),
        now,
      ),
    )
    commits.push({
      of: eid,
      shas: await commitsOf(git, going.map(eidOf), [eid]),
    })
  }

  for (let app of await standing(ids('app'))) {
    let space = id(app.app?.space)
    if (!app.app || erased.has(space)) continue
    let hosts = space
      ? (await graph.read(hostsAt(line`=${space}`)) as Row[]).map(hostOf)
      : []
    out.push(...appBurial({ eid: space }, buriedOf(app), hosts, now))
    commits.push({
      of: eidOf(app),
      shas: await commitsOf(git, [eidOf(app)]),
    })
  }

  out.push(...await heirs(graph, people, erased))
  for (let person of people) {
    // A visit names its browser, which outlives the person.
    let given = await visits({
      query: async (q) => await graph.read(q as Line),
      apply: git.write,
    }, { by: person })
    out.push(
      ...given.map(({ eid }) => ({ entity: { eid }, visit: null })),
    )
  }
  for (let b of await standing(people)) gone.add(eidOf(b))

  // A line outlives its space until the carrier takes the number back, which
  // it had: neither the line nor that work comes back.
  let lines = [
    ...(await standing(ids('number'))).filter((b) => b.phone_line),
    ...await read(
      (some) => line`.phone_line.space=${some}&?trashed`,
      spaceIds,
    ),
  ]
  let lineIds = [...new Set([...ids('number'), ...lines.map(eidOf)])]
  for (let b of lines) {
    let space = id(b.phone_line!.space)
    if (gone.has(eidOf(b))) continue
    gone.add(eidOf(b))
    out.push(erasure('number', eidOf(b), space, now, buriedOf(b).trashed))
  }
  for (
    let b of await read((some) => line`.phone_release.line=${some}`, lineIds)
  ) gone.add(eidOf(b))
  let numbers = [...new Set(lines.map((b) => String(b.phone_line!.number)))]
  let place = (space: unknown, number: unknown) =>
    JSON.stringify([id(space), number])
  let worn = new Set(
    lines.map((b) => place(b.phone_line!.space, b.phone_line!.number)),
  )
  for (
    let b of await read(
      (some) => line`.phone.number=${some}&(.space|.app)&?app&?space`,
      numbers,
    )
  ) {
    let at = place(b.app ? b.app.space : eidOf(b), b.phone!.number)
    if (worn.has(at)) {
      out.push({ entity: b.entity, phone: null })
    }
  }

  let named = (await standing(ids('hostname'))).filter((b) => b.hostname)
  for (let b of named) gone.add(eidOf(b))
  for (
    let b of await read(
      (some) => line`.hostname.to=${some}`,
      named.map((b) => String(b.hostname!.name)),
    )
  ) out.push({ entity: b.entity, hostname: { to: null } })
  for (let b of await standing(ids('domain_zone'))) {
    if (b.domain_zone) out.push({ entity: b.entity, domain_zone: null })
  }

  let plan = [
    ...commits.flatMap(({ of, shas }) => retiringCommits(shas, of)),
    ...out,
    ...[...gone].map((eid) => ({ entity: { eid }, tombstone: {} })),
  ]
  // What was dead by the cut may have left rows standing too.
  let { died } = await copies(graph, exclusions)
  let fell = new Set(
    await falling(graph, [
      ...plan.filter(dead).map(eidOf),
      ...DYING.flatMap(ids),
      ...died.map(eidOf),
    ], plan),
  )
  return [
    ...plan.filter((b) => !fell.has(eidOf(b))),
    ...[...fell].map((eid) => ({ entity: { eid }, tombstone: {} })),
  ]
}

let retirements = async (graph: Graph) =>
  await graph.read(line`.mcp_retirement`) as Row[]

/** Take what was erased since the cut out of a staged directory: its live
 * rows, their saved copies and their history. The outbox goes on from the last
 * exclusion read. Ask {@link erasedSecrets} first, which reads the rows this
 * removes. */
export let scrubDirectory = async (
  graph: Graph,
  exclusions: Omitted,
  now: number = Date.now(),
): Promise<Scrubbed> => {
  let plan = await burial(graph, exclusions, now)
  let applied = plan.length ? await graph.apply(plan, { trusted: true }) : []
  let { named, died } = await copies(graph, exclusions)
  // What a removed MCP server owes: its credentials, which the restored vault
  // was never given, and a letter to an owner, who may be the person erased.
  let owed = await retirements(graph)
  if (owed.length) {
    await graph.apply(
      owed.map(({ entity: { eid } }) => ({ entity: { eid }, tombstone: {} })),
      { trusted: true },
    )
  }
  let ids = idsOf(exclusions.addresses)
  let beside = new Set([
    ...applied.filter((b) => dead(b) || b.visit === null).map(eidOf),
    ...died.map(eidOf),
    ...owed.flatMap((b) => [eidOf(b), ...b.mcp_retirement!.rows as string[]]),
  ])
  // What was named goes last, since its copy is what finds the others again.
  for (
    let some of [
      ...bites([...beside.difference(new Set(named))], SOME),
      ...bites(named, SOME),
    ]
  ) await purgeEntities(graph, some)
  await outbox({
    read: (q) => graph.read(q),
    apply: (rows) => graph.apply(rows, { trusted: true }),
  }, { now: () => now }).resume(exclusions.through)
  let unplaced = ids('space').length
    ? await graph.read(line`.app&!app.space&.fields=app.slug`)
    : []
  return { unplaced: unplaced.map(eidOf) }
}

/** The vault rows that go with what was erased, for `keptVaultRows` (@yaks/d1)
 * to leave out beside the credentials named themselves: every key, limit,
 * browser sign-in and mail key of a space, person or domain. It rehearses the
 * scrub and writes nothing, so ask before {@link scrubDirectory}. */
export let erasedSecrets = async (
  graph: Graph,
  exclusions: Omitted,
  now: number = Date.now(),
): Promise<Set<string>> => {
  let plan = await burial(graph, exclusions, now)
  let applied =
    (plan.length
      ? await graph.apply(plan, { trusted: true, check: true })
      : []) as Row[]
  let { read, standing } = reading(graph)
  let rows = [
    ...await standing(applied.filter(dead).map(eidOf)),
    ...(await copies(graph, exclusions)).died,
  ]
  let out = new Set(
    rows.map(eidOf).flatMap((
      eid,
    ) => [...vaultEids(eid), toolsEid(eid), checkpointId(eid)]),
  )
  for (let b of [...applied, ...await retirements(graph)]) {
    for (let eid of b.mcp_retirement?.secrets as string[] ?? []) out.add(eid)
  }
  for (let b of rows) {
    if (b.mail_domain?.name) {
      let name = String(b.mail_domain.name)
      out.add(keyId(name)).add(sendingKeyId(name))
    }
    // A sign-in from before each had a connection.
    let revision = b.browser_login?.revision
    if (revision) out.add(String(revision)).add(savedId(String(revision)))
  }
  // A browser's sign-in is kept by who made it, where, and over which
  // connection, theirs or the space's.
  let seats = rows.filter((b) => b.member).map((b) => ({
    space: id(b.member!.space),
    person: id(b.member!.person),
  }))
  let owners = [...new Set(seats.flatMap((s) => [s.space, s.person]))]
    .filter(Boolean)
  let links = [
    ...rows.filter((b) => b.connection),
    ...await read((some) => line`.connection.owner=${some}`, owners),
  ]
  for (let seat of seats) {
    for (let b of links) {
      if (![seat.space, seat.person].includes(id(b.connection!.owner))) continue
      out.add(savedId(browserRevision(eidOf(b), seat)))
    }
  }
  let ids = idsOf(exclusions.addresses)
  for (let b of await read((some) => line`.draft.by=${some}`, ids('person'))) {
    let text = String(b.draft!.text ?? '')
    if (draftReference(text)) out.add(text.slice('yak_draft_'.length))
  }
  return out
}

/** Take what was erased from `app` since the cut out of one of its stores.
 * The restore leaves an upload's bytes out by itself. */
export let scrubStore = async (
  graph: Graph,
  app: string,
  exclusions: Omitted,
): Promise<Pick<Freed, 'erased' | 'uploads'>> => {
  let eids = rowsNamed(
    known(exclusions).filter(({ kind, id }) =>
      (kind == 'row' || kind == 'upload') && id.startsWith(`${app}/`)
    ),
  )
  let out = { erased: [] as string[], uploads: [] as string[] }
  for (let some of bites([...new Set(eids)], SOME)) {
    let { erased, uploads } = await erase(
      graph,
      some,
      (rows) => graph.apply(rows, { trusted: true }),
    )
    out.erased.push(...erased)
    out.uploads.push(...uploads)
  }
  return out
}
