// What a press on the connections page does: a key pasted, a sign-in begun, a
// connection given to an app, lent, or ended.
import { discoverIcon, suppliedIcon } from './connection-icons.ts'
import { credentialAt, restoreCredential } from './credential-trash.ts'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { type Confirming, UNCONFIRMED } from './connections-page.ts'
import * as recovery from './recovery.ts'
import type { Letter } from '@yaks/mail/directory-letter'
import {
  ABOUT,
  attach,
  BrokerError,
  callable,
  callsOf,
  catalogued,
  connect,
  connectable,
  CONNECTION,
  disconnect,
  fieldsOf,
  type Given,
  integrationEid,
  keyed,
  known,
  lend,
  limitCalls,
  LIMITED,
  need,
  type Read,
  recall,
  set,
  signsInWith,
  unlimitCalls,
  USES,
  visitorPolicy,
  visitorsAllowed,
} from './mod.ts'
import { barred, type Hold, holdOf as heldOf } from './hold.ts'
import { edgeEid } from '@yaks/edge'
import { integrationLogo } from '@yaks/platform/routes'
import type { Bundle } from '@yaks/graph'
import { givenOf, loginFields } from './form.ts'
import type { Space } from '@yaks/platform/directory-types'
import { giving, machineOf, taking } from './machine.ts'
import { comp, integrationOf, pageOf } from './connection-reads.ts'
import { vouched, type Who } from '@yaks/platform/caller'
import { KERNEL } from '@yaks/store/store-waking'
import { strs } from './connections-rows.ts'
import { enabling } from '@yaks/platform/routes'
import { caught, caughtAs } from '@yaks/workerd/defects'
import { EID } from '@yaks/tools/arguments'
import { type Recording, vaulted, vaultOf } from './vault.ts'
import { adopting, offersOf } from './connection-catalog.ts'
import type { Directory } from './connection-reads.ts'
import type { ConnectionReads } from './connection-reads.ts'
import type { Settling, SettlingEnv } from './connection-settling.ts'
import type { Meta } from '@yaks/store/meta'
import type { CatalogEnv } from './connection-catalog.ts'
import {
  backTo,
  type ConnectionSignIn,
  enabled,
  namesAccount,
} from './connection-signin.ts'
import type { GmailMailbox } from './gmail-mailbox.ts'

/** What a POST from the page answers, when it is not a redirect. */
export type Said = {
  say: string
  no: boolean
  upload?: import('@yaks/blob/browser').Uploaded
  /** the occurrence a failure of ours was filed as (@yaks/operator/manage-answers `refusal`) */
  filed?: string
  /** the passkey request that must sign the act first */
  passkey?: Confirming
}

// Why a press did not work, and the occurrence it was filed as when the
// failure was ours.
export let no = (say: string, filed?: string): Said => ({
  say,
  no: true,
  ...filed ? { filed } : {},
})

// The hosts a custom key may go to, as a person typed them.
let hostsOf = (text: string): string[] =>
  text.toLowerCase().split(/[\s,]+/).filter(Boolean)

// The calls a connection may be sent on, as a person typed them: one a line,
// the method in either case.
let callsIn = (text: string): string[] =>
  text.split('\n').map((l) =>
    l.trim().replace(/^[a-z]+/i, (m) => m.toUpperCase())
  )
    .filter(Boolean)

let HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/

// Those calls checked against the hosts, a refusal said as a sentence.
let limited = (calls: string[], hosts: readonly string[]) => {
  try {
    return callable(calls, hosts)
  } catch (e) {
    if (e instanceof CallError) {
      throw new CallError('calls', `${e.message}.`)
    }
    throw e
  }
}

// Whether a connection is an app's ask that each person answers with their
// own, which is nobody's to connect.
let asking = async (read: Read, eid: string) =>
  (await read(line`.edge.to=${eid}&.${USES}&*`)).some((l) => comp(l, USES).each)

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

/** A stopwatch a press times its stages on. */
export type Timing = {
  time: <T>(name: string, work: () => Promise<T>) => Promise<T>
}
let untimed: Timing = { time: (_, work) => work() }

type Servers = Parameters<typeof import('./mcp.ts').acted>[0]
type Told = { say: string; no: boolean }

/** What the acts take from a host's environment. */
export type ActsEnv = SettlingEnv & CatalogEnv

/** What a host lends the page's acts. */
export type Acts<E extends ActsEnv> =
  & Pick<ConnectionReads<E>, 'ctxOf' | 'readOf' | 'ownersOf'>
  & Pick<Settling<E>, 'ready'>
  & Pick<ConnectionSignIn<E>, 'attached' | 'heard' | 'signingIn'>
  & {
    meta: (env: E) => Meta
    directory: (env: E) => Directory
    /** the passkeys a change of recovery keys takes (@yaks/identity) */
    passkeys: recovery.Passkeys
    /** the rows that send a letter from the platform */
    letterRows: (env: E, letter: Letter) => Bundle[]
    /** a person's MCP servers in a space */
    pageServers: (
      env: E,
      dir: Directory,
      who: Who,
      space: string,
    ) => Promise<Servers>
    /** what a form about a person's grants of their sources did */
    sourceActed: (
      env: E,
      dir: Directory,
      who: Who,
      act: string,
      field: (name: string) => string,
    ) => Promise<string | null>
    mailboxFor: (env: E, space: string) => Promise<GmailMailbox | undefined>
    chooseMailbox: (
      env: E,
      dir: Directory,
      space: Space,
      connection?: string,
    ) => Promise<Told>
    /** set up a person's own phone number once its key is kept */
    lined: (
      env: E,
      integration: string,
      connection: string,
    ) => Promise<Told | undefined>
    /** where a credential erased for good is recorded for backups */
    erasures: (env: E) => Recording | undefined
    /** what takes a phone connection's callbacks off, once it has ended */
    unlining: (
      env: E,
      connection: string,
    ) => Promise<(() => Promise<string>) | undefined>
    /** what stops a chat connection's bot, once it has ended */
    quieting: (
      env: E,
      connection: string,
    ) => Promise<(() => Promise<void>) | undefined>
  }

/** The page's acts, bound to one host. */
export type ConnectionActs<E extends ActsEnv> = {
  ended: (env: E, eid: string) => Promise<string>
  connecting: (
    req: Request,
    env: E,
    space: Space,
    who: Who,
    form: FormData,
    timing?: Timing,
  ) => Promise<Response | Said>
}

/** Bind the page's acts to a host. */
export let connectionActs = <E extends ActsEnv>({
  ctxOf,
  readOf,
  ownersOf,
  ready,
  attached,
  heard,
  signingIn,
  meta,
  directory,
  letterRows,
  passkeys,
  pageServers,
  sourceActed,
  mailboxFor,
  chooseMailbox,
  lined,
  erasures,
  unlining,
  quieting,
}: Acts<E>): ConnectionActs<E> => {
  /** End connection `eid` and rebind its apps. Carrier callback cleanup is
   * best-effort after revoking access. A bot stops when its token goes. */
  let ended = async (
    env: E,
    eid: string,
  ): Promise<string> => {
    let callbacks = await unlining(env, eid)
    let quiet = await quieting(env, eid)
    if (callbacks) await vaultOf(env).erase([eid], erasures(env))
    await disconnect(ctxOf(env), eid, ownersOf(env))
    if (quiet) {
      await quiet()
        .catch((e) => caught(e, { request: 'chat quiet', connection: eid }))
    }
    return callbacks ? await callbacks() : 'Disconnected.'
  }

  // A lend changes host-owned caps in other spaces. Ownership is checked by
  // its caller; only the resulting bundles are applied as the host.
  let lending = async (
    env: E,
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

  // What the person acting for `space` holds of connection `b` and of the link
  // to it from `app`, as the directory says.
  let holdOf = async (
    env: E,
    space: Space,
    who: Who,
    b: Bundle | undefined,
    app: string,
  ): Promise<Hold> => {
    let at = b && EID.test(app) ? await directory(env).appAt(app) : null
    return await heldOf(
      readOf(env),
      { space: space.eid, person: who.person },
      b,
      at
        ? { eid: app, here: !at.app.trashed && at.space.eid == space.eid }
        : undefined,
    )
  }

  /**
   * A POST from the connections page: a key pasted into a connection, a Connect
   * button, a Disconnect button, or a new connection — a service nobody built,
   * given a name, the hosts its key may go to and the key. Answered as a
   * redirect when the person is sent to a service to sign in, else as what the
   * page should say.
   */
  let connecting = async (
    req: Request,
    env: E,
    space: Space,
    who: Who,
    form: FormData,
    timing: Timing = untimed,
  ): Promise<Response | Said> => {
    let field = (k: string) => String(form.get(k) ?? '').trim()
    let act = field('do')
    let c = ctxOf(env, who)
    // The host's graph, stamped as the owner: a connection's limit is a
    // component only the host writes (@yaks/connections `limitCalls`).
    let host = ctxOf(env, who, {
      read: c.graph.read,
      apply: (rows) => meta(env).apply(rows, { ...vouched(who), ...KERNEL }),
    })
    let calls = callsIn(field('calls'))
    // What was typed into the key box, for a connection through `integration`.
    let pasted = async (integration: string) =>
      givenOf(form, fieldsOf(await known(c.graph.read, integration)))
    // The page is its space owner's alone (apps.ts `manage`).
    if (who.role != 'owner') {
      return no('Only an owner of this space can change its connections.')
    }
    // Whoever sets a limit can widen it, so it is the person's own act: never
    // an agent holding their credential, nor a page rendered for one.
    if ((act == 'limit' || calls.length) && (who.agent || who.render)) {
      return no('Only an owner signed in to yaks.app can limit a connection.')
    }
    // Whoever chooses a recovery key can read every key of the space.
    if (act.startsWith('recovery-') && (who.agent || who.render)) {
      return no('Only an owner signed in to yaks.app can change recovery keys.')
    }
    if (act == 'mcp-tools' && (who.agent || who.render)) {
      return no('Only a person signed in to yaks.app can choose these tools.')
    }
    if (['key', 'add', 'own', 'limit'].includes(act) && !vaulted(env)) {
      return no('Saving credentials is currently unavailable.')
    }
    if (act.startsWith('mcp-') || act.startsWith('source-')) {
      if (['mcp-add', 'mcp-key', 'mcp-client'].includes(act) && !vaulted(env)) {
        return no('Saving credentials is currently unavailable.')
      }
      let { acted } = await import('./mcp.ts')
      try {
        let dir = directory(env)
        // The machine a server is added on is this space's, the one whose
        // tunnel the page's owner holds.
        let asked = (k: string) =>
          k == 'machine' && field(k) ? space.eid : field(k)
        let said = await sourceActed(env, dir, who, act, field) ??
          await acted(
            await pageServers(env, dir, who, space.eid),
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
          let back = new URL(enabling(pageOf(env, space.slug), enabled(req)))
          back.searchParams.set('detail', `mcp:${said.server}`)
          return await signingIn(
            req,
            env,
            c,
            space,
            who,
            said.signIn,
            back.href,
          )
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
      if (act.startsWith('recovery-')) {
        let dir = directory(env)
        let person = who.person!
        let owner = {
          person,
          name: await dir.nameAt(person) || await dir.emailAt(person) ||
            'An owner',
        }
        let lent: recovery.Recovering = {
          read: c.graph.read,
          apply: async (rows) => await host.graph.apply(rows),
          addresses: async () => {
            let owners = await dir.owners(space)
            let all = await Promise.all(owners.map((p) => dir.emailAt(p)))
            return all.filter((to): to is string => !!to)
          },
          letterRows: (letter) => letterRows(env, letter),
          passkeys,
        }
        if (act == 'recovery-ask') {
          return await recovery.ask(env, lent, space, owner, {
            add: field('add') || undefined,
            remove: field('remove') || undefined,
          })
        }
        if (act == 'recovery-change') {
          let [held, said] = [field('held'), field('passkey')]
          return await recovery.change(env, lent, space, owner, held, said)
        }
        if (act == 'recovery-cancel') {
          return await recovery.cancel(env, lent, space, owner)
        }
      }
      if (act == 'restore-credential') {
        let dir = directory(env)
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
        let say = await restoreCredential(env, dir, one, who)
        // The vault kept its limit; the copy the page reads went with the row.
        let kept = await callsOf(c.vault, one.row)
        if (kept) {
          await host.graph.apply([{
            entity: { eid: one.eid },
            [LIMITED]: { calls: kept },
          }])
        }
        return { say, no: false }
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
        // Refused before anything is made, so a key is never kept without the
        // limit given with it.
        if (calls.length) limited(calls, hosts.length ? hosts : i?.hosts ?? [])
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
        let approved = field('by') == 'approval' && !!i?.key_request
        if (i && (!keyed(i) || approved)) {
          let back = backTo(env, space, req, field('back'))
          return await signingIn(req, env, c, space, who, eid, back)
        }
      }
      let [b] = EID.test(eid)
        ? await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
        : []
      let owner = comp(b, CONNECTION).owner
      let app = field('app')
      // The space's linked machine is offered beside its apps, and its link is
      // no app's: @yaks/serving/machine-link says what it may be given.
      if (act == 'attach' && app && app == machineOf(space)) {
        await host.graph.apply(
          await giving(c.graph.read, space, eid, field('binding')),
        )
        return {
          say: `The linked machine can now use ${integrationOf(b)}.`,
          no: false,
        }
      }
      if (act == 'take') {
        await host.graph.apply(await taking(c.graph.read, space, eid))
        return {
          say: `The linked machine can no longer use ${integrationOf(b)}.`,
          no: false,
        }
      }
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
      if (act == 'limit') {
        if (!calls.length) {
          await unlimitCalls(host, eid)
          return { say: 'This connection can be used for any call.', no: false }
        }
        let i = await known(c.graph.read, integrationOf(b))
        await limitCalls(host, eid, limited(calls, i?.hosts ?? []))
        return {
          say: 'Only the calls listed can use this connection.',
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
          await recall(
            host.graph.read,
            { connection: eid, app },
            ownersOf(env),
          ),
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
        let at = (await directory(env).appAt(app))!.app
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
        return await chooseMailbox(
          env,
          directory(env),
          space,
          act == 'mailbox' ? eid : undefined,
        )
      }
      if (act == 'disconnect') {
        // A mailbox whose account is disconnected is no longer the mailbox.
        let say = await ended(env, eid)
        if ((await mailboxFor(env, space.eid))?.connection == eid) {
          await chooseMailbox(env, directory(env), space)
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
      // Before the key arrives, so it is never held without its limit.
      if (calls.length) {
        await limitCalls(host, eid, limited(calls, i?.hosts ?? []))
      }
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
      // connects one through this integration (./own-numbers.ts).
      let [number] = login ? [] : await Promise.all([
        timing.time('connection_check', async () => {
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
        ...i?.chat
          ? [timing.time('connection_chat', () => heard(env, eid))]
          : [],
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

  return { ended, connecting }
}
