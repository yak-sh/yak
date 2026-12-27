// The trial sweep (D-476): each hour, every space owed a trial of the
// Plus plan is given one, and every trial is kept: its clock stopped
// while its owners are away and started again when they are back, and the
// note it is owed sent by the space's Operator to its owners' own addresses.
// What a trial is and when a note is due is ./trial.ts's; this
// reads the directory, writes the marks and sends the letters.
//
// Nothing happens until `TRIALS` names the moment yaks.app began giving
// trials: until then, every space is on the terms it had. Spaces made before
// that moment start their trial at it, and are sent its notice; a person's
// first space made after starts its trial when it was made; any later space
// of theirs starts with its trial over, since a person tries once. A space
// that pays for a plan, or is given one (a comp, a comped month, the
// platform's own), is never given a trial, never paused and never written to.
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import {
  begun,
  days,
  due,
  letter,
  type Trial,
  trialOf,
  upkept,
} from './trial.ts'
import { paid, planName, PRICE, STARTER } from '@yaks/platform/plans'
import { starterOf, topUp } from './meter.ts'
import { planSettings } from '@yaks/platform/routes'
import { isFleetAddress, isTestAddress } from '@yaks/platform/bots'
import type { Directory } from '@yaks/platform/directory-client'
import type { MeteredSpace } from '@yaks/platform/directory-space'
import type { Host } from '@yaks/platform/host'
import type { Space } from '@yaks/platform/directory-types'
import type { Meta } from '@yaks/store/meta'
import { step, type Steps } from '@yaks/visits/funnel-step'
import { caught } from '@yaks/workerd/defects'

/** What a host lends the trial sweep. */
export type TrialHost = {
  env: Host & Steps & { TRIALS?: string }
  directory: () => Pick<
    Directory,
    'emailAt' | 'meteredSpaces' | 'owners' | 'whereabouts'
  >
  /** the directory's own graph */
  graph: () => Pick<Meta, 'query'>
  stamp: (mutation: { entities: Bundle[] }) => Promise<unknown>
  /** a letter yaks.app owes a person, sent by the space's Operator */
  owe: (
    space: Pick<Space, 'eid' | 'slug' | 'operator'>,
    letter: { to: string; person: string; subject: string; body: string },
  ) => Promise<unknown>
}

/** When yaks.app began giving trials (`TRIALS`, an ISO time), or none while
 * it gives none. */
export let since = (env: Pick<TrialHost['env'], 'TRIALS'>): number | null => {
  let at = Date.parse(env.TRIALS ?? '')
  return Number.isFinite(at) ? at : null
}

/** What a space is given when it has no trial: none when it has a plan or
 * is in the trash; from `from` with its notice owed, for a space made
 * before trials began; from when it was made, for a person's first space
 * made after; and over at birth for any other, since a person tries once. */
export let owed = (
  space: Pick<Space, 'tier' | 'trashed'>,
  made: number,
  first: boolean,
  from: number,
): Trial | null =>
  paid(space.tier) || space.trashed
    ? null
    : made < from
    ? begun(from, false)
    : first
    ? begun(made)
    : {
      at: new Date(made).toISOString(),
      through: new Date(made).toISOString(),
      told: 'started ended',
    }

// When an owner was last on yaks.app: signed in, used a page or a tool
// (`used`), or was on any channel their Operator hears them on
// (`whereabouts`, its Operator's page open, a letter or a text to it).
let seen = async (
  host: TrialHost,
  people: string[],
): Promise<number | null> => {
  if (!people.length) return null
  let dir = host.directory()
  let [rows, places] = await Promise.all([
    Promise.all(
      people.map((p) =>
        host.graph().query(line`.entity.eid=${p}&?used&?signed_in`)
      ),
    ),
    dir.whereabouts(people),
  ])
  let times = [
    ...rows.flat().flatMap((r) => [
      (r.used as { at?: string } | undefined)?.at,
      (r.signed_in as { at?: string } | undefined)?.at,
    ]),
    ...places.flatMap((r) =>
      r.whereabouts?.state == 'away' || r.whereabouts?.state == 'offline'
        ? []
        : [r.whereabouts?.at]
    ),
  ].map((t) => Date.parse(t ?? '')).filter(Number.isFinite)
  return times.length ? Math.max(...times) : null
}

// A space with no trial yet, as the sweep gives it one: when it was made and
// whether it is its owner's first (`started`).
let made = async (host: TrialHost, space: Pick<Space, 'eid'>) => {
  let [[row], [first]] = await Promise.all([
    host.graph().query(line`.entity.eid=${space.eid}&.fields=created.at`),
    host.graph().query(line`.started.space=${space.eid}&.fields=entity.eid`),
  ])
  let at = Date.parse(
    (row?.created as { at?: string } | undefined)?.at ?? '',
  )
  return { at: Number.isFinite(at) ? at : 0, first: !!first }
}

/** Give each space owed a trial its trial, and keep every trial: how many
 * spaces were written. */
export let trials = async (
  host: TrialHost,
  now: Date = new Date(),
): Promise<number> => {
  let from = since(host.env)
  if (from == null || now.getTime() < from) return 0
  let dir = host.directory()
  let n = 0
  for (let space of await dir.meteredSpaces()) {
    try {
      if (await kept(host, space, from, now)) n++
    } catch (e) {
      caught(e, { request: 'trial sweep', space: space.slug })
    }
  }
  return n
}

let kept = async (
  host: TrialHost,
  space: MeteredSpace,
  from: number,
  now: Date,
) => {
  let at = now.getTime()
  let trial = space.trial
  let starting: Trial | null = null
  if (!trial) {
    if (paid(space.tier) || space.trashed) return false
    let { at: born, first } = await made(host, space)
    starting = owed(space, born, first, from)
    if (!starting) return false
    trial = starting
  }
  // A plan took over: its trial waits on nothing and owes nobody a note.
  if (paid(space.tier) && !space.trialing && !starting) return false
  let dir = host.directory()
  let owners = await dir.owners(space)
  let up = upkept(trial, at, await seen(host, owners))
  let next = { ...trial, ...up?.patch }
  let note = due(next, at)
  if (!starting && !up && !note) return false
  // A trial begun for a space made before trials began carries the trial's
  // AI use, whatever its starter had left (@yaks/platform/plans `STARTER`).
  let short = starting && Date.parse(starting.at) == from
    ? Math.max(0, STARTER - starterOf(space, now))
    : 0
  await host.stamp({
    entities: [{
      entity: { eid: space.eid },
      plan_trial: starting
        ? { ...next, ...note ? { told: note.told } : {} }
        : { ...up?.patch, ...note ? { told: note.told } : {} },
      ...short ? { starter: { dollars: topUp(space, short, now) } } : {},
      $was: {
        plan_trial: {
          told: starting || trial.told == null ? null : token(trial.told),
        },
        ...short
          ? {
            starter: {
              dollars: space.starter == null ? null : token(space.starter),
            },
          }
          : {},
      },
    } as Bundle],
  })
  let who = await Promise.all(owners.map((p) => dir.emailAt(p)))
  for (let moved of up?.moved ?? []) {
    step(
      host.env,
      moved == 'paused' ? 'trial_paused' : 'trial_resumed',
      undefined,
      {
        who,
      },
    )
  }
  if (note?.note == 'ended') step(host.env, 'trial_ended', undefined, { who })
  if (note) await sent(host, space, owners, who, note.note, next, at)
  return true
}

// The note, from the space's Operator to each owner at their own address:
// never to an address the fleet or a test holds.
let sent = async (
  host: TrialHost,
  space: Pick<Space, 'eid' | 'slug' | 'operator'>,
  owners: string[],
  addresses: (string | null)[],
  note: Parameters<typeof letter>[0],
  trial: Trial,
  now: number,
) => {
  let words = letter(note, {
    slug: space.slug,
    operator: space.operator,
    left: days(trialOf(trial, now).left),
    plans: planSettings(space.slug, host.env),
    plan: planName('plus'),
    price: PRICE.plus,
  })
  for (let [i, to] of addresses.entries()) {
    if (!to || isFleetAddress(to) || isTestAddress(to)) continue
    await host.owe(space, { to, person: owners[i], ...words }).catch((e) =>
      caught(e, { request: 'trial letter', space: space.slug, note })
    )
  }
}
