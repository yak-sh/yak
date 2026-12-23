import { accessOf, whyOf } from '@yaks/connections/why'
import { appReads } from '@yaks/platform/app-authority'
import { discoverIcon, suppliedIcon } from '@yaks/platform/connection-icons'
import {
  credentialAt,
  restoreCredential,
} from '@yaks/platform/credential-trash'
import { line } from '@yaks/query'
import { decodedPath } from './request-path.ts'
import { CallError } from '@yaks/tools/errors'
import { UNCONFIRMED } from '@yaks/platform/connections-page'
// Connections on yaks.app (D-38019): what the dashboard's connections page
// shows and does, the door an outside service sends a person back to after
// they sign in there, and the door its webhooks arrive at. What a connection
// is, and every verb over one, is @yaks/connections'; this file is where
// those verbs meet a request.
//
// A connection lives in the directory, owned by a space or by a person, and
// its credential in the vault (vault.ts). The directory keeps the handle and
// seals the key once the write has committed (graph.ts), and the write is
// answered after that, so the page drawn after a paste already says whether
// the key was saved.
//
// A service sends a person back to one address, the one registered for
// yaks.app, so the return is a door at the apex. The attempt waits for it in
// the vault, under the `state` the service carries back, naming the person and
// the sign-in it was begun from, the space, the connection, and the page to
// bring them back to. Nothing rides the browser: on a phone the service's page
// may open in its own app and come back in another browser, and the return
// still finds its attempt. It is spent on the way in, so it finishes once.
//
// An app may ask each person who uses it to connect their own account
// (@yaks/connections `each`). The platform draws the Connect button for it, at
// the app's own address, `/<app>/api/connections/<integration>`: the page says
// which app wants which service, and connecting there makes the person's own
// connection, owned by them and shown on their own space's connections page,
// and brings them back to the app. The space holds only the ask, which its page shows and
// nobody connects.
//
// A webhook lands as a `hook` (@yaks/hook) in the store of an app that uses
// the connection, at `/_yaks/hooks/<app>/<connection>` on the space's own
// address. Where the integration names a signature scheme, the connection's
// key is the secret it is checked against, and a request that fails is
// refused rather than kept.
import {
  ABOUT,
  approve,
  attach,
  begin,
  BrokerError,
  catalogued,
  connect,
  connectable,
  CONNECTION,
  type Ctx,
  decline,
  disconnect,
  fieldsOf,
  type Given,
  holds,
  type Integration,
  integrationEid,
  keyed,
  known,
  lapsedHold,
  lend,
  need,
  type NewSignIn,
  opens,
  type Read,
  recall,
  REFUSED,
  set,
  signsInWith,
  USES,
  using,
  visitorPolicy,
  visitorsAllowed,
} from '@yaks/connections'
import { barred, type Hold, holdOf as heldOf } from '@yaks/connections/hold'
import { edgeEid } from '@yaks/edge'
import { integrationLogo } from '@yaks/platform/routes'
import type { Bundle } from '@yaks/graph'
import { hooked, refusal } from '@yaks/hook'
import { givenOf, loginFields } from '@yaks/connections/form'
import { reveal, SECRET } from '@yaks/secrets'
import { appStore, directory } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import {
  CALLBACK,
  CLIENT,
  comp,
  connectionReads,
  integrationOf,
  pageOf,
} from '@yaks/platform/connection-reads'
import {
  type Approval,
  APPROVE,
  APPROVING,
  connectionSettling,
  spaceNamed,
} from '@yaks/platform/connection-settling'
import {
  chatRows,
  connectionRows,
  faceOf,
  strs,
} from '@yaks/platform/connections-rows'
export { APPROVE, chatRows }
import { connectionApps } from '@yaks/platform/connection-apps'
import { apex, type Host, url } from '@yaks/platform/host'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import type { Answer } from './apps.ts'
import type { Door } from '@yaks/platform/routes'
import {
  CONNECTION_INSTALL,
  enabling,
  MANAGE,
  OURS,
  signInAt,
} from '@yaks/platform/routes'
import { telling } from '@yaks/platform/cookie'
import { background, caught, caughtAs } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import { opened } from '@yaks/platform/token'
import { mail } from './mail.ts'
import { domainOf, lapsed, type Who, whoIs } from './session.ts'
import { held as live } from './browser-sessions.ts'
import { EID, refuse } from '@yaks/tools/arguments'
export { EID }
import { vaulted, vaultOf } from '@yaks/platform/vault'
import { hold, take, waiting } from './attempts.ts'
import { type Clock, clock } from './timing.ts'
import {
  adopting,
  instructionsOf,
  offersOf,
} from '@yaks/platform/connection-catalog'

type Reading = Partial<Env> & Pick<Env, 'STORE'>
let reads = connectionReads<Reading>({
  meta: (env) => meta(env),
  directory: (env) => dirOf(env as Env),
})
let { readOf } = reads

/** The connections reads (@yaks/platform/connection-reads) over this Worker's
 * directory. */
export let {
  ctxOf,
  ownersOf,
  logosOf,
  spaceKeeps,
  connectionNamed,
  spaceConnections,
  outsiders,
  ownConnections,
  ownConnection,
} = reads

let settles = connectionSettling<Env>({
  ctxOf,
  readOf,
  directory: (env) => dirOf(env),
  mail,
})
let { ready, whose, settled } = settles

/** Settling a sign-in finished at its broker (@yaks/platform/connection-settling). */
export let { settling } = settles

/** The rows the connections page is drawn from (@yaks/platform/connections-rows). */
export let { connectionsAsked, connectionsOf, connectionsRow } = connectionRows<
  Env
>({
  ctxOf,
  settled,
  directory: (env) => dirOf(env),
  services: async (env, person, dir, readOnly) =>
    (await import('./identity.ts')).services(env, person, dir, readOnly),
  mcpPage: async (env, dir, who, space, asked) =>
    (await import('./connected-mcp.ts')).mcpPage(env, dir, who, space, asked),
})

/** What an app gets from its connections (@yaks/platform/connection-apps). */
export let { connectedEnv, rebind, carried, usedBy } = connectionApps(reads)

/** Where a service's webhooks for one app and connection arrive. */
export let HOOKS = `${OURS}/hooks/`

// The biggest webhook body kept, as a store keeps it: one blob.
let HOOK_ROOM = 1_000_000

/** End connection `eid` and rebind its apps. Carrier callback cleanup is
 * best-effort after revoking access. A bot stops when its token goes. */
export let ended = async (
  env: Env,
  eid: string,
) => {
  let { unlining } = await import('./operator-line.ts')
  let callbacks = await unlining(env, eid)
  let chat = await import('./chat.ts')
  let bot = await chat.botFor(env, eid)
  if (callbacks) await vaultOf(env).erase([eid])
  await disconnect(ctxOf(env), eid, ownersOf(env))
  if (bot) {
    await chat.quiet(env, bot)
      .catch((e) => caught(e, { request: 'chat quiet', connection: eid }))
  }
  return callbacks ? await callbacks() : 'Disconnected.'
}

/** The testing integrations a page was opened for: `?enable=<name>`, several
 * by repeating it or with commas. */
export let enabled = (req: Request): string[] =>
  new URL(req.url).searchParams.getAll('enable').flatMap((n) => n.split(','))

// A lend changes host-owned caps in other spaces. Ownership is checked by
// its caller; only the resulting bundles are applied as the host.
let lending = async (
  env: Env,
  app: string,
  integration: string,
  cap: number | null,
  binding?: string,
) => {
  let c = ctxOf(env)
  let bundles = await lend(
    c.graph.read,
    { app, integration, cap, binding },
    ownersOf(env),
  )
  await c.graph.apply(bundles)
}

// The newly connected credential replaces the copy's borrowed link only once
// saving or signing in has succeeded. The lender's connection is untouched.
let attached = async (
  env: Env,
  who: Who,
  space: Space,
  app: string,
  connection: string,
  binding?: string,
) => {
  let at = await dirOf(env).appAt(app)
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

/** What a POST from the page answers, when it is not a redirect. */
export type Said = {
  say: string
  no: boolean
  upload?: import('@yaks/blob/browser').Uploaded
  /** the occurrence a failure of ours was filed as (manage.ts `refusal`) */
  filed?: string
}

// Why a press did not work, and the occurrence it was filed as when the
// failure was ours.
let no = (say: string, filed?: string): Said => ({
  say,
  no: true,
  ...filed ? { filed } : {},
})

// What the person acting for `space` holds of connection `b` and of the link
// to it from `app`, as the directory says.
let holdOf = async (
  env: Env,
  space: Space,
  who: Who,
  b: Bundle | undefined,
  app: string,
): Promise<Hold> => {
  let at = b && EID.test(app) ? await dirOf(env).appAt(app) : null
  return await heldOf(
    readOf(env),
    { space: space.eid, person: who.person },
    b,
    at
      ? { eid: app, here: !at.app.trashed && at.space.eid == space.eid }
      : undefined,
  )
}

// The hosts a custom key may go to, as a person typed them.
let hostsOf = (text: string): string[] =>
  text.toLowerCase().split(/[\s,]+/).filter(Boolean)
let HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/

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

// A chat integration is heard on as soon as it is connected (chat.ts): by
// yaks.app's own bot, or by the one the space brought. The connection stands
// whether or not its bot could start listening.
let heard = async (env: Env, connection: string) =>
  await (await import('./chat.ts')).connected(env, connection)
    .catch((e) => caught(e, { request: 'chat listen', connection }))

/** Where a sign-in begun from one of the space's own pages (the Operator's
 * Add to Discord) comes back to: that page, still naming the testing
 * integrations, else the space's connections page. Any other address is not
 * the space's, and is ignored. */
export let backTo = (
  env: Host,
  space: Pick<Space, 'slug'>,
  req: Request,
  path: string,
) => {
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

// Whether a connection is an app's ask that each person answers with their
// own, which is nobody's to connect.
let asking = async (read: Read, eid: string) =>
  (await read(line`.edge.to=${eid}&.${USES}&*`)).some((l) => comp(l, USES).each)

let namesAccount = (i: Integration | undefined) =>
  i?.account && !i.broker && !keyed(i)

// Send the person to the service, the attempt kept for its return.
let signingIn = async (
  req: Request,
  env: Env,
  c: Ctx,
  space: Space,
  who: Who,
  connection: string | NewSignIn,
  back = enabling(pageOf(env, space.slug), enabled(req)),
  app?: string,
  again = false,
  binding?: string,
): Promise<Response> => {
  // The space's mailbox signs in as the address the space chose for it.
  let box = typeof connection == 'string'
    ? await (await import('./gmail-mailbox.ts')).mailboxFor(env, space.eid)
    : undefined
  let expected = box?.connection == connection ? box.address : undefined
  let { url: to, attempt } = await begin(
    c,
    connection,
    again,
    expected ?? await dirOf(env).emailAt(who.person!) ?? undefined,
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

// The kind of attempt a connection's sign-in is held as (attempts.ts).
let ATTEMPT = 'connect'

/**
 * A POST from the connections page: a key pasted into a connection, a Connect
 * button, a Disconnect button, or a new connection — a service nobody built,
 * given a name, the hosts its key may go to and the key. Answered as a
 * redirect when the person is sent to a service to sign in, else as what the
 * page should say.
 */
export let connecting = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who,
  form: FormData,
  timing: Clock = clock(),
): Promise<Response | Said> => {
  let field = (k: string) => String(form.get(k) ?? '').trim()
  let act = field('do')
  let c = ctxOf(env, who)
  // What was typed into the key box, for a connection through `integration`.
  let pasted = async (integration: string) =>
    givenOf(form, fieldsOf(await known(c.graph.read, integration)))
  // The page is its space owner's alone (apps.ts `manage`).
  if (who.role != 'owner') {
    return no('Only an owner of this space can change its connections.')
  }
  if (['key', 'add', 'own'].includes(act) && !vaulted(env)) {
    return no('Saving credentials is currently unavailable.')
  }
  if (act.startsWith('mcp-') || act.startsWith('source-')) {
    if (['mcp-add', 'mcp-key', 'mcp-client'].includes(act) && !vaulted(env)) {
      return no('Saving credentials is currently unavailable.')
    }
    let { pageServers, sourceActed } = await import('./connected-mcp.ts')
    let { acted } = await import('@yaks/connections/mcp')
    try {
      let dir = dirOf(env)
      // The machine a server is added on is this space's, the one whose
      // tunnel the page's owner holds.
      let asked = (k: string) =>
        k == 'machine' && field(k) ? space.eid : field(k)
      let said = await sourceActed(env, dir, who, act, field) ??
        await acted(
          pageServers(env, dir, who, space.eid),
          act,
          asked,
          (k) => form.getAll(k).map(String),
        )
      // A server found to take a sign-in goes straight to it.
      if (typeof said == 'object' && said) {
        if ('alternative' in said) {
          let { name, title } = said.alternative
          let i = await known(c.graph.read, name)
          if (
            !i?.built ||
            !connectable(i, await signsInWith(c.vault, c.graph.read, i))
          ) {
            return no(`${title} sign-in is currently unavailable.`)
          }
          let to = new URL(enabling(pageOf(env, space.slug), enabled(req)))
          to.searchParams.set('detail', name)
          return new Response(null, {
            status: 303,
            headers: { location: to.href },
          })
        }
        return await signingIn(req, env, c, space, who, said.signIn)
      }
      if (said != null) return { say: said, no: false }
    } catch (e) {
      if (e instanceof CallError) return no(e.message)
      return no(
        UNCONFIRMED,
        caughtAs(e, pressOf(form)),
      )
    }
  }
  try {
    if (act == 'restore-credential') {
      let dir = dirOf(env)
      let one = await credentialAt(
        env,
        dir,
        space,
        who.person ?? '',
        field('retained'),
      )
      if (!one) {
        return no('The saved credential is no longer available in the space.')
      }
      return { say: await restoreCredential(env, dir, one, who), no: false }
    }
    let eid = field('connection')
    if (act == 'add') {
      let name = field('integration').slice(0, 60)
      let hosts = hostsOf(field('hosts'))
      if (!name) return no('Give the service a name.')
      if (hosts.some((h) => !HOST.test(h))) {
        return no('A host is an address like api.example.com.')
      }
      // A card's Connect names a service the catalog may only offer yet,
      // which is written as an integration first; a key for a service of
      // the space's own names its hosts.
      let i = await known(c.graph.read, name)
      let pending = i && !i.built && !i.owner && Array.isArray(i.categories)
      if (!hosts.length && (!i || pending)) {
        await adopting(
          env,
          meta(env),
          await offersOf(env, await catalogued(c.graph.read)),
          name,
        )
        i = await known(c.graph.read, name)
      }
      // A person's own account says who they are, so it is theirs wherever
      // they connect it: a space's would stand for whichever of its owners
      // there is, and for nobody once it has two. One the space's plan has
      // no room for is refused before it is asked for.
      let owner = i?.personal ? who.person! : space.eid
      await c.admit!(owner)
      if (namesAccount(i)) {
        let back = backTo(env, space, req, field('back'))
        return await signingIn(req, env, c, space, who, {
          owner,
          integration: name,
        }, back)
      }
      let made = await c.graph.apply(
        await need(c.graph.read, {
          owner,
          integration: name,
          hosts: hosts.length ? hosts : undefined,
          // Said only by whoever makes it; adding a key says nothing of it.
          ...field('instructions')
            ? { instructions: field('instructions') }
            : {},
        }),
      )
      eid = made[0].entity.eid
      if (i && !keyed(i)) {
        let back = backTo(env, space, req, field('back'))
        return await signingIn(req, env, c, space, who, eid, back)
      }
    }
    let [b] = EID.test(eid)
      ? await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
      : []
    let owner = comp(b, CONNECTION).owner
    let app = field('app')
    let refused = barred(act, await holdOf(env, space, who, b, app))
    if (refused) return no(refused)
    if (act == 'own') {
      let integration = integrationOf(b)
      let i = await known(c.graph.read, integration)
      let [l] = await c.graph.read(
        line`.entity.eid=${edgeEid(app, USES, eid)}&.${USES}`,
      )
      let u = comp(l, USES)
      let binding = u.separate && typeof u.binding == 'string'
        ? u.binding
        : undefined
      let given = await pasted(integration)
      if ((!i || keyed(i)) && typeof given == 'string') return no(given)
      await c.admit!(space.eid)
      if (namesAccount(i)) {
        return await signingIn(
          req,
          env,
          c,
          space,
          who,
          { owner: space.eid, integration },
          undefined,
          app,
          false,
          binding,
        )
      }
      let made = await c.graph.apply(
        await need(c.graph.read, {
          owner: space.eid,
          integration,
          scopes: strs(comp(b, CONNECTION).scopes),
        }),
      )
      let own = made[0].entity.eid
      if (i && !keyed(i)) {
        return await signingIn(
          req,
          env,
          c,
          space,
          who,
          own,
          undefined,
          app,
          false,
          binding,
        )
      }
      await connect(c, own, given as Given)
      await ready(env, own)
      await heard(env, own)
      await attached(env, who, space, app, own, binding)
      return { say: 'The app uses your own connection now.', no: false }
    }
    // What is said about a custom integration is its owner's to change: for
    // a space's, the space's owner (@yaks/connections `set`). Where its key
    // goes never changes.
    if (act == 'icon') {
      let file = form.get('icon')
      if (!(file instanceof File) || !file.size) {
        return no('Choose an icon.')
      }
      let integration = integrationOf(b)
      let image = await suppliedIcon(
        env.BLOBS,
        meta(env),
        integration,
        String(owner),
        file,
      )
      let bundles = await set(c.graph.read, {
        owner: String(owner),
        integration,
        image,
      })
      await c.graph.apply(bundles)
      return {
        say: 'Icon saved.',
        no: false,
        upload: {
          eid: image,
          attachment: integrationEid(integration),
          url: integrationLogo({ name: integration, image }, env)!,
          mime: file.type,
          bytes: file.size,
        },
      }
    }
    if (act == 'about' || act == 'list' || act == 'unlist') {
      let before = act == 'about'
        ? await known(c.graph.read, integrationOf(b))
        : undefined
      let bundles = await set(c.graph.read, {
        ...act == 'about'
          ? Object.fromEntries(ABOUT.map((k) => [k, field(k)]))
          : { listed: act == 'list' },
        owner: String(owner),
        integration: integrationOf(b),
      })
      if (bundles.length) await c.graph.apply(bundles)
      if (act == 'about' && field('site') && field('site') != before?.site) {
        let current = await known(c.graph.read, integrationOf(b))
        if (current) await discoverIcon(env.BLOBS, meta(env), current)
      }
      return {
        say: act == 'about'
          ? `Saved what ${integrationOf(b)} says.`
          : act == 'list'
          ? `${integrationOf(b)} is listed in the integration directory, ` +
            'for anyone to add to a space of theirs with their own key. The ' +
            'page shows it within half a minute.'
          : `${integrationOf(b)} is out of the integration directory.`,
        no: false,
      }
    }
    if (act == 'lend') {
      let cap = field('cap') == '' ? null : Number(field('cap'))
      let [l] = await c.graph.read(
        line`.entity.eid=${edgeEid(app, USES, eid)}&.${USES}`,
      )
      let binding = comp(l, USES).binding
      await lending(
        env,
        app,
        integrationOf(b),
        cap,
        typeof binding == 'string' ? binding : undefined,
      )
      return {
        say: cap == null
          ? 'Stopped lending to installed copies.'
          : `Installed copies may each make ${cap} calls per month.`,
        no: false,
      }
    }
    if (act == 'recall') {
      let host = ctxOf(env)
      await host.graph.apply(
        await recall(host.graph.read, { connection: eid, app }, ownersOf(env)),
      )
      return {
        say: 'Stopped lending to that copy; it needs its own connection now.',
        no: false,
      }
    }
    if (act == 'attach') {
      let bundles = await attach(c.graph.read, {
        owner: space.eid,
        app,
        connection: eid,
        binding: field('binding') || undefined,
      })
      if (bundles.length) await c.graph.apply(bundles)
      let at = (await dirOf(env).appAt(app))!.app
      return {
        say: `${at.title || at.slug} can now use ${integrationOf(b)}.`,
        no: false,
      }
    }
    // Opening a connection to anyone using an app, or closing it to its
    // members again, is the person's act on one link (@yaks/member
    // `callsOut`); what the app's code reads does not move.
    if (act == 'open' || act == 'close') {
      let i = await known(c.graph.read, integrationOf(b))
      let anyone = visitorsAllowed(visitorPolicy(i), act == 'open')
      await c.graph.apply([{
        entity: { eid: edgeEid(app, USES, eid) },
        [USES]: { anyone },
      }])
      return {
        say: anyone
          ? 'Anyone who can open the app can now use this connection.'
          : 'Only app members can use this connection now.',
        no: false,
      }
    }
    if (act == 'mailbox' || act == 'unmailbox') {
      let { chooseMailbox } = await import('./gmail-mailbox.ts')
      return await chooseMailbox(
        env,
        dirOf(env),
        space,
        act == 'mailbox' ? eid : undefined,
      )
    }
    if (act == 'disconnect') {
      // A mailbox whose account is disconnected is no longer the mailbox.
      let { chooseMailbox, mailboxFor } = await import('./gmail-mailbox.ts')
      let say = await ended(env, eid)
      if ((await mailboxFor(env, space.eid))?.connection == eid) {
        await chooseMailbox(env, dirOf(env), space)
      }
      return { say, no: false }
    }
    let integration = integrationOf(b)
    let signing = act == 'signin' || act == 'reconnect'
    let [each, i] = await Promise.all([
      owner == space.eid && asking(c.graph.read, eid),
      signing ? undefined : known(c.graph.read, integration),
    ])
    if (each) {
      return no('Each person connects their own, from the app.')
    }
    if (signing) {
      let back = enabling(pageOf(env, space.slug), enabled(req))
      let again = act == 'reconnect'
      return await signingIn(
        req,
        env,
        c,
        space,
        who,
        eid,
        back,
        undefined,
        again,
      )
    }
    let fields = fieldsOf(i)
    let given = givenOf(form, fields)
    let login = !!i?.owner && loginFields(fields)
    if (typeof given == 'string') return no(given)
    await timing.time('connection_write', () =>
      connect(
        {
          ...c,
          graph: {
            read: c.graph.read,
            apply: (rows) =>
              timing.time('connection_apply', () =>
                Promise.resolve(c.graph.apply(rows))),
          },
        },
        eid,
        given,
      ))
    await timing.time('connection_ready', () => ready(env, eid))
    // A person's own number is set up once its key is kept, where a phone
    // connects one through this integration (operator-line.ts).
    let [number] = login ? [] : await Promise.all([
      timing.time('connection_check', async () => {
        let { lined } = await import('./operator-line.ts')
        return await lined(env, integration, eid)
      }).catch((error) =>
        no(
          'We saved your credentials but couldn’t check the phone numbers on this account. We’ve reported the problem.',
          caughtAs(error, {
            request: 'check connection numbers',
            connection: eid,
          }),
        )
      ),
      ...i?.chat ? [timing.time('connection_chat', () => heard(env, eid))] : [],
    ])
    if (number) return number
    return {
      say: login
        ? 'Sign-in details saved.'
        : fields.length > 1
        ? 'Credentials saved.'
        : 'Saved. The key is kept safe and never shown again.',
      no: false,
    }
  } catch (e) {
    if (e instanceof CallError) return no(e.message)
    // A broker that would not start a sign-in is ours to set up, and pressing
    // again asks it the same.
    let said = e instanceof BrokerError && e.answered < 500 &&
        e.answered != 429
      ? 'The sign-in could not start. We’ve been told and are fixing it.'
      : UNCONFIRMED
    // Which press it was and what the page said, so support reads both, and
    // the page's trail joins it there.
    return no(said, caughtAs(e, { ...pressOf(form), shown: said }))
  }
}

// What a press on the connections page asked: its button and the connection
// or service it names, never a field's value.
let pressOf = (form: FormData) => {
  let field = (k: string) => String(form.get(k) ?? '').trim() || undefined
  return {
    request: 'POST /manage/connections',
    press: field('do'),
    connection: field('connection'),
    integration: field('integration')?.slice(0, 60),
  }
}

// The directory the doors below ask, as apps.ts asks it.
let dirOf = (env: Env) => directory(bound(env.DIRECTORY, dirPart.fetch, env))

/** Finish the hosted work for a saved OAuth connection. */
export let finishConnection = async (env: Env, saved: Bundle[], app?: {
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
export let callback: Door<Env> = async ({ env, req, path, space }) => {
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
    return (await import('./connection-install.ts')).choose(req, env)
  }
  let answer = (to: string) =>
    new Response(null, { status: 303, headers: { location: to } })
  let params = new URL(req.url).searchParams
  let states = params.getAll('state')
  let [state] = states
  if (!state && states.length <= 1) {
    return req.method == 'GET' && params.has('code')
      ? (await import('./connection-install.ts')).outside(req, env, params)
      : answer(url(env, MANAGE))
  }
  let one = states.length == 1 ? state : null
  let dir = dirOf(env)
  // The attempt is read, and taken only once it is answered.
  let [held, here] = await Promise.all([
    one ? waiting<Held>(env, ATTEMPT, one) : null,
    whoIs(req, env, () => Promise.resolve(null), null, dir),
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
  if (params.has('code') && here.person != held.person) {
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

// The headers of a page that holds a return from a service: never kept,
// framed or named to another site.
let PRIVATE = {
  'cache-control': 'private, no-store',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
}

// A return that came back to a browser other than the one that began it
// (`callback`): the page asking the person there whether to give their
// account to the attempt's space, or what they answered. Declining takes the
// attempt, so its code is never exchanged and the space holds nothing of
// theirs. Null once they chose Connect, for the attempt to finish.
let confirming = async (
  req: Request,
  env: Env,
  held: Held,
  at: Space,
  name: string,
): Promise<Response | null> => {
  let form = req.method == 'POST'
    ? await req.formData().catch(() => null)
    : null
  let chose = form?.get('answer')
  if (chose == 'connect') return null
  let { page } = await import('./pages.ts')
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
  let dir = dirOf(env)
  let [i, beginner] = await Promise.all([
    known(readOf(env), name),
    dir.emailAt(held.person).then((e) => e ?? dir.phoneAt(held.person)),
  ])
  let service = i?.title || name
  let { approveConnect } = await import('@yaks/platform/connections-view')
  return page(
    env,
    {
      title: `Connect ${service}?`,
      lead: `The ${service} account you just approved would be connected to ` +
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
let approving = async (req: Request, env: Env): Promise<Response> => {
  let { page } = await import('./pages.ts')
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
  if (!asked || !held || held.id != asked.id || lapsedHold(held, Date.now())) {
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
  let { approveConnect } = await import('@yaks/platform/connections-view')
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

/** Begin linking the person's own account through `integration` (a chat
 * platform's user, `discord-account`) from Profile: a connection of theirs,
 * not a space's, so any member links themselves, and every space's Operator
 * knows them there (chat.ts `linked`). The sign-in is held under `space`,
 * their own, and returns to `back`. One they began and never finished is
 * begun again rather than another made. */
export let linkOwn = async (
  req: Request,
  env: Env,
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
  )).filter((b) => comp(b, CONNECTION).integration == integration && !holds(b))
  let eid = begun?.entity.eid ??
    (await c.graph.apply(
      await need(c.graph.read, { owner: who.person, integration }),
    ))[0].entity.eid
  return await signingIn(req, env, c, space, who, eid, back)
}

// Where an app sends a person to connect their own account, within its
// `/api/`.
let OWN = '/connections/'

// The Connect button an app asks for, drawn by the platform at the app's own
// address. Whoever may read the app may connect their own account for it, once
// the app asks each person for that integration; what they connect is theirs,
// and only they call out through it. A sign-in is begun at the platform's
// address, so a request at a space's own domain is sent to the same page there
// first.
export let own: Answer = async (
  { env, req, path, space, app, who, refuse },
) => {
  if (!path.startsWith(OWN)) return null
  let integration = decodedPath(path.slice(OWN.length))
  if (integration == null) return (await import('./pages.ts')).lost(env)
  let here = `https://${space.slug}.${apex(env)}/${app.slug}/api${path}${
    new URL(req.url).search
  }`
  if (!domainOf(req, env)) return Response.redirect(here, 303)
  if (!who.person) return Response.redirect(signInAt(here, env), 303)
  if (!appReads(app.access, who)) return refuse('not_a_reader')
  let c = ctxOf(env, who)
  let asked = await using(c.graph.read, {
    app: app.eid,
    integration,
    owner: space.eid,
    each: true,
  })
  let i = asked && await known(c.graph.read, integration)
  // Load the page renderer when the Connect door answers.
  let { lost } = await import('./pages.ts')
  let { askConnect } = await import('./signin-pages.ts')
  if (!asked || !i || (i.testing && !enabled(req).includes(integration))) {
    return lost(env)
  }
  let back = `https://${space.slug}.${apex(env)}/${app.slug}/`
  let page = async (said?: Said) => {
    // A sign-in finished at a broker shows as connected here too.
    await settling(env, [who.person!], integration)
    let mine = await using(c.graph.read, {
      app: app.eid,
      integration,
      owner: who.person!,
      each: true,
    })
    // The app's ask, which says why it wants one.
    let [ask] = await c.graph.read(
      line`.entity.eid=${edgeEid(app.eid, USES, asked.entity.eid)}&.${USES}&*`,
    )
    return askConnect({
      app: app.title,
      why: whyOf(ask),
      access: accessOf(i, strs(comp(asked, CONNECTION).scopes)),
      face: await faceOf(integration, i, await instructionsOf(env, i)),
      keyed: keyed(i),
      on: !keyed(i) || vaulted(env),
      held: holds(mine),
      refused: !!mine?.[REFUSED],
      back,
      ...said,
    }, env)
  }
  if (req.method != 'POST') return page()
  let form = await req.formData().catch(() => new FormData())
  let given = givenOf(form, fieldsOf(i))
  if (keyed(i) && !vaulted(env)) {
    return page(no('Saving credentials is currently unavailable.'))
  }
  if (keyed(i) && typeof given == 'string') return page(no(given))
  try {
    // Their own is read by the name the app's ask gives it.
    let [ask] = await c.graph.read(
      line`.entity.eid=${edgeEid(app.eid, USES, asked.entity.eid)}&.${USES}`,
    )
    let binding = comp(ask, USES).binding
    let [made] = await c.graph.apply(
      await need(c.graph.read, {
        owner: who.person,
        app: app.eid,
        integration,
        scopes: (comp(asked, CONNECTION).scopes ?? []) as string[],
        each: true,
        binding: typeof binding == 'string' ? binding : undefined,
      }),
    )
    let eid = made.entity.eid
    if (!keyed(i)) return await signingIn(req, env, c, space, who, eid, back)
    await connect(c, eid, given as Given)
    let [now] = await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
    return now?.exception
      ? page(
        no(String(comp(now, 'content').body ?? 'It could not be saved.')),
      )
      : Response.redirect(back, 303)
  } catch (e) {
    if (e instanceof CallError) return page(no(e.message))
    caught(e, { request: `POST /api${path}` })
    return page(no(e instanceof Error ? e.message : "That didn't work."))
  }
}

// A webhook, kept in the app's store as the request it was.
export let hook: Door<Env> = async ({ env, req, path, space: slug }) => {
  if (slug == null || !path.startsWith(HOOKS)) return null
  let lost = () => new Response('not found', { status: 404 })
  if (req.method != 'POST') {
    return new Response('webhooks are POSTed', { status: 405 })
  }
  let [name, eid, ...rest] = path.slice(HOOKS.length).split('/')
  let dir = dirOf(env)
  // A hook keeps arriving at the address it was registered with after the
  // space or the app moves, and its sender follows no redirect, so it is
  // served where it lands (directory.ts `answering`, D-131924).
  let space = rest.length ? null : await dir.answering(slug)
  let app = space && name ? await dir.answeringApp(space, name) : null
  let b = space && app && !app.trashed
    ? await usedBy(env, space.eid, app.eid, eid)
    : null
  if (!space || !app || !b) return lost()
  let body = await req.text()
  if (body.length > HOOK_ROOM) {
    return new Response('too large', { status: 413 })
  }
  let i = await known(readOf(env), String(comp(b, CONNECTION).integration))
  let verified: boolean | undefined
  if (i?.signature) {
    let key = keyed(i)
      ? await reveal(vaultOf(env), String(comp(b, SECRET).name), {
        env: () => undefined,
      })
      : undefined
    let why = key
      ? await refusal(i.signature, key, body, req.headers)
      : 'no key is kept to check it with'
    if (why) return new Response(why, { status: 401 })
    verified = true
  }
  let headers = Object.fromEntries(
    [...req.headers].filter(([k]) => k != 'cookie'),
  )
  let id = req.headers.get('webhook-id') ??
    req.headers.get('x-github-delivery') ?? crypto.randomUUID()
  await metaOf(appStore(env.STORE, space, app, env)).apply(
    hooked({
      id,
      source: String(comp(b, CONNECTION).integration),
      method: req.method,
      path,
      headers: JSON.stringify(headers),
      body,
      ...(verified == null ? {} : { verified }),
    }),
    KERNEL,
  )
  return new Response(null, { status: 204 })
}
