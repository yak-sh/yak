// Confirmation links, the directory inventory, and what trash or erasure retains.
import { takenOut, unanswered } from '@yaks/domains/zone'
import { shown } from '@yaks/phone'
import type { Plans } from '@yaks/host/payments'
import { isTestAddress } from '@yaks/platform/bots'
import type { App, MailDomain, Space } from '@yaks/platform/directory-types'
import {
  type Bought,
  boughtOf,
  erasedLine,
  home,
  movedLine,
  type Owning,
  trashedLine,
  under as boughtName,
} from '@yaks/domains/erasure'
import { erasureHost, keeping as homes } from '@yaks/platform/domain-host'
import { apex, appUrl, type Host as HostEnv } from '@yaks/platform/host'
import { LIFE } from '@yaks/identity/confirm'
import { confirmation } from '@yaks/mail/letters'
import { envelope } from '@yaks/platform/host'
import { platformSpace, protectedSpace } from '@yaks/platform/names'
import { dollars, perUnit } from '@yaks/text/money'
import { planSettings } from '@yaks/platform/routes'
import { opened, seal } from '@yaks/platform/seal'
import { goes, goesOn } from '@yaks/store/trash-expiry'
import { erasure } from '@yaks/store/erasure'
import type { Bundle } from '@yaks/graph'
import type { Trash, TrashPage } from '@yaks/graph/trash'

/** The inventory reads used by a space's confirmation. */
export type Directory = Owning<Space> & {
  domainOrders: (space: Space) => Promise<Parameters<typeof boughtOf>[0]>
  members: (space: Space) => Promise<string[]>
  nameAt: (person: string) => Promise<string | null>
  emailAt: (person: string) => Promise<string | null>
  apps: (space: Space) => Promise<App[]>
  hosts: (space: Space) => Promise<Doomed['hosts']>
  zones: (space: Space) => Promise<Doomed['zones']>
  lines: (space: Space) => Promise<Doomed['lines']>
}

export { LIFE }

// What the letter carries: the space, the person it was mailed to, the unix
// second it dies, and whether the button under it trashes or erases. The kernel signs
// it; nobody else can mint one — so `forever` cannot be talked onto a link,
// which is the whole reason it rides in here rather than in the query string.
export type Ticket = {
  space: string
  person: string
  exp: number
  forever?: boolean
}

export let ticket = (
  space: Space,
  person: string,
  secret: string,
  forever = false,
): Promise<string> =>
  seal(
    'erase',
    {
      space: space.eid,
      person,
      exp: Math.floor((Date.now() + LIFE) / 1000),
      ...(forever ? { forever: true } : {}),
    } satisfies Ticket,
    secret,
  )

export let ticketed = async (
  token: string,
  secret: string,
  now: number = Date.now(),
): Promise<Ticket | null> => {
  let t = await opened<Ticket>('erase', token, secret)
  return t && typeof t.space == 'string' && typeof t.person == 'string' &&
      typeof t.exp == 'number' && t.exp * 1000 > now
    ? { space: t.space, person: t.person, exp: t.exp, forever: !!t.forever }
    : null
}

// The door itself, and the door with a ticket in hand — the address the
// letter carries and the page posts back to.
export let door = (slug: string, token?: string, env: HostEnv = {}): string =>
  `https://${apex(env)}/space/${slug}/delete` +
  (token ? `?t=${encodeURIComponent(token)}` : '')

// Everything one space's death takes with it, read before anything moves —
// the census the letter and the page both name, and the list the act itself
// walks. Members are named, never addressed: a name is what the platform says
// out loud about a person (T-32654).
export type Doomed = {
  space: Space
  apps: App[]
  hosts: {
    eid: string
    name: string
    space?: string
    mail: MailDomain | null
  }[]
  /** the connected domains whose DNS goes with it (directory.ts `zones`), or
   * only our records where the zone is its owner's own (`theirs`) */
  zones: { name: string; theirs: boolean }[]
  lines: { eid: string; number: string; monthly: number }[]
  members: { person: string; name: string | null }[]
  /** domains the space bought, which erasing it keeps for `person` */
  bought: Bought[]
  person?: string
  /** the space of theirs that takes them, where they have one */
  to?: Space
}

// The hostnames that go with the space: every one but a bought domain's,
// which stay, so the name is nobody else's to claim.
export let going = (d: Doomed): Doomed['hosts'] =>
  d.hosts.filter((h) => !boughtName(h.name, d.bought))

/** What a burial reads of an app or space. */
export type Buried = { eid: string; trashed?: { at: string } | null }

/** What one commit writes to erase a space: its own death, which cascades to
 * whatever names it, the record that it and its apps went, and the hostnames it
 * leaves by. A domain it bought is marked for `place_domains` to move to
 * `person`, and that domain's hostnames leave the space first, so its death
 * doesn't take them. */
export let spaceBurial = (
  d: {
    space: Buried
    apps: Buried[]
    hosts: { eid: string; name: string; space?: string }[]
    bought: Bought[]
  },
  person: string | null | undefined,
  now: number,
): Bundle[] => {
  let at = new Date(now).toISOString()
  let [kept, gone] = [true, false].map((bought) =>
    d.hosts.filter((h) => boughtName(h.name, d.bought) == bought)
  )
  return [
    ...person
      ? d.bought.map(({ eid }) => ({
        entity: { eid },
        domain_unplaced: { person, at },
      }))
      : [],
    ...kept.map(({ eid }) => ({
      entity: { eid },
      hostname: { space: null, serves: null, to: null },
    })),
    { entity: { eid: d.space.eid }, tombstone: {} },
    erasure('space', d.space.eid, d.space.eid, now, d.space.trashed),
    ...d.apps.map((a) => erasure('app', a.eid, d.space.eid, now, a.trashed)),
    ...gone.filter((h) => !h.space).map(({ eid }) => ({
      entity: { eid },
      tombstone: {},
    })),
  ]
}

/** What one commit writes to erase an app from a space that stands. Each of
 * the space's `hosts` that opened the app stays with the space, serving
 * nothing. */
export let appBurial = (
  space: Pick<Space, 'eid'>,
  app: Buried,
  hosts: { eid: string; space?: string; serves: string | null }[],
  now: number,
): Bundle[] => [
  ...hosts.filter((h) => h.serves == app.eid && !h.space).map(({ eid }) => ({
    entity: { eid },
    hostname: { space: space.eid, to: null },
  })),
  { entity: { eid: app.eid }, tombstone: {} },
  erasure('app', app.eid, space.eid, now, app.trashed),
]

/** Every saved copy that went into the trash in the commit one of `eids` died
 * in: what its death took along, for an erasure cut off before purging it. */
export let diedWith = async (
  trash: (eids: string[], page: TrashPage) => Trash[] | Promise<Trash[]>,
  eids: string[],
): Promise<Bundle[]> => {
  let named = new Set(eids), out: Bundle[] = []
  if (!eids.length) return out
  for (let after: string | undefined;;) {
    let page = await trash(eids, { limit: 100, after })
    for (let { bundles } of page) {
      let whole = bundles.some((b) =>
        !b.$partial && named.has(b.entity.eid) &&
        (b.app || b.space || b.person || b.phone_line || b.hostname)
      )
      if (whole) out.push(...bundles)
    }
    if (page.length < 100) return out
    after = page.at(-1)!.id
  }
}

export let doomed = async (
  dir: Directory,
  space: Space,
  person?: string,
): Promise<Doomed> => {
  let bought = boughtOf(await dir.domainOrders(space))
  let members: Doomed['members'] = []
  for (let person of await dir.members(space)) {
    members.push({ person, name: await dir.nameAt(person) })
  }
  return {
    space,
    apps: await dir.apps(space),
    hosts: await dir.hosts(space),
    zones: await dir.zones(space),
    lines: await dir.lines(space),
    members,
    bought,
    person,
    to: bought.length && person
      ? await home(dir, homes, person, space.eid)
      : undefined,
  }
}

// A space that is nobody's work: everyone with a way in is a test account
// (@yaks/platform/bots), or nobody has one at all. The letter exists so an
// assistant cannot delete a person's work on its own; with no person in the
// space there is nobody to ask, so the act asked for happens at once (tools.ts
// `space_delete`). A protected space has somebody waiting on it even with only
// test accounts in it, a directory's next reviewer, so it takes the letter,
// which only the fleet can read.
export let nobodys = async (
  dir: Pick<Directory, 'emailAt'>,
  d: Doomed,
): Promise<boolean> => {
  if (protectedSpace(d.space)) return false
  for (let m of d.members) {
    if (!isTestAddress(await dir.emailAt(m.person) ?? '')) return false
  }
  return true
}

// Why this space may not be deleted at all, or empty. Two of them, and both
// are refusals rather than a warning, because each is something that outlives
// the delete and costs somebody money or breaks the platform:
//
//   the meta space is the directory itself — deleting it would take every
//   space, app and membership on the platform with it, whoever owns `yak`
//   (tools.ts app_delete holds the same line for its app);
//
//   a space whose subscription has not ended holds one this door does not
//   cancel, and a subscription with nothing left to bill for is a charge
//   every month for a space that is gone. Over is where the payment provider
//   says its status stands (payments.ts, `ended`), which it never moves a
//   subscription out of. Cancelling is the person's own, at their billing
//   page, and it is one click away.
export let refused = async (
  space: Space,
  env: HostEnv,
  plans: (env: HostEnv) => Promise<Pick<Plans, 'standing'>>,
): Promise<string> =>
  platformSpace(space)
    ? 'The platform space cannot be deleted.'
    : space.plan?.subscription &&
        (await plans(env)).standing(space.plan.status) != 'ended'
    ? `${space.slug} is subscribed to the Plus plan. ` +
      'Cancel the subscription first with "Manage billing" at ' +
      `${planSettings(space.slug, env)}, and delete it after that, so ` +
      'nothing keeps billing for a space that is gone'
    : ''

// What is about to be destroyed, as lines a person reads: the apps by name
// with the address each answers at, every domain, everyone who loses their
// way in, and the address itself going back into circulation. The same lines
// go in the letter, on the confirmation page, and in the answer the agent
// reads out, so nobody is told three different stories.
export let naming = (d: Doomed, env: HostEnv = {}): string[] => [
  ...d.apps.map((app) =>
    `${app.title} (${appUrl(d.space, app, env)}) — its pages, its files and ` +
    'everything it has saved'
  ),
  ...going(d).map((h) => `${h.name} stops serving and is given back`),
  ...d.bought.map((b) => erasedLine(b, d.to, erasureHost(env))),
  ...d.zones.filter((z) => !boughtName(z.name, d.bought))
    .map((z) => (z.theirs ? takenOut : unanswered)(z.name)),
  ...d.lines.map((l) =>
    `${shown(l.number)} will be returned to the phone company automatically`
  ),
  ...(d.members.length > 1
    ? [
      `${d.members.length} people lose their way in: ` +
      d.members.map((m) => m.name ?? 'someone').join(', '),
    ]
    : []),
  `the address ${d.space.slug}.${apex(env)} goes back into circulation, so ` +
  'somebody else may take it later — any link to it stops being yours',
]

// The date a space goes for good: its mark's, or the one a delete made now
// gives it. None for one the trash keeps.
let leaving = (d: Doomed, now: number) =>
  goesOn(d.space.trashed ?? { until: goes(now) })

// The same census said as what a trash does, which is a different list and
// not a softer wording of that one: nothing here is destroyed, so every line
// says what stops rather than what goes, and the last line is the opposite of
// the last line above — the address is held, not released.
export let keeping = (
  d: Doomed,
  env: HostEnv = {},
  now: number = Date.now(),
): string[] => [
  ...(d.apps.length
    ? [
      (d.apps.length == 1
        ? `${d.apps[0].title} stops answering. `
        : `${d.apps.length} apps stop answering. `) +
      (d.space.trashed
        ? 'Everything is kept.'
        : 'Everything is kept for 30 days.'),
    ]
    : []),
  ...going(d).map((h) => `${h.name} stops serving until the space is back`),
  ...d.bought.map((b) => trashedLine(b, erasureHost(env))),
  ...d.lines.map((l) =>
    `${shown(l.number)} stays the space's, and costs ${
      perUnit(dollars(l.monthly), 'month')
    } until it is erased`
  ),
  ...(d.members.length > 1
    ? [
      `${d.members.length} people lose their way in until then: ` +
      d.members.map((m) => m.name ?? 'someone').join(', '),
    ]
    : []),
  `the address ${d.space.slug}.${
    apex(env)
  } is held for you while in the trash — ` +
  'nobody else can take it, and every link to it works again the moment you ' +
  'restore the space',
  ...(leaving(d, now)
    ? [
      `on ${
        leaving(d, now)
      } all of it is erased for good, unless you restore the space first`,
    ]
    : []),
]

// The letter an agent's ask sends, from the space's Operator
// (@yaks/mail/letters `confirmation`), and never counted against a
// space's month: refusing to send it would lock a person inside a space they
// are trying to close. The directory sends it, so a space already in the
// trash still gets the letter that erases it.
export let letter = (
  d: Doomed,
  link: string,
  forever = false,
  env: HostEnv = {},
): { from: string; name: string; subject: string; body: string } => {
  let erasing = forever && !!d.space.trashed
  return {
    ...envelope(d.space, env),
    ...confirmation({
      space: d.space,
      subject: `Delete ${d.space.slug}.${apex(env)}?`,
      asked: `Your assistant asked to delete ${d.space.slug}.${apex(env)}.`,
      link,
      what: erasing ? 'It cannot be undone. What happens:' : 'It puts the ' +
        'space in the trash. ' + (leaving(d, Date.now())
          ? `You can bring it back until ${
            leaving(d, Date.now())
          }, when it is ` +
            'erased for good. '
          : 'You can bring it back at any time. ') +
        'What stops until you do:',
      lines: erasing ? naming(d, env) : keeping(d, env),
    }),
  }
}

// What a space's trashing says back — `went`'s opposite number, and the same
// sentence on the confirmation page and in the answer the agent reads out, so
// nobody is told two different stories about where their space went.
export let kept = (d: Doomed, env: HostEnv = {}): string =>
  `${d.space.slug}.${
    apex(env)
  } is in the trash. Nothing was erased: ${d.apps.length} ${
    d.apps.length == 1 ? 'app' : 'apps'
  }, their files and everything they ` +
  'saved are all kept, and the address is held. Restore it ' +
  (leaving(d, Date.now()) ? `before ${leaving(d, Date.now())}` : 'any time') +
  ' — ' +
  `signed in at https://${d.space.slug}.${apex(env)}/, or ` +
  `space_restore(space: '${d.space.slug}').` +
  (leaving(d, Date.now()) ? ' On that date it is erased for good.' : '')

/** The pending phone-number returns included in a purge receipt. */
export let returnsOf = (numbers: string[]): string =>
  numbers.length
    ? ` yaks.app will keep trying automatically to return ${
      numbers.map(shown).join(', ')
    } to the phone company. The return needs no action from you.`
    : ''

// What went, as a sentence: the same summary the page and the tool answer
// both say back.
export let went = (
  d: Doomed,
  out: {
    files: number
    apps: number
    hosts: number
    trashed?: boolean
    returning?: string[]
  },
  env: HostEnv = {},
): string =>
  out.trashed
    ? kept(d, env)
    : `${d.space.slug}.${apex(env)} is gone: ${out.apps} ${
      out.apps == 1 ? 'app' : 'apps'
    }, ${out.files} ${out.files == 1 ? 'file' : 'files'}, everything they ` +
      `saved${
        out.hosts
          ? `, ${out.hosts} ${out.hosts == 1 ? 'domain' : 'domains'} given back`
          : ''
      }. The address is free for somebody else to take.${
        d.bought.map((b) => ` ${movedLine(b, d.to, erasureHost(env))}`).join('')
      }${returnsOf(out.returning ?? [])}`

/** A restore tells its caller which of its words another app homes now. */
export let restoredWords = (
  app: string,
  by: Record<string, string[]>,
): string =>
  Object.entries(by).map(([at, names]) => {
    let words = names.join(', ')
    return ` ${words} ${names.length == 1 ? 'is' : 'are'} also ${at}'s, ` +
      `declared there while ${app} was in the trash: ${app}'s pages keep ` +
      `their own ${words}, and the rest of the space uses ${at}'s.`
  }).join('')

/** A restore tells the person when its address changed. */
export let restoredAddress = (previous: string, slug: string): string =>
  previous == slug
    ? ''
    : ` Its previous address was /${previous}/; it is now /${slug}/.`

/** How a space in the trash comes back, to someone who can or cannot do it. */
export let spaceRestoreHint = (slug: string, canRestore: boolean): string =>
  canRestore
    ? `space_restore(space: '${slug}') brings it back`
    : 'ask an owner of the space to restore it'
