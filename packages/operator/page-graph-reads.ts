/**
 * What the page graph's door (./page-graph-door.ts) reads for a person, and what
 * a host lends it.
 *
 * @module
 */
import type { Confirming } from '@yaks/connections/connections-page'
import { refusal } from '@yaks/api/refuse'
import type { PlanSpace } from '@yaks/billing/plan-reads'
import { wireOf } from '@yaks/connector/person-wire'
import { repairRows } from '@yaks/dashboard/space-apps'
import {
  accountsSpace,
  offersQuery,
  suggestedSpace,
} from '@yaks/dashboard/space-pages'
import type { Desk } from '@yaks/dashboard/updates-across'
import { countsSpace, daySpace } from '@yaks/dashboard/visit-counts'
import type { Door } from '@yaks/durable-object/door'
import type { AccountApply } from '@yaks/friends/account-writes'
import type { Bundle } from '@yaks/graph'
import { status } from '@yaks/graph/errors'
import { admin, type AppTarget } from '@yaks/identity/admission'
import type { AgentRows } from '@yaks/identity/agent-rows'
import { writes } from '@yaks/member'
import type { PeopleApply } from '@yaks/member/people-writes'
import type { Who } from '@yaks/platform/caller'
import type { Said } from '@yaks/platform/cookie'
import type { Directory } from '@yaks/platform/directory-client'
import type { Role, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { whole } from '@yaks/query'
import type { Frame } from '@yaks/reach'
import type { DraftActing } from '@yaks/release/draft-actions'
import type { Donations } from '@yaks/selling/donation-loans'
import type { Part, PaymentAct } from '@yaks/selling/payment-rows'
import { fetchOf } from '@yaks/store/door'
import type { Reach } from '@yaks/store/store-reach'
import { CallError, refused as toolRefused } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import type { Clock } from '@yaks/workerd/timing'
import { versionOf } from '@yaks/workerd/worker-version'
import type { CanvasReads } from './canvas-read.ts'
import type { ListsReads } from './lists-reader.ts'
import { listRows, listsSpace } from './operator-lists.ts'
import { type ReadSettings, settingsRow } from './operator-settings.ts'
import type { Settings } from './operator-worn.ts'
import type { PersonReads } from './person-rows.ts'

export let TAGS = { request: 'reach door' }

/** What the page graph's door reads of its host's settings. */
export type PageEnv = Host & Parameters<typeof wireOf>[0] & {
  PAGE_GRAPH: Parameters<typeof fetchOf>[0]
  CF_VERSION_METADATA?: Parameters<typeof versionOf>[0]
}

/** The person whose tab asks, as a host's tools take a caller. */
export type PageCaller<E> = {
  env: E
  dir: Directory
  person: string
  reopen?: () => Directory
  clock?: Clock
}

/** What a host lends the page graph's door: the reads and writes of the
 * packages that own each line, bound to its stores. */
export type PageHost<E> =
  & AgentRows<E>
  & CanvasReads<E>
  & Pick<PersonReads<E>, 'personRows' | 'visitsRows' | 'visitDay'>
  & Pick<ListsReads<E>, 'listsOf'>
  & {
    accountApply: AccountApply<E>
    peopleApply: PeopleApply<E>
    /** a person's writes about how they are told things */
    reachedApply: (
      bundles: Bundle[],
      env: E,
      dir: Directory,
      who: Who,
      person: string,
    ) => Promise<Bundle[]>
    directoryAt: (env: E) => Directory
    /** the directory's store, watched for a person's lines */
    directoryDoor: (env: E) => Door
    /** the stores the caller reaches */
    inReach: (ctx: PageCaller<E>) => Promise<Reach[]>
    read: (
      env: E,
      reach: Reach[],
      line: ReturnType<typeof whole>,
      live?: boolean,
    ) => Promise<unknown>
    watch: (
      env: E,
      reach: Reach[],
      line: string,
      sink: (frame: Frame) => void,
    ) => () => void
    reachWrite: (
      ctx: PageCaller<E>,
      reach: Reach[],
      bundles: Bundle[],
      check: boolean,
      headers: Record<string, string>,
    ) => Promise<unknown>
    inAppRows: (
      ctx: PageCaller<E>,
      at: { space: string; app: string },
    ) => Promise<AppTarget>
    draftActing: (ctx: PageCaller<E>, req: Request) => Promise<DraftActing>
    updatesDesk: (env: E, dir: Directory) => Desk<Who>
    /** what a person's own reports in the space came to */
    repairStatus: (
      env: E,
      space: Space,
      who: Who,
    ) => Promise<Map<string, string>>
    /** the door to a space's Operator store */
    builderOf: (
      env: E,
      space: string,
    ) => (make: () => Request) => Promise<Response>
    storeQuery: (env: E, space: Space, who: Who, q: string) => Promise<unknown>
    storeApply: (
      env: E,
      space: Space,
      who: Who,
      bundles: Bundle[],
    ) => Promise<Bundle[]>
    settingsAt: (
      env: E,
      space: Space,
      who: Who,
      set?: Settings,
    ) => Promise<Space>
    choicesFor: (env: E, space: Space) => Promise<ReadSettings>
    paymentRead: (
      env: E,
      dir: Directory,
      space: PlanSpace,
      part: Exclude<Part, 'allowances'>,
      person: string,
      donations?: Donations | null,
    ) => Promise<Bundle[]>
    paymentApply: (
      act: PaymentAct,
      env: E,
      req: Request,
      dir: Directory,
      space: Space,
      person: string,
    ) => Promise<Bundle[]>
    shareDonationAccount: (
      env: E,
      dir: Directory,
      lender: Space,
      owner: string,
      act: { borrower: string; withdraw: boolean },
    ) => Promise<unknown>
    spaceRows: (
      env: E,
      dir: Directory,
      person: string,
      line: string,
    ) => Promise<Bundle[]>
    suggestedRows: (
      env: E,
      dir: Directory,
      person: string,
      space: string,
    ) => Promise<Bundle[]>
    accountDomainRows: (
      env: E,
      dir: Directory,
      person: string,
      space: string,
    ) => Promise<Bundle[]>
    offersFor: (env: E, query: string) => Promise<Bundle[]>
    spaceApply: (
      bundles: Bundle[],
      env: E,
      dir: Directory,
      who: Who,
      person: string,
      space: string,
    ) => Promise<Bundle[]>
    connectionsRow: (
      env: E,
      dir: Directory,
      who: Who & { person: string },
      space: Space,
      ask: string,
      opts?: { asking?: boolean },
    ) => Promise<Bundle>
    connecting: (
      req: Request,
      env: E,
      space: Space,
      who: Who,
      form: FormData,
      clock?: Clock,
    ) => Promise<Response | Said & { passkey?: Confirming }>
  }

// A refusal as @yaks/api says one, at its status; a failure is reported and
// said as 503, which the page's sync tries again.
export let refused = (e: unknown): Response => {
  if (e instanceof CallError) {
    return Response.json({
      error: e.code,
      message: e.message,
      ...e.ask ? { ask: e.ask } : {},
    }, {
      status: toolRefused(e).status,
    })
  }
  let code = (e as { status?: number } | null)?.status ?? status(e)
  if (code >= 400 && code < 500) {
    return Response.json(refusal(e), { status: code })
  }
  caught(e, TAGS)
  return new Response(null, { status: 503 })
}

export let signIn = (): Response =>
  Response.json(
    { error: 'Unauthorized', message: 'Sign in again.' },
    { status: 401 },
  )

/** A person's standing in a space: their seat, or the platform admin's as an
 * owner without one. */
export type Standing = { space: Space; role: Role; administrative?: boolean }

/** What the door and its socket read for one signed-in person. */
export type PageReading<E> = {
  caller: PageCaller<E>
  reach: () => Promise<Reach[]>
  /** their standing in a space they may write in */
  seatIn: (eid: string) => Promise<Standing | undefined>
  /** their standing in a space they own */
  owning: (eid: string) => Promise<Standing | undefined>
  settingsOf: (seat: Standing, set?: Settings) => Promise<Bundle>
  visitsOf: (
    line: string,
  ) => { space: string; read: () => Promise<Bundle[]> } | undefined
  repairsOf: (eid: string) => Promise<Bundle[]>
  /** whether a line is read once, as the page asks */
  once: (line: string) => boolean
  readOnce: (line: string) => Promise<Bundle[]>
  connectionsAt: (seat: Standing, ask: string) => Promise<Bundle[]>
}

/** What the door and its socket read, over what a host lends. */
export let pageReads = <E extends PageEnv>(host: PageHost<E>): (
  env: E,
  dir: Directory,
  who: Who,
  person: string,
) => PageReading<E> => {
  // What the door and its socket read for `who`, signed in as `person`.
  let reading = (env: E, dir: Directory, who: Who, person: string) => {
    let caller = { env, dir, person }
    let reach = async (): Promise<Reach[]> =>
      (await host.inReach(caller)).map((r) => ({
        ...r,
        who: { ...r.who, ...who.via ? { via: who.via } : {} },
      }))
    // The person's seat in the space `eid` names when `keeps` its role, or the
    // platform admin's standing there as an owner without one (tool.ts
    // `roleIn`): support acts on a person's space without joining it.
    let standing = async (
      eid: string,
      keeps: (role: Role) => boolean,
    ): Promise<Standing | undefined> => {
      let seat = (await dir.seated(person)).find((s) =>
        s.space.eid == eid && !s.space.trashed && keeps(s.role)
      )
      if (seat || !await admin({ dir, person })) return seat
      let space = await dir.at(eid)
      return space && !space.trashed
        ? { space, role: 'owner' as Role, administrative: true }
        : undefined
    }
    // The person's seat in the space a cards line asks about, when it lets
    // them write there: none, and the line is answered with nothing.
    let seatIn = (eid: string) => standing(eid, writes)
    // The Operator's settings in the space of `seat`, after writing `set`
    // there, when given, as its settings page's row.
    let settingsOf = async (
      seat: Standing,
      set?: Settings,
    ) => {
      let now = await host.settingsAt(
        env,
        seat.space,
        { ...who, role: seat.role },
        set,
      )
      return settingsRow(seat.space.eid, await host.choicesFor(env, now))
    }
    // Visits, which no store holds: the space a visits line asks of, and its
    // rows, read of the apps there the person may open.
    let visitsOf = (line: string) => {
      let counted = countsSpace(line)
      if (counted != undefined) {
        let { space, bots } = counted
        return {
          space,
          read: async () =>
            (await host.visitsRows(env, dir, person, space, bots)).counts,
        }
      }
      let day = daySpace(line)
      if (day != undefined) {
        return { space: day, read: () => host.visitDay(env, dir, person, day) }
      }
    }
    let repairsOf = async (eid: string) => {
      let seat = await seatIn(eid)
      if (!seat) return []
      let messages = await host.repairStatus(env, seat.space, {
        ...who,
        person,
        role: seat.role,
      })
      return repairRows(person, eid, messages)
    }
    // What the door reads as the page asks, once: what no store holds.
    let once = (line: string) =>
      // Older Apps tabs still ask for diagnostics. Return no rows.
      line.startsWith('.appBroken.space=') || offersQuery(line) != undefined ||
      suggestedSpace(line) != undefined || listsSpace(line) != undefined ||
      accountsSpace(line) != undefined
    let readOnce = async (line: string): Promise<Bundle[]> => {
      let query = offersQuery(line)
      if (query != undefined) return await host.offersFor(env, query)
      let suggesting = suggestedSpace(line)
      if (suggesting != undefined) {
        return await host.suggestedRows(env, dir, person, suggesting)
      }
      let accounts = accountsSpace(line)
      if (accounts != undefined) {
        return await host.accountDomainRows(env, dir, person, accounts)
      }
      let listing = listsSpace(line)
      if (listing != undefined) {
        if (!await seatIn(listing)) return []
        let { lists } = await host.listsOf(env, person, listing)
        return listRows(person, listing, lists)
      }
      return []
    }
    // The person's seat in the space a Connections line asks about, when they
    // own it: the page is its owners' alone (apps.ts `manage`).
    let owning = (eid: string) => standing(eid, (role) => role == 'owner')
    // The Connections page of the space `seat` is in, as `ask` asks it.
    let connectionsAt = async (
      seat: Standing,
      ask: string,
    ) => [
      await host.connectionsRow(
        env,
        dir,
        { ...who, person, role: seat.role },
        seat.space,
        ask,
      ),
    ]
    return {
      caller,
      reach,
      seatIn,
      settingsOf,
      visitsOf,
      repairsOf,
      once,
      readOnce,
      owning,
      connectionsAt,
    }
  }

  return reading
}
