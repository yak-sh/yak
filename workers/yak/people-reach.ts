// What the tools saying who a space or an app is for reach for one caller:
// member_add, member_remove and grant (@yaks/member/space-tools), and the app
// role tools (@yaks/member/app-role-tools), over the directory, the
// invitation's letter, the Operators a seat lets in and the grant ledger.
import type { Bundle, Comp } from '@yaks/graph'
import { sendable } from '@yaks/mail'
import { builtIn } from '@yaks/member'
import type { Granting } from '@yaks/member/grant'
import type { Reach as Seats } from '@yaks/member/space-tools'
import { APP_ROLES } from '@yaks/platform/names'
import { appCodes } from '@yaks/member/app-authority'
import type { RoleReach } from '@yaks/member/app-role-tools'
import {
  type AppGrant,
  knownRoles,
  roleGrants,
  roleReview,
} from '@yaks/member/app-roles'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import { refuse, text } from '@yaks/tools/arguments'
import { r2RawObjects } from '@yaks/platform/bucket'
import { draftWord } from '@yaks/release/draft-word'
import { at } from '@yaks/store/store-reach'
import { background, caught } from '@yaks/workerd/defects'
import { declarationOf } from './declaration.ts'
import { reachChanged } from './declared.ts'
import {
  appRoleFor,
  appRoleReviewers,
  appRoleRows,
  appStore,
  stamp,
} from './directory.ts'
import { recipientOf } from '@yaks/friends/friend-acts'
import {
  DEFAULT,
  GRANT,
  held as granted,
  ledger,
  mint,
  revoke,
} from '@yaks/identity/grants'
import { inviteLinkFor, placeOf, room } from '@yaks/member/invite'
import { linkMade, send } from './invite.ts'
import { nameOf } from './names.ts'
import { leftWith } from '@yaks/operator/operator-beyond'
import type { Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { addressee, canon, texted } from '@yaks/identity/signin'
import { meta } from './speaks.ts'
import { clock } from '@yaks/workerd/timing'
import { type Ctx, inSpace, noApp, owns } from './tool.ts'
import { appVocab } from './vocab.ts'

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
let personBy = (dir: Ctx['dir'], at: string) =>
  texted(at) ? dir.phoned(at) : dir.personAt(at)

let appRoleTarget = async (ctx: Ctx, args: Comp) => {
  let { space, who } = await owns(ctx, args)
  let app = await ctx.dir.app(space, text(args.app, 'app'))
  if (!app) throw await noApp(ctx, space, args.app)
  return { space, app, who }
}

let selectedRoles = async (
  ctx: Ctx,
  space: Space,
  app: App,
  roles: unknown,
) => {
  if (!Array.isArray(roles) || roles.some((name) => typeof name != 'string')) {
    throw refuse('arguments', 'Roles must be a list of names')
  }
  let names = [...new Set(roles as string[])]
  let unknown = knownRoles(
    names.some((name) => !builtIn(name))
      ? await appRoleRows(ctx.env, space, app)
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

let roleHolders = async (ctx: Ctx, space: Space, app: App) => {
  let { held, persons } = await ctx.dir.people([space.eid])
  return held.filter((row) => row.held == 'grant' && row.on == app.eid).map((
    row,
  ) => ({
    person: row.person,
    email: persons.get(row.person)?.email,
    role: row.role,
  }))
}

let roleWrite = (ctx: Ctx, space: Space, app: App, who: Who, rows: Bundle[]) =>
  appStore(ctx.env.STORE, space, app, ctx.env).consume(
    '/apply',
    async (response) => {
      if (!response.ok) throw refuse('arguments', await response.text())
      await response.body?.cancel()
    },
    { method: 'POST', body: JSON.stringify(rows) },
    vouched(who),
  )

let seats = (ctx: Ctx): Reach['seats'] => ({
  address: contact,
  time: (stage, run) => (ctx.clock ?? clock()).time(stage, run),
  addressee: async (args) => {
    let email = contact(await recipientOf(ctx.dir, ctx.person, args))
    let name = args.name == null
      ? undefined
      : nameOf(text(args.name, 'name'), email)
    return { email, name, them: await addressee(meta(ctx.env), email, name) }
  },
  open: async (args) => {
    let { space, who } = await owns(ctx, args)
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
        await stamp(ctx.env, { entities })
      },
      change: (had, role) => ctx.dir.changeMember(had, role, as),
      leftWith: (person, now) => leftWith(ctx.dir, space, person, now, as),
      left: async (person) => {
        if ((await ctx.dir.apps(space)).length) {
          await reachChanged(ctx.env, person)
        }
      },
      room: () => room(ctx.dir, ctx.person),
      link: (o) => inviteLinkFor(ctx.env, { ...o, by: ctx.person }),
      linked: (link) => linkMade(ctx.env, { ...link, by: ctx.person }),
      linkAt: async (eid) => {
        let link = await ctx.dir.inviteLink({ eid })
        let at = link && !link.used && await placeOf(ctx.dir, link.to)
        return at && at.space.eid == space.eid
          ? { eid: link!.eid, named: link!.name ?? link!.phone ?? 'someone' }
          : null
      },
      send: (letter) =>
        background(
          send(ctx.env, ctx.dir, { ...letter, by: ctx.person }).then(
            () => {},
            (e) => caught(e, { tool: 'member_add', space: space.slug }),
          ),
        ),
    }
  },
})

let ledgerOf = (ctx: Ctx): Granting<Space>['ledger'] => {
  let secret = ctx.env.SESSION_SECRET
  let book = ledger(ctx.env.OAUTH_KV, ctx.dir)
  if (!secret || !book) return undefined
  return {
    held: async (token) => (await granted(token, secret, book))?.id,
    revoke: (person, named) => revoke(book, person, named),
    mint: (want) => mint(secret, book, want),
  }
}

let roles = (ctx: Ctx): RoleReach['roles'] => ({
  address: contact,
  target: async (args) => {
    let { space, app, who } = await appRoleTarget(ctx, args)
    let store = appStore(ctx.env.STORE, space, app, ctx.env)
    return {
      app: app.eid,
      slug: app.slug,
      address: at({ space, app }),
      definitions: () => appRoleRows(ctx.env, space, app),
      holders: () => roleHolders(ctx, space, app),
      vocab: async () =>
        appVocab((await declarationOf(ctx.env, space, app)).vocab),
      drafted: (word) =>
        draftWord(
          r2RawObjects(ctx.env.BLOBS),
          ctx.dir,
          app,
          who,
          at({ space, app }),
          word,
        ).catch((error) => {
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
        (await appRoleReviewers(ctx.dir, [app.eid])).get(app.eid) ?? new Map(),
      canReview: async (person) =>
        appCodes(await appRoleFor(ctx.env, ctx.dir, space, app, person)),
      setReviewer: (role, reviewer) =>
        ctx.dir.stamp(
          { entities: [roleReview(app.eid, role, reviewer)] },
          vouched(who),
        ),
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

type Reach =
  & Seats<Space, App, { eid: string; role: Role }, AppGrant>
  & RoleReach

/** These tools' reach, as the caller of `ctx`. */
export let peopleReach = (ctx: Ctx): Reach => ({
  seats: seats(ctx),
  grants: {
    prefix: GRANT,
    hours: DEFAULT,
    person: ctx.person,
    signed: ctx.who,
    ledger: ledgerOf(ctx),
    space: async (args) => (await inSpace(ctx, args)).space,
  },
  roles: roles(ctx),
})
