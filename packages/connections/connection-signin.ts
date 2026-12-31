// Signing in at an outside service for a connection: the person is sent there
// with an attempt kept in the vault (./attempts.ts), and the service sends them
// back to one address at the apex (`callback`), which finishes it once.
//
// A service sends a person back to one address, the one registered for
// yaks.app, so the return is a door at the apex. The attempt waits for it in
// the vault, under the `state` the service carries back, naming the person and
// the sign-in it was begun from, the space, the connection, and the page to
// bring them back to. Nothing rides the browser: on a phone the service's page
// may open in its own app and come back in another browser, and the return
// still finds its attempt. It is spent on the way in, so it finishes once.
import { line } from '@yaks/query'
import {
  approve,
  attach,
  begin,
  connect,
  CONNECTION,
  type Ctx,
  decline,
  holds,
  type Integration,
  keyed,
  known,
  lapsedHold,
  need,
  type NewSignIn,
  opens,
} from './mod.ts'
import type { Bundle } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'
import {
  CALLBACK,
  CLIENT,
  comp,
  integrationOf,
  pageOf,
} from './connection-reads.ts'
import {
  type Approval,
  APPROVE,
  APPROVING,
  spaceNamed,
} from './connection-settling.ts'
import { apex, type Host, url } from '@yaks/platform/host'
import { collectKey, requestKey } from './key-request.ts'
import type { Door } from '@yaks/platform/routes'
import { CONNECTION_INSTALL, enabling, MANAGE } from '@yaks/platform/routes'
import { telling } from '@yaks/platform/cookie'
import { background, caught } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import { opened } from '@yaks/platform/seal'
import { refuse } from '@yaks/tools/arguments'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from './connection-reads.ts'
import type { ConnectionReads } from './connection-reads.ts'
import type { Settling, SettlingEnv } from './connection-settling.ts'
import type { Attempts } from './attempts.ts'
import type { GmailMailbox } from './gmail-mailbox.ts'
import type { Kids, Said as PageSaid } from '@yaks/dashboard/page-presentation'

/** The testing integrations a page was opened for: `?enable=<name>`, several
 * by repeating it or with commas. */
export let enabled = (req: Request): string[] =>
  new URL(req.url).searchParams.getAll('enable').flatMap((n) => n.split(','))

// The attempt a sign-in is begun with, as the vault holds it until it returns:
// who began it and from which sign-in, and the page to bring them back to.
type Held = {
  space: string
  connection: string | NewSignIn
  person: string
  /** the browser session it was begun from, which must still be signed in */
  session?: string
  /** the instrument it was begun from, credited with the connection */
  via?: string
  attempt: { state: string; until: number; verifier: string }
  back: string
  /** the copy replacing a borrowed connection after a successful sign-in */
  app?: string
  binding?: string
}

/** Where a sign-in begun from one of the space's own pages (the Operator's
 * Add to Discord) comes back to: that page, still naming the testing
 * integrations, else the space's connections page. Any other address is not
 * the space's, and is ignored. */
export let backTo = (
  env: Host,
  space: Pick<Space, 'slug'>,
  req: Request,
  path: string,
): string => {
  let page = pageOf(env, space.slug)
  let to = path.startsWith('/') && !path.startsWith('//')
    ? new URL(path, page)
    : null
  let own = to && to.origin == new URL(page).origin &&
    to.pathname.startsWith(`${MANAGE}/${encodeURIComponent(space.slug)}/`)
  return enabling(own ? to!.href : page, enabled(req))
}

// A page, told how a sign-in went (@yaks/platform/cookie `telling`).
let told = (page: string, how: 'connected' | 'refused') =>
  telling(
    new Response(null, { status: 303, headers: { location: page } }),
    how == 'connected'
      ? { say: 'Connected.' }
      : { say: "The sign-in didn't finish. Try connecting again.", no: true },
    MANAGE,
  )

/** Whether a sign-in through `i` says whose account it is, so the connection is
 * written once it returns. */
export let namesAccount = (i: Integration | undefined): boolean =>
  !!i?.account && !i.broker && !keyed(i)

// The kind of attempt a connection's sign-in is held as (attempts.ts).
let ATTEMPT = 'connect'

// The headers of a page that holds a return from a service: never kept,
// framed or named to another site.
let PRIVATE = {
  'cache-control': 'private, no-store',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
}

/** How a host draws one of its pages. */
export type Page<E> = (
  env: E,
  said: PageSaid,
  ...parts: Kids[]
) => Response | Promise<Response>

/** What a host lends a connection's sign-in. */
export type SignsIn<E extends SettlingEnv, D extends Directory = Directory> =
  & Pick<ConnectionReads<E>, 'ctxOf' | 'readOf'>
  & Pick<Settling<E>, 'ready' | 'whose'>
  & Pick<Attempts<E>, 'hold' | 'take' | 'waiting'>
  & {
    directory: (env: E) => D
    /** who the browser is signed in as */
    account: (req: Request, env: E, dir: D) => Promise<Who>
    /** the person a browser's ended session named, and why it ended */
    lapsed: (
      req: Request,
      env: E,
      dir: D,
    ) => Promise<{ person: string; why: string } | null>
    /** whether a browser session still holds */
    live: (
      env: E,
      session: { person: string; via: string; session?: string },
    ) => Promise<boolean>
    /** start a chat connection's bot listening */
    listen: (env: E, connection: string) => Promise<unknown>
    mailboxFor: (env: E, space: string) => Promise<GmailMailbox | undefined>
    page: Page<E>
    /** the doors of an install begun at the service */
    installing: {
      choose: (req: Request, env: E) => Promise<Response>
      outside: (
        req: Request,
        env: E,
        params: URLSearchParams,
      ) => Promise<Response>
    }
  }

/** A connection's sign-in, bound to one host. */
export type ConnectionSignIn<E extends SettlingEnv> = {
  heard: (env: E, connection: string) => Promise<void>
  attached: (
    env: E,
    who: Who,
    space: Space,
    app: string,
    connection: string,
    binding?: string,
  ) => Promise<void>
  signingIn: (
    req: Request,
    env: E,
    c: Ctx,
    space: Space,
    who: Who,
    connection: string | NewSignIn,
    back?: string,
    app?: string,
    again?: boolean,
    binding?: string,
  ) => Promise<Response>
  finishConnection: (
    env: E,
    saved: Bundle[],
    app?: { who: Who; space: Space; eid: string; binding?: string },
  ) => Promise<void>
  callback: Door<E>
  linkOwn: (
    req: Request,
    env: E,
    who: Who & { person: string },
    space: Space,
    integration: string,
    back: string,
  ) => Promise<Response>
}

/** Bind a connection's sign-in to a host. */
export let connectionSignIn = <
  E extends SettlingEnv,
  D extends Directory = Directory,
>({
  ctxOf,
  readOf,
  ready,
  whose,
  hold,
  take,
  waiting,
  directory,
  account,
  lapsed,
  live,
  listen,
  mailboxFor,
  page,
  installing,
}: SignsIn<E, D>): ConnectionSignIn<E> => {
  // A chat integration is heard on as soon as it is connected (chat.ts): by
  // yaks.app's own bot, or by the one the space brought. The connection stands
  // whether or not its bot could start listening.
  let heard = async (env: E, connection: string): Promise<void> => {
    await listen(env, connection)
      .catch((e) => caught(e, { request: 'chat listen', connection }))
  }

  // The newly connected credential replaces the copy's borrowed link only once
  // saving or signing in has succeeded. The lender's connection is untouched.
  let attached = async (
    env: E,
    who: Who,
    space: Space,
    app: string,
    connection: string,
    binding?: string,
  ) => {
    let at = await directory(env).appAt(app)
    if (
      who.role != 'owner' || !at || at.app.trashed || at.space.eid != space.eid
    ) {
      throw refuse('access', 'Only an owner of this space can connect its app.')
    }
    let c = ctxOf(env, who)
    let bundles = await attach(c.graph.read, {
      owner: space.eid,
      app,
      connection,
      binding,
    })
    if (bundles.length) await c.graph.apply(bundles)
  }

  // Send the person to the service, the attempt kept for its return.
  let signingIn = async (
    req: Request,
    env: E,
    c: Ctx,
    space: Space,
    who: Who,
    connection: string | NewSignIn,
    back = enabling(pageOf(env, space.slug), enabled(req)),
    app?: string,
    again = false,
    binding?: string,
  ): Promise<Response> => {
    // A key its owner approves on the service's site returns as a sign-in does.
    let [asked] = typeof connection == 'string'
      ? await readOf(env)(line`.entity.eid=${connection}&.${CONNECTION}`)
      : []
    let i = asked && await known(c.graph.read, integrationOf(asked))
    if (i && keyed(i) && i.key_request) {
      let { url: to, attempt } = await requestKey(c, i, apex(env))
      await hold(env, ATTEMPT, attempt.state, {
        space: space.slug,
        connection,
        person: who.person!,
        ...who.session ? { session: who.session } : {},
        ...who.via ? { via: who.via } : {},
        attempt,
        back,
      })
      return new Response(null, { status: 303, headers: { location: to } })
    }
    // The space's mailbox signs in as the address the space chose for it.
    let box = typeof connection == 'string'
      ? await mailboxFor(env, space.eid)
      : undefined
    let expected = box?.connection == connection ? box.address : undefined
    let { url: to, attempt } = await begin(
      c,
      connection,
      again,
      expected ?? await directory(env).emailAt(who.person!) ?? undefined,
    )
    // A brokered sign-in returns to its broker, and is settled from there.
    if (!attempt) {
      return new Response(null, { status: 303, headers: { location: to } })
    }
    await opens(c, connection, to)
    let held: Held = {
      space: space.slug,
      connection,
      person: who.person!,
      ...who.session ? { session: who.session } : {},
      ...who.via ? { via: who.via } : {},
      attempt,
      back,
      ...app ? { app } : {},
      ...binding ? { binding } : {},
    }
    await hold(env, ATTEMPT, attempt.state, held)
    return new Response(null, { status: 303, headers: { location: to } })
  }

  /** Finish the hosted work for a saved OAuth connection. */
  let finishConnection = async (env: E, saved: Bundle[], app?: {
    who: Who
    space: Space
    eid: string
    binding?: string
  }) => {
    let eid = saved.find((b) => b[CONNECTION] && holds(b))?.entity.eid
    if (!eid) throw new Error('The service did not return a connected account.')
    await ready(env, eid)
    if (app) await attached(env, app.who, app.space, app.eid, eid, app.binding)
    // The person is sent back as soon as the connection stands: its bot starts
    // listening after the answer. Sealing the credential queued each app update.
    background(apart(() => heard(env, eid)))
  }

  // A return that came back to a browser other than the one that began it
  // (`callback`): the page asking the person there whether to give their
  // account to the attempt's space, or what they answered. Declining takes the
  // attempt, so its code is never exchanged and the space holds nothing of
  // theirs. Null once they chose Connect, for the attempt to finish.
  let confirming = async (
    req: Request,
    env: E,
    held: Held,
    at: Space,
    name: string,
  ): Promise<Response | null> => {
    let form = req.method == 'POST'
      ? await req.formData().catch(() => null)
      : null
    let chose = form?.get('answer')
    if (chose == 'connect') return null
    let space = spaceNamed(env, at)
    if (chose == 'decline') {
      await take(env, ATTEMPT, held.attempt.state)
      return page(env, {
        title: 'Not connected',
        lead:
          `Nothing of yours was connected to ${space}. You can close this page.`,
        headers: PRIVATE,
      })
    }
    let dir = directory(env)
    let [i, beginner] = await Promise.all([
      known(readOf(env), name),
      dir.emailAt(held.person).then((e) => e ?? dir.phoneAt(held.person)),
    ])
    let service = i?.title || name
    let { approveConnect } = await import('@yaks/connections/connections-view')
    return page(
      env,
      {
        title: `Connect ${service}?`,
        lead:
          `The ${service} account you just approved would be connected to ` +
          `the space ${space}, for its Operator and apps to use. ` +
          `${beginner ?? 'Someone'} began this connect in another browser. ` +
          'Connect it only if that was you, or you mean to give them your account.',
        headers: PRIVATE,
      },
      approveConnect(new URL(req.url)),
    )
  }

  // The page the link mailed to an approving account opens (`askApprover`): which
  // service, whose it would be and who began it, with Connect and Decline.
  // Opening it changes nothing, so a mail scanner's fetch spends nothing; a
  // press answers the hold, and a link whose hold is answered or gone opens
  // nothing.
  let approving = async (req: Request, env: E): Promise<Response> => {
    let t = new URL(req.url).searchParams.get('t') ?? ''
    let asked = env.SESSION_SECRET
      ? await opened<Approval>('approving', t, env.SESSION_SECRET)
      : null
    let [b] = asked
      ? await readOf(env)(
        line`.entity.eid=${asked.connection}&.${CONNECTION}&?${APPROVING}`,
      )
      : []
    let held = b && comp(b, APPROVING)
    let nothing = () =>
      page(env, {
        title: 'Nothing to confirm',
        lead: 'This link was already answered, or the access it asked about ' +
          'was forgotten. Nothing of yours is connected by it.',
        headers: PRIVATE,
      })
    // A hold past its day is as good as forgotten: its own run forgets it, and
    // `approve` connects nothing by it.
    if (
      !asked || !held || held.id != asked.id || lapsedHold(held, Date.now())
    ) {
      return nothing()
    }
    let i = await known(readOf(env), integrationOf(b))
    let service = i?.title || integrationOf(b)
    let space = await whose(env, b)
    let form = req.method == 'POST'
      ? await req.formData().catch(() => null)
      : null
    let chose = form?.get('answer')
    let c = ctxOf(env)
    if (chose == 'decline') {
      await decline(c, asked.connection, asked.id)
      return page(env, {
        title: 'Not connected',
        lead: `Nothing of yours was connected to ${space}, and the access ` +
          'you gave is forgotten. You can close this page.',
        headers: PRIVATE,
      })
    }
    if (chose == 'connect') {
      if (!(await approve(c, asked.connection, asked.id)).length) {
        return nothing()
      }
      await ready(env, asked.connection)
      return page(env, {
        title: 'Connected',
        lead: `Your ${service} is connected to ${space}.`,
        headers: PRIVATE,
      })
    }
    let { approveConnect } = await import('@yaks/connections/connections-view')
    return page(
      env,
      {
        title: `Connect ${service}?`,
        lead: `The ${service} account ${held.account} would be connected to ` +
          `${space}, for its Operator and apps to use. ` +
          `${held.began || 'Someone else'} began this connect. Connect it ` +
          'only if that was you, or you mean to give them your account.',
        headers: PRIVATE,
      },
      approveConnect(new URL(req.url)),
    )
  }

  // The return from a service's sign-in page, in whichever browser or app it
  // lands. The attempt its `state` names must have been begun by a person still
  // signed in where they began it, for their own connection or one of a space
  // they still own, and it is finished as that person, with their rights.
  // Anything else is sent back to the page it was begun from to start again.
  //
  // Whoever approves at the service gives their account to the attempt's
  // space, and the service names only yaks.app. So a return to a browser not
  // signed in as the person who began it, such as a stranger's who followed a
  // link they were sent, attaches nothing until the person there has been shown
  // which space would get their account and who began it, and answers
  // (`confirming`). The beginner's own browser finishes at once.
  let callback: Door<E> = async ({ env, req, path, space }) => {
    if (space != null) return null
    if (path == CLIENT) {
      let { client } = await import('@yaks/mcp-client/oauth')
      return Response.json(client(url(env, CLIENT), url(env, CALLBACK)), {
        headers: { 'cache-control': 'public, max-age=3600' },
      })
    }
    if (path == APPROVE) return await approving(req, env)
    if (path != CALLBACK && path != CONNECTION_INSTALL) return null
    if (path == CONNECTION_INSTALL) {
      return installing.choose(req, env)
    }
    let answer = (to: string) =>
      new Response(null, { status: 303, headers: { location: to } })
    let params = new URL(req.url).searchParams
    // A key request's return names the request, which its attempt is held by.
    let requests = params.getAll('requestToken')
    let states = [...params.getAll('state'), ...requests]
    let [state] = states
    if (!state && states.length <= 1) {
      return req.method == 'GET' && params.has('code')
        ? installing.outside(req, env, params)
        : answer(url(env, MANAGE))
    }
    let one = states.length == 1 ? state : null
    let dir = directory(env)
    // The attempt is read, and taken only once it is answered.
    let [held, here] = await Promise.all([
      one ? waiting<Held>(env, ATTEMPT, one) : null,
      account(req, env, dir),
    ])
    // What the attempt names is asked at once.
    let connection = held?.connection
    let eid = typeof connection == 'string' ? connection : undefined
    let [at, began, [b]] = held
      ? await Promise.all([
        dir.space(held.space),
        !held.session ||
        live(env, { ...held, via: held.via ?? '', session: held.session }),
        eid ? readOf(env)(line`.entity.eid=${eid}&.${CONNECTION}`) : [],
      ])
      : [null, false, []]
    let who: Who | null = held && at && began
      ? {
        person: held.person,
        role: await dir.role(at, held.person),
        ...held.via ? { via: held.via } : {},
        ...held.session ? { session: held.session } : {},
      }
      : null
    let owner = typeof connection == 'object'
      ? connection.owner
      : comp(b, CONNECTION).owner
    // A return that cannot be finished is a failure to hear about, and the
    // person goes back to the page they began on, told so; never to another
    // space's.
    let why = !state
      ? 'it named no attempt'
      : !held
      ? 'its attempt was never begun, or was already finished'
      : !at
      ? 'its space is gone'
      : !began || !who
      ? 'the person who began it has since signed out'
      : eid && !b
      ? 'its connection is gone'
      : owner != who.person && !(owner == at.eid && who.role == 'owner')
      ? 'the person who began it does not own its space'
      : null
    if (why || !held || !at || !who) {
      if (held) await take(env, ATTEMPT, one)
      caught(new Error(`A sign-in came back unfinished: ${why}.`), {
        request: `GET ${CALLBACK}`,
        ...held ? { space: held.space, connection: eid } : {},
      })
      return held ? told(held.back, 'refused') : answer(url(env, MANAGE))
    }
    let gave = params.has('code') || params.get('status') == 'approved'
    if (gave && here.person != held.person) {
      // The browser that began it, whose session the directory no longer
      // holds: still asked, and a failure to hear about.
      let lost = await lapsed(req, env, dir)
      if (lost?.person == held.person) {
        caught(
          new Error(
            `A sign-in came back to the browser that began it, whose session did not hold: ${lost.why}.`,
          ),
          {
            request: `GET ${CALLBACK}`,
            space: held.space,
            connection: eid,
          },
        )
      }
      let name = typeof connection == 'object'
        ? connection.integration
        : integrationOf(b)
      let asked = await confirming(req, env, held, at, name)
      if (asked) return asked
    }
    if (!await take(env, ATTEMPT, one)) return answer(url(env, MANAGE))
    let { back } = held
    try {
      let c = ctxOf(env, who)
      c.graph.read = readOf(env, true)
      if (requests.length) {
        let i = await known(c.graph.read, integrationOf(b))
        if (!eid || !i?.key_request || !gave) return told(back, 'refused')
        await connect(c, eid, { fields: await collectKey(c, i, held.attempt) })
        await ready(env, eid)
        return told(back, 'connected')
      }
      let saved = await connect(c, held.connection, {
        attempt: held.attempt,
        callback: req.url,
        person: held.person,
      })
      await finishConnection(
        env,
        saved,
        held.app
          ? { who, space: at, eid: held.app, binding: held.binding }
          : undefined,
      )
      return told(back, 'connected')
    } catch (e) {
      caught(e, { request: `GET ${CALLBACK}` })
      return told(back, 'refused')
    }
  }

  /** Begin linking the person's own account through `integration` (a chat
   * platform's user, `discord-account`) from Profile: a connection of theirs,
   * not a space's, so any member links themselves, and every space's Operator
   * knows them there (@yaks/chat/people `linked`). The sign-in is held under `space`,
   * their own, and returns to `back`. One they began and never finished is
   * begun again rather than another made. */
  let linkOwn = async (
    req: Request,
    env: E,
    who: Who & { person: string },
    space: Space,
    integration: string,
    back: string,
  ): Promise<Response> => {
    let c = ctxOf(env, who)
    if (namesAccount(await known(c.graph.read, integration))) {
      return await signingIn(req, env, c, space, who, {
        owner: who.person,
        integration,
      }, back)
    }
    let [begun] = (await c.graph.read(
      line`.${CONNECTION}.owner=${who.person}&*`,
    )).filter((b) =>
      comp(b, CONNECTION).integration == integration && !holds(b)
    )
    let eid = begun?.entity.eid ??
      (await c.graph.apply(
        await need(c.graph.read, { owner: who.person, integration }),
      ))[0].entity.eid
    return await signingIn(req, env, c, space, who, eid, back)
  }

  return {
    heard,
    attached,
    signingIn,
    finishConnection,
    callback,
    linkOwn,
  }
}
