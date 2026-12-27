// The apps a caller reaches: every app of every space they belong to, those
// they use as a customer, and one they address. The commands, the graph reads
// and the roster a connector gives an agent all walk these.
import { part } from '@yaks/effects/progress'
import { mode, reads } from '@yaks/member'
import { asCaller, type Calls, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { platformSpace } from '@yaks/platform/names'
import type { Reach } from '@yaks/store/store-reach'
import type { Tools } from '@yaks/tools/declared'
import { caught } from '@yaks/workerd/defects'
import type { Caller } from './app-command.ts'
import { type Offering, picked } from './command-pool.ts'

export type Reached = Awaited<ReturnType<Directory['reachable']>>[number]

/** The caller a walk is made for. */
export type ReachCtx = Calls & {
  dir: Directory
  /** the sole app this conversation reaches */
  contentApp?: string
  /** the space an Operator works in */
  operatorScope?: { space?: string; administrative?: boolean }
}

/** What a host lends the walk: what each app declares, and its roles. */
export type ReachHost<C> = {
  standing: (
    ctx: C,
    space: Space,
    app: App,
    role: Reached['role'] | null,
    roles: string[],
  ) => Promise<Partial<Who> & { role: Who['role'] }>
  /** reads what several apps declare in one trip, for `tools` to answer from */
  declared: (
    ctx: C,
    apps: { space: Space; app: App }[],
    holder?: string,
  ) => Promise<void>
  tools: (ctx: C, space: Space, app: App) => Promise<Tools>
  /** the person as an app's customer (@yaks/selling/customers) */
  customer: (person: string | null, access: unknown) => Caller
  offeredTo: (tools: Tools, who: Caller) => Tools
}

export type AppReach<C> = {
  reachable: (ctx: Pick<C, 'dir' & keyof C | 'person' & keyof C>) => Promise<
    Reached[]
  >
  inReach: (ctx: C) => Promise<Reach[]>
  offerings: (ctx: C, mine: Reached[]) => Promise<Offering[]>
  serving: (ctx: C, said: string, seated?: Offering[]) => Promise<Offering[]>
}

/** The apps a host's callers reach. */
export let appReach = <C extends ReachCtx>(host: ReachHost<C>): AppReach<C> => {
  // Every app this caller can reach, with the space it is in — the walk both
  // the listing and a call resolve through. Two apps in two spaces can share a
  // slug, and then one name means two things: the first is the one that
  // answers, and a call for the other says which spaces have it.
  //
  // The directory answers membership, spaces and apps together.
  //
  // Each row carries the caller's seat role in its space, so whoever lists or
  // runs a command already knows who is asking without reading the seat again.
  let reachable = (ctx: Pick<C, 'dir' | 'person'>) =>
    ctx.dir.reachable(ctx.person)

  // Every store the caller reaches: every app in every space they belong to,
  // since an entity spans apps and only the whole set can compose it (T-32698).
  // Graph reach comes from space seats and app grants, filtered by the app's
  // access. The directory reads it in one snapshot however many apps it holds.
  //
  // And the trash is out of reach, whichever row wears the word (erase.ts,
  // T-34430, T-34431). This is the same answer `reachable` gives the roster, and
  // the two have to agree: a deleted app that still turned up in the passage
  // `about` and `initialize` put at the top of an agent's context would be an
  // app the agent goes on filing things in after the person threw it away.
  // Naming one is the way back to it — `app_restore` and `space_restore`, and
  // any tool that names the app explicitly, resolve it by name (`inApp`).
  //
  // An Operator knows the space it works in, which a bare call does not (see
  // the top of this file), so someone with no seat there also reaches that
  // space's apps anyone may read, as a visitor to their pages does (`visiting`).
  let inReach = async (ctx: C): Promise<Reach[]> => {
    let reachable = await ctx.dir.reachable(ctx.person, true)
    let held = ctx.contentApp
      ? reachable.filter(({ app }) => app.eid == ctx.contentApp)
      : reachable
    let mine = (await Promise.all(
      held.map(async ({ space, app, role, roles, guest }) => {
        let standing = roles
          ? await host.standing(ctx, space, app, guest ? null : role, roles)
          : { role }
        let who = { ...asCaller(ctx, standing.role), ...standing }
        if (guest) who.guest = true
        return { space, app, who }
      }),
    )).filter(({ app, who }) => reads(mode(app.access), who.role))
    return ctx.contentApp ? mine : [...mine, ...await visiting(ctx, held)]
  }

  // The public and open apps of the space an Operator works in, for whoever
  // holds no seat there, with no role: the store answers them as it answers a
  // stranger at the app's page. A seat already reaches every app of its space.
  let visiting = async (ctx: C, held: Reached[]): Promise<Reach[]> => {
    let eid = ctx.operatorScope?.space
    if (!eid || held.some((r) => r.space.eid == eid && !r.guest)) return []
    let space = await ctx.dir.at(eid)
    if (!space || space.trashed || platformSpace(space)) return []
    let had = new Set(held.map((r) => r.app.eid))
    return (await ctx.dir.live([space]))
      .filter((app) => !had.has(app.eid) && reads(mode(app.access), null))
      .map((app) => ({ space, app, who: asCaller(ctx, null) }))
  }

  let offerings = async (ctx: C, mine: Reached[]): Promise<Offering[]> => {
    // Every app's declaration at once: one round trip for the reach, not one
    // per app (T-34986).
    await host.declared(ctx, mine, ctx.person || undefined)
    return await Promise.all(
      mine.map(async ({ space, app, role, guest }) => ({
        space,
        app,
        guest,
        who: asCaller(ctx, role),
        tools: await host.tools(ctx, space, app),
      })),
    )
  }

  // The app at `said`, a <space>/<app> address, whoever holds a seat there.
  let addressedApp = async (ctx: C, said: string) => {
    let [slug, name, more] = said.split('/')
    if (!slug || !name || more != null) return []
    let space = await ctx.dir.space(slug)
    if (!space || space.trashed || platformSpace(space)) return []
    let app = await ctx.dir.app(space, name)
    return app && !app.trashed ? [{ space, app }] : []
  }

  // The apps a call means where the caller holds no seat: those they use as a
  // customer, or the one they addressed. Only an app that offers them something
  // is here, so any other is answered as one that is missing. An Operator works
  // for its own space and reaches none of these.
  let serving = async (
    ctx: C,
    said: string,
    seated: Offering[] = [],
  ): Promise<Offering[]> => {
    if (ctx.operatorScope || ctx.contentApp) return []
    let kept = await part(
      () => ctx.dir.customers(ctx.person),
      (error) => caught(error, { request: 'list the apps a customer uses' }),
    )
    let used = picked(kept.ok ? kept.value : [], said)
    if (!used.length) used = await addressedApp(ctx, said)
    let had = new Set(seated.map((o) => o.app.eid))
    let theirs = used.filter((r) => !had.has(r.app.eid))
    await host.declared(ctx, theirs, ctx.person || undefined)
    let out = await Promise.all(theirs.map(async ({ space, app }) => {
      let as = host.customer(ctx.person, app.access)
      return {
        space,
        app,
        customer: true,
        who: { ...asCaller(ctx, null), reads: as.reads },
        tools: host.offeredTo(await host.tools(ctx, space, app), as),
      }
    }))
    return out.filter((o) =>
      Object.values(o.tools).some((tool) => tool.discoverable !== false)
    )
  }

  return { reachable, inReach, offerings, serving }
}
