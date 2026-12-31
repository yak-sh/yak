// What the tools saying who a space or an app is for reach for one caller:
// member_add, member_remove and grant (@yaks/member/space-tools), and the app
// role tools (@yaks/member/app-role-tools), over the directory. A host lends
// the app stores, the invitation's letter and the Operators a seat lets in.
import type { Door } from '@yaks/durable-object/door'
import type { Bundle, Comp } from '@yaks/graph'
import type { Admission, Admitting } from '@yaks/identity/admission'
import { noApp } from '@yaks/identity/admission'
import {
  DEFAULT,
  GRANT,
  held as granted,
  ledger,
  mint,
  revoke,
} from '@yaks/identity/grants'
import { addressee, canon, texted } from '@yaks/identity/signin'
import { sendable } from '@yaks/mail'
import { builtIn } from '@yaks/member'
import { appCodes } from '@yaks/member/app-authority'
import type { RoleReach } from '@yaks/member/app-role-tools'
import {
  type AppGrant,
  knownRoles,
  roleGrants,
  roleReview,
} from '@yaks/member/app-roles'
import type { Granting } from '@yaks/member/grant'
import { passLink, passRows } from '@yaks/member/pass-links'
import {
  type Invitations,
  inviteLinkFor,
  placeOf,
  room,
} from '@yaks/member/invite'
import type { Reach as Seats } from '@yaks/member/space-tools'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import { appUrl, type Host } from '@yaks/platform/host'
import { APP_ROLES } from '@yaks/platform/names'
import { type Meta, metaOf } from '@yaks/store/meta'
import { at } from '@yaks/store/store-reach'
import { refuse, text } from '@yaks/tools/arguments'
import { background, caught } from '@yaks/workerd/defects'
import { type Clock, clock } from '@yaks/workerd/timing'
import { appRoleReviewers } from './directory.ts'
import { stamp } from './directory-door.ts'
import { recipientOf } from './friend-recipient.ts'
import { nameOf } from './named.ts'

type Invited = Invitations<Host>
type Target = Awaited<ReturnType<RoleReach['roles']['target']>>

/** What these tools read of a call. */
export type PeopleCtx = Admitting & {
  env: Host & { SESSION_SECRET?: string; OAUTH_KV?: unknown }
  who?: Granting<Space>['signed']
  clock?: Clock
}

/** What a host lends them. */
export type PeopleHost<C extends PeopleCtx> =
  & Pick<Admission<C>, 'owns' | 'inSpace'>
  & {
    /** the directory, written as the platform */
    meta: (ctx: C) => Meta
    store: (ctx: C, space: Space, app: App) => Door
    /** the roles an app defines */
    roleRows: (ctx: C, space: Space, app: App) => Promise<Bundle[]>
    /** what `person` may do on an app */
    roleFor: (
      ctx: C,
      space: Space,
      app: App,
      person: string,
    ) => Promise<Parameters<typeof appCodes>[0]>
    /** the words of an app's live release */
    vocab: (ctx: C, space: Space, app: App) => ReturnType<Target['vocab']>
    /** what an app's draft says of a word its live release lacks */
    drafted: (
      ctx: C,
      on: { space: Space; app: App },
      who: Who,
      word: string,
    ) => ReturnType<Target['drafted']>
    /** mails an invitation (@yaks/member/invite) */
    send: (
      ctx: C,
      invitation: Parameters<Invited['send']>[2],
    ) => Promise<unknown>
    /** tells of an invitation made as a link */
    linkMade: (ctx: C, invitation: Parameters<Invited['linkMade']>[1]) => void
    /** takes out the Operators a lowered seat let in */
    leftWith: (
      dir: Directory,
      space: Space,
      person: string,
      now: Role | null,
      as: Record<string, string>,
    ) => Promise<Space[]>
    /** tells a person what they reach changed */
    reachChanged: (ctx: C, person: string) => Promise<unknown>
  }

/** What the tools reach. */
export type PeopleReach =
  & Seats<Space, App, { eid: string; role: Role }, AppGrant>
  & RoleReach

let address = (v: unknown) => {
  let at = canon(text(v, 'email'))
  if (!sendable(at)) {
    throw refuse('arguments', 'email: an address like name@example.com')
  }
  return at
}

// Who a member is by: their address, or the number they sign in with.
let contact = (v: unknown) => {
  let at = canon(text(v, 'email'))
  return texted(at) ? at : address(v)
}
let personBy = (dir: Directory, at: string) =>
  texted(at) ? dir.phoned(at) : dir.personAt(at)

/** The reach of one caller, over what a host lends. */
export let peopleReachOf = <C extends PeopleCtx>(
  host: PeopleHost<C>,
): (ctx: C) => PeopleReach => {
  let appRoleTarget = async (ctx: C, args: Comp) => {
    let { space, who } = await host.owns(ctx, args)
    let app = await ctx.dir.app(space, text(args.app, 'app'))
    if (!app) throw await noApp(ctx, space, args.app)
    return { space, app, who }
  }

  let selectedRoles = async (
    ctx: C,
    space: Space,
    app: App,
    roles: unknown,
  ) => {
    if (
      !Array.isArray(roles) || roles.some((name) => typeof name != 'string')
    ) {
      throw refuse('arguments', 'Roles must be a list of names')
    }
    let names = [...new Set(roles as string[])]
    let unknown = knownRoles(
      names.some((name) => !builtIn(name))
        ? await host.roleRows(ctx, space, app)
        : [],
      names,
    )
    if (unknown.length) {
      throw refuse(
        'arguments',
        `Unknown roles on ${app.slug}: ${unknown.join(', ')}`,
      )
    }
    return names
  }

  let roleHolders = async (ctx: C, space: Space, app: App) => {
    let { held, persons } = await ctx.dir.people([space.eid])
    return held.filter((row) => row.held == 'grant' && row.on == app.eid).map((
      row,
    ) => ({
      person: row.person,
      email: persons.get(row.person)?.email,
      role: row.role,
    }))
  }

  let roleWrite = (ctx: C, space: Space, app: App, who: Who, rows: Bundle[]) =>
    host.store(ctx, space, app).consume(
      '/apply',
      async (response) => {
        if (!response.ok) throw refuse('arguments', await response.text())
        await response.body?.cancel()
      },
      { method: 'POST', body: JSON.stringify(rows) },
      vouched(who),
    )

  let seats = (ctx: C): PeopleReach['seats'] => ({
    address: contact,
    time: (stage, run) => (ctx.clock ?? clock()).time(stage, run),
    addressee: async (args) => {
      let email = contact(await recipientOf(ctx.dir, ctx.person, args))
      let name = args.name == null
        ? undefined
        : nameOf(text(args.name, 'name'), email)
      return { email, name, them: await addressee(host.meta(ctx), email, name) }
    },
    open: async (args) => {
      let { space, who } = await host.owns(ctx, args)
      let as = vouched(who)
      return {
        space,
        app: async (slug) =>
          await ctx.dir.app(space, slug) ?? await Promise.reject(
            await noApp(ctx, space, slug),
          ),
        personAt: (email) => personBy(ctx.dir, email),
        member: (person) => ctx.dir.member(space, person),
        grants: (app, person) => ctx.dir.appGrants(app, person),
        invites: (to, person) => ctx.dir.appInvites(to, person),
        roles: (app, names) => selectedRoles(ctx, space, app, names),
        granting: (app, person, held, names) =>
          roleGrants(app.eid, person, held, names),
        stamp: async (entities) => {
          await ctx.dir.stamp({ entities }, as)
        },
        apply: async (entities) => {
          await ctx.dir.apply({ entities }, as)
        },
        platform: async (entities) => {
          await stamp(host.meta(ctx), { entities })
        },
        change: (had, role) => ctx.dir.changeMember(had, role, as),
        leftWith: (person, now) =>
          host.leftWith(ctx.dir, space, person, now, as),
        left: async (person) => {
          if ((await ctx.dir.apps(space)).length) {
            await host.reachChanged(ctx, person)
          }
        },
        room: () => room(ctx.dir, ctx.person),
        link: (o) => inviteLinkFor(ctx.env, { ...o, by: ctx.person }),
        linked: (link) => host.linkMade(ctx, { ...link, by: ctx.person }),
        linkAt: async (eid) => {
          let link = await ctx.dir.inviteLink({ eid })
          let at = link && !link.used && await placeOf(ctx.dir, link.to)
          return at && at.space.eid == space.eid
            ? { eid: link!.eid, named: link!.name ?? link!.phone ?? 'someone' }
            : null
        },
        send: (letter) =>
          background(
            host.send(ctx, { ...letter, by: ctx.person }).then(
              () => {},
              (e) => caught(e, { tool: 'member_add', space: space.slug }),
            ),
          ),
      }
    },
  })

  let ledgerOf = (ctx: C): Granting<Space>['ledger'] => {
    let secret = ctx.env.SESSION_SECRET
    let book = ledger(ctx.env.OAUTH_KV, ctx.dir)
    if (!secret || !book) return undefined
    return {
      held: async (token) => (await granted(token, secret, book))?.id,
      revoke: (person, named) => revoke(book, person, named),
      mint: (want) => mint(secret, book, want),
    }
  }

  let roles = (ctx: C): RoleReach['roles'] => ({
    address: contact,
    target: async (args) => {
      let { space, app, who } = await appRoleTarget(ctx, args)
      let store = host.store(ctx, space, app)
      return {
        app: app.eid,
        slug: app.slug,
        address: at({ space, app }),
        definitions: () => host.roleRows(ctx, space, app),
        holders: () => roleHolders(ctx, space, app),
        vocab: () => host.vocab(ctx, space, app),
        drafted: (word) =>
          host.drafted(ctx, { space, app }, who, word).catch((error) => {
            caught(error, { request: 'read draft vocabulary' })
            return undefined
          }),
        write: (rows) => roleWrite(ctx, space, app, who, rows),
        reach: (person, roles) =>
          store.consume(
            '/role-reach',
            async (response) => {
              if (!response.ok) throw new Error(await response.text())
              return await response.json()
            },
            undefined,
            {
              'x-yak-kernel': '1',
              'x-yak-person': person,
              [APP_ROLES]: roles.join(','),
            },
          ),
        personAt: (email) => personBy(ctx.dir, email),
        reviewers: async () =>
          (await appRoleReviewers(ctx.dir, [app.eid])).get(app.eid) ??
            new Map(),
        canReview: async (person) =>
          appCodes(await host.roleFor(ctx, space, app, person)),
        setReviewer: (role, reviewer) =>
          ctx.dir.stamp(
            { entities: [roleReview(app.eid, role, reviewer)] },
            vouched(who),
          ),
        links: async (passes, page) => {
          let secret = ctx.env.SESSION_SECRET
          if (!secret) throw refuse('unavailable', 'Links cannot be made here')
          let rows = await passRows(
            (q) => metaOf(store).query(q, { trusted: true }),
            passes,
          )
          let held = new Set(
            rows.filter((r) => r.pass).map((r) => r.entity.eid),
          )
          let root = appUrl(space, app, ctx.env)
          return await Promise.all(passes.map(async (pass) => ({
            pass,
            link: held.has(pass)
              ? await passLink(secret, app.eid, root, pass, page)
              : null,
          })))
        },
        select: (names) => selectedRoles(ctx, space, app, names),
        grants: (person) => ctx.dir.appGrants(app, person),
        assign: async (person, rows) => {
          let pending = await ctx.dir.appInvites(app.eid, person)
          let entities = [
            ...rows,
            ...pending.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
          ]
          if (entities.length) await ctx.dir.stamp({ entities }, vouched(who))
        },
      }
    },
  })

  /** These tools' reach, as the caller of `ctx`. */
  let peopleReach = (ctx: C): PeopleReach => ({
    seats: seats(ctx),
    grants: {
      prefix: GRANT,
      hours: DEFAULT,
      person: ctx.person,
      signed: ctx.who,
      ledger: ledgerOf(ctx),
      space: async (args) => (await host.inSpace(ctx, args)).space,
    },
    roles: roles(ctx),
  })

  return peopleReach
}
