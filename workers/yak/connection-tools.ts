import { discoverIcon, suppliedIcon } from './integration-icons.ts'
// The connection tools (T-38030), their rows apart from connections.ts so a
// page that only serves a space never compiles the roster's words (T-148886).
import { integrationDirectory } from './catalog.ts'
import { line } from '@yaks/query'
import { loginFields } from '@yaks/connections/form'
import {
  ABOUT,
  attach,
  connect,
  CONNECTION,
  fieldsOf,
  INTEGRATION,
  integrationEid,
  known,
  need,
  PUBLISHED,
  publishService,
  type Read,
  set,
  used,
  USES,
  using,
  visitorPolicy,
  visitorsAllowed,
} from '@yaks/connections'
import { edgeEid } from '@yaks/edge'
import { url } from '@yaks/platform/host'
import { reveal } from '@yaks/secrets'
import {
  admin,
  APP,
  asCaller,
  type Ctx,
  inApp,
  inSpace,
  SPACE,
} from './tool.ts'
import { refuse, str, text } from '@yaks/tools/arguments'
import { sandboxed } from '@yaks/platform/installs'
import type { Turn } from './operator-approvals.ts'
import { type Row, worded } from './tool-words.ts'
import { serviceOffer } from './app-services.ts'
import { declarationOf } from './declaration.ts'
import { INTEGRATIONS, rating, said } from './integrations.ts'
import { EITHER } from './preauth.ts'
import { workerKey } from './platform-keys.ts'
import { vaulted } from '@yaks/platform/vault'
import {
  barred,
  comp,
  connectionNamed,
  ctxOf,
  EID,
  holdOf,
  lending,
  outsiders,
  spaceConnections,
} from './connections.ts'

// ---- the tools (T-38030) ---------------------------------------------------

/** A browser sign-in an owner enrolls on their integration, read as the
 * hosted browser follows it (@yaks/browser `siteOf`): every host it reaches
 * among the integration's, which keeps a username and a password. An empty
 * one clears it. */
let enrolling = async (
  read: Parameters<typeof known>[0],
  name: string,
  given: unknown,
) => {
  if (
    given && typeof given == 'object' && !Array.isArray(given) &&
    !Object.keys(given).length
  ) return null
  let { siteHosts, siteOf, SiteRefused } = await import('@yaks/browser/site')
  let site
  try {
    site = siteOf(given)
  } catch (e) {
    if (e instanceof SiteRefused) {
      throw refuse('arguments', `browser: ${e.message}`)
    }
    throw e
  }
  let i = await known(read, name)
  let outside = siteHosts(site).filter((host) => !i?.hosts.includes(host))
  if (outside.length) {
    throw refuse(
      'arguments',
      `browser: ${outside.join(', ')} ${
        outside.length == 1 ? 'is' : 'are'
      } not among ${name}'s hosts (${
        i?.hosts.join(', ') || 'none'
      }), where its credential may go`,
    )
  }
  if (!i || !loginFields(fieldsOf(i))) {
    throw refuse(
      'arguments',
      `browser: ${name} keeps no username and password. Ask for a ` +
        'connection with fields username and password ' +
        '(store_connection_need) before enrolling its sign-in',
    )
  }
  return site as Record<string, unknown>
}

// A secret as its tools name it: the name worker.js reads it by.
let NAME = str(
  'the name worker.js reads as env.NAME, e.g. WEATHER_KEY; letters, digits ' +
    'and underscores, not starting with a digit',
)

// The shared links an app's worker reads a name through.
let linksOf = async (read: Read, app: string) =>
  (await read(line`.edge.from=${app}&.${USES}&*`))
    .filter((l) => !comp(l, USES).each)

// Attaching a connected credential remains a platform verb. The package owns
// need and list; published.ts translates their former connector arguments.
let CONNECTIONS: Row[] = [
  {
    name: 'platform_connection_import',
    role: 'owner',
    destructive: false,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        binding: str('the platform provider binding'),
        project: str('OpenAI project ID to mint a key for, if needed'),
      },
      required: ['binding'],
    },
    run: async (ctx, args) => {
      let { who, env } = ctx
      if (
        !who || who.via == 'grant' || who.space || who.spaceEid ||
        !await admin(ctx)
      ) {
        throw refuse('access', 'Platform admin sign-in required')
      }
      if (!vaulted(env)) {
        throw refuse('vault', 'The platform vault is unavailable')
      }
      let [{ importCredential }, { projectId, projectKey }] = await Promise.all(
        [
          import('@yaks/platform/platform-credentials'),
          import('@yaks/openai/project-keys'),
        ],
      )
      let binding = text(args.binding, 'binding')
      let project = args.project
      if (project != null && !projectId(project)) {
        throw refuse('project', 'Give an OpenAI project ID')
      }
      let c = ctxOf(env, asCaller(ctx, 'owner'))
      let value = await importCredential(c, binding, {
        worker: (name) => workerKey(env, name),
        mint: project == null ? undefined : async () => {
          let name = 'OPENAI_ADMIN_KEY'
          let key = await reveal(c.vault, name, { env: () => undefined }) ??
            workerKey(env, name)
          if (!key) {
            throw refuse(
              'source',
              'The platform has no OpenAI Admin API credential',
            )
          }
          return projectKey(key, project, `yaks.app ${binding}`)
        },
      })
      return {
        text: `${value.binding} is serving from its platform connection.`,
        value,
      }
    },
  },
  {
    name: 'connection_attach',
    role: 'owner',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        connection: str(
          'the id of a connected connection owned by this space, from ' +
            'store_connection_list',
        ),
        binding: str(
          'the name the app reads it as, env.NAME in worker.js and from ' +
            "./api/env in a page; omit for the service's name in capitals",
        ),
        why: str(
          'what the app needs it for, as the person reads it when asked to ' +
            'approve: "to save your reading plan to a sheet"',
        ),
        anyone: {
          type: 'boolean',
          description: 'true lets anyone using the app call out through it, ' +
            'as a public page serving everybody needs; false keeps it to ' +
            "the app's members; omit to leave a link as it is, or, for a " +
            "new one, to take the integration's default",
        },
      },
      required: ['app', 'connection'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inApp(ctx, args)
      let connection = text(args.connection, 'connection')
      let c = ctxOf(ctx.env, who)
      let [b] = EID.test(connection)
        ? await c.graph.read(line`.entity.eid=${connection}&.${CONNECTION}`)
        : []
      let anyone = args.anyone == null ? undefined : args.anyone === true
      // Attaching makes the link, so who may call out through it is this
      // space's to say once the attach itself is allowed.
      let refused = barred(
        'attach',
        await holdOf(ctx.env, space, who, b, app.eid),
      )
      if (refused) throw refuse('access', refused)
      let bundles = await attach(c.graph.read, {
        owner: space.eid,
        app: app.eid,
        connection,
        anyone,
        ...args.binding == null
          ? {}
          : { binding: text(args.binding, 'binding') },
      }).catch((e) => {
        throw refuse('conflict', e instanceof Error ? e.message : String(e))
      })
      let link = edgeEid(app.eid, USES, connection)
      if (bundles.length) await c.graph.apply(bundles)
      let [l] = await c.graph.read(line`.entity.eid=${link}&.${USES}`)
      let i = await known(c.graph.read, String(comp(b, CONNECTION).integration))
      return {
        space,
        text: `${space.slug}/${app.slug} can use connection ${connection}, ` +
          `as env.${comp(l, USES).binding}. ` +
          (visitorsAllowed(visitorPolicy(i), comp(l, USES).anyone)
            ? 'Anyone who opens the app, signed in or not, can call out ' +
              'through it; connection_attach with anyone: false keeps it ' +
              "to the app's members."
            : 'Only app members can call out through it.') +
          ' The credential stays in the vault.',
      }
    },
  },
  // A secret is a connection now: a key of the app's own, handed to its
  // worker as itself under the secret's name (connection_need `direct`).
  {
    name: 'secret_set',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        name: NAME,
        // Never an argument at a terminal: `yak secret set` reads it from a
        // hidden prompt or stdin (@yaks/cli `argsFor`).
        value: {
          ...str('the secret itself; it is never returned by any tool'),
          secret: true,
        },
      },
      required: ['app', 'name', 'value'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inApp(ctx, args, true)
      let name = text(args.name, 'name')
      let value = text(args.value, 'value')
      if (!vaulted(ctx.env)) {
        throw refuse(
          'unavailable',
          'Saving connection keys is currently unavailable.',
        )
      }
      let c = ctxOf(ctx.env, who)
      let asked = await need(c.graph.read, {
        owner: space.eid,
        app: app.eid,
        integration: name,
        binding: name,
        direct: true,
      }).catch((e) => {
        throw refuse('arguments', e instanceof Error ? e.message : String(e))
      })
      // An app that uses a connection by that name already is answered with
      // it, which takes a new key only where it is this space's or the
      // caller's own.
      let eid = asked.find((b) => !b.edge && !b[INTEGRATION])!.entity.eid
      let [held] = await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}`)
      let refused = held &&
        barred('key', await holdOf(ctx.env, space, who, held, app.eid))
      if (refused) throw refuse('access', refused)
      await c.graph.apply(asked)
      await connect(c, eid, { key: value })
      return {
        space,
        text:
          `${space.slug}/${app.slug}: ${name} is set. Once the app updates, worker.js reads ` +
          `it as env.${name}, and nothing can read it back`,
      }
    },
  },
  {
    name: 'secret_list',
    readOnly: true,
    input: {
      type: 'object',
      properties: { space: SPACE, app: APP },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let { space, app } = await inApp(ctx, args)
      let names = (await used(ctxOf(ctx.env), app.eid))
        .filter((r) => !comp(r.link, USES).each)
        .map((r) => String(comp(r.link, USES).binding))
      return {
        space,
        text: names.length
          ? `${space.slug}/${app.slug}: ${names.join(', ')} — worker.js ` +
            'reads each as env.NAME; no value is ever answered'
          : `${space.slug}/${app.slug} has no secrets`,
      }
    },
  },
  // The name's link goes, and only the link: the key stays the space's
  // connection, for secret_set or connection_attach to hand back, and a
  // person moves it to private trash on their Connections page. Retained
  // versions can be restored there, or purged through their confirmation page.
  {
    name: 'secret_remove',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        name: str('the secret name to remove, e.g. WEATHER_KEY; not its value'),
      },
      required: ['app', 'name'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inApp(ctx, args, true)
      let name = text(args.name, 'name')
      let c = ctxOf(ctx.env, who)
      let link = (await linksOf(c.graph.read, app.eid))
        .find((l) => comp(l, USES).binding == name)
      if (link) {
        await c.graph.apply([{
          entity: { eid: link.entity.eid },
          tombstone: {},
        }])
      }
      return {
        space,
        text:
          `${space.slug}/${app.slug}: once updated, worker.js no longer reads ` +
          `env.${name}. The key is kept: connection_list shows it, and the ` +
          'person forgets it on their connections page',
      }
    },
  },
  {
    name: 'connection_lend',
    role: 'owner',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        integration: str(
          'the integration of a shared connection this app uses',
        ),
        binding: str('the binding of the connection to lend'),
        cap: {
          type: ['integer', 'null'],
          minimum: 1,
          description:
            'the calls per month each installed copy may make; null stops lending and recalls outstanding loans from this app',
        },
      },
      required: ['app', 'integration', 'cap'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inApp(ctx, args)
      let integration = text(args.integration, 'integration')
      let binding = args.binding == null
        ? undefined
        : text(args.binding, 'binding')
      let c = ctxOf(ctx.env)
      // An app with none to lend is told so by `lend`.
      let connection = await using(c.graph.read, {
        app: app.eid,
        integration,
        binding,
      })
      let refused = connection &&
        barred('lend', await holdOf(ctx.env, space, who, connection, app.eid))
      if (refused) throw refuse('access', refused)
      if (args.cap !== null && typeof args.cap != 'number') {
        throw refuse(
          'cap',
          'Give a whole number of calls per month, or null to stop lending.',
        )
      }
      let cap = args.cap as number | null
      await lending(ctx.env, app.eid, integration, cap, binding)
      return {
        space,
        text: cap == null
          ? `${space.slug}/${app.slug} stopped lending ${integration}; every copy borrowing through it needs its own connection now.`
          : `${space.slug}/${app.slug} lends ${integration} to copies installed from it, capped at ${cap} calls per month each. A changed cap reaches copies already borrowing it. The key stays in the vault; each copy keeps its own data and may connect its own key instead.`,
      }
    },
  },
  {
    name: 'service_connect',
    role: 'viewer',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        service: str('the stable service app id from integration_list'),
        operations: {
          type: 'array',
          items: { type: 'string' },
          description:
            'the selected service commands; an empty list revokes this connection',
        },
      },
      required: ['app', 'service', 'operations'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inApp(ctx, args)
      if (!who.person) throw refuse('access', 'Sign in to connect a service')
      let service = text(args.service, 'service')
      if (!Array.isArray(args.operations)) {
        throw refuse('arguments', 'Give selected operations as a list')
      }
      let { connectService } = await import('./service-call.ts')
      let value = await connectService(
        ctx.env,
        ctx.dir,
        { space, app },
        who,
        service,
        args.operations as string[],
      )
      return {
        space,
        text: `${
          args.operations.length ? 'Connected' : 'Revoked'
        } service for this person in ${
          app.title || app.slug
        }. Purchases still require checkout or explicit purchase authority.`,
        value,
      }
    },
  },
  {
    name: 'integration_publish',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        title: str('the service name people see'),
        tagline: str('what the service does'),
        description: str('the service and its selling terms'),
        listed: {
          type: 'boolean',
          description:
            'publish, or withdraw discovery while preserving orders and connections',
        },
      },
      required: ['app', 'listed'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inApp(ctx, args)
      if (who.role != 'owner') {
        throw refuse('access', 'Only an owner publishes a service')
      }
      let { tools } = await declarationOf(ctx.env, space, app)
      if (
        args.listed &&
        !Object.values(tools).some((t) => t.service && t.discoverable !== false)
      ) {
        throw refuse(
          'arguments',
          'Mark a declared command with service: {pricing: "its terms"} before publishing',
        )
      }
      let c = ctxOf(ctx.env, who)
      await c.graph.apply(
        await publishService(c.graph.read, {
          app: app.eid,
          owner: space.eid,
          title: args.title == null
            ? app.title || app.slug
            : String(args.title),
          ...args.tagline == null ? {} : { tagline: String(args.tagline) },
          ...args.description == null
            ? {}
            : { description: String(args.description) },
          listed: args.listed === true,
        }),
      )
      return {
        space,
        text: `${app.title || app.slug}: service ${
          args.listed ? 'listed' : 'withdrawn'
        }`,
      }
    },
  },
  {
    name: 'integration_set',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        integration: str(
          'a custom integration this space made, by name, as ' +
            'store_connection_list names it',
        ),
        title: str('what a person calls the service, as its maker writes it'),
        tagline: str('one line saying what the service is'),
        site: str("the service's https address on the web"),
        image: str('a public HTTPS icon URL, fetched and stored by yaks.app'),
        instructions: str(
          'how a person gets its key, in markdown, written for them and the ' +
            'agent helping them: where to sign up, which page issues the ' +
            'key, what to paste',
        ),
        browser: {
          type: 'object',
          description: "how the space's hosted browser signs in to the " +
            "service's website with the integration's username and " +
            'password fields; an empty object clears it. ' +
            '{origin: "https://www.example.com", pages: ["/orders", ' +
            '"/orders/*"] (paths a run may open, * one segment), login: ' +
            '{path, form, submit, username, password, button} (the sign-in ' +
            "page, its form's selector, the path it posts to, and its " +
            "fields' and button's selectors), challenge: {path, submit, " +
            'field?, button?} (where an emailed or texted code is typed, ' +
            'sent with browser_act {kind:"code"}), signedIn: {path, ' +
            'marker, cookies} (a page and a selector showing it is signed ' +
            'in, and the session cookie names kept, or ["*"] for every ' +
            'secure one)}. Its origin and sign-in addresses must be among ' +
            "the integration's hosts",
        },
        listed: {
          type: 'boolean',
          description: 'true lists it in the integration directory at ' +
            'yaks.app/integrations, where anyone may find it and add it to ' +
            'a space of theirs with their own key; false takes it out',
        },
      },
      required: ['integration'],
    },
    run: async (ctx, args) => {
      let { space, who } = await inSpace(ctx, args, true)
      if (who.role != 'owner') {
        throw refuse(
          'access',
          `only an owner of ${space.slug} changes what its integrations say`,
        )
      }
      let name = text(args.integration, 'integration')
      let c = ctxOf(ctx.env, who)
      let about = Object.fromEntries(
        ABOUT.filter((k) => args[k] != null).map((k) => [k, String(args[k])]),
      )
      let earlier = args.site != null
        ? await known(c.graph.read, name)
        : undefined
      let image = args.image == null
        ? undefined
        : await suppliedIcon(ctx.env, name, space.eid, String(args.image))
      let browser = args.browser == null
        ? undefined
        : await enrolling(c.graph.read, name, args.browser)
      let bundles = await set(c.graph.read, {
        image,
        ...about,
        owner: space.eid,
        integration: name,
        ...args.listed == null ? {} : { listed: args.listed == true },
        ...browser === undefined ? {} : { browser },
      })
      if (bundles.length) await c.graph.apply(bundles)
      let i = await known(c.graph.read, name)
      if (i?.site && i.site != earlier?.site && args.site != null) {
        await discoverIcon(ctx.env, i)
      }
      let shown = (await c.graph.read(
        line`.entity.eid=${integrationEid(name)}&.${PUBLISHED}`,
      )).length > 0
      let said = (['title', 'tagline', 'site'] as const)
        .filter((k) => i?.[k]).map((k) => `${k} ${i![k]}`).join('; ')
      let signsIn = i?.browser
        ? `\n\nThe space's browser signs in at ${
          String(i.browser.origin)
        }: browser_connections lists its connection once its username and ` +
          'password are saved, and browser_start opens it.'
        : ''
      return {
        space,
        text:
          `${name} says: ${said || 'no title, tagline or site'}.${signsIn}${
            i?.instructions
              ? `\n\nHow to get its key:\n\n${i.instructions}`
              : '\n\nIt says nothing yet of how to get its key.'
          }\n\nIts key is only ever sent to ${
            i?.hosts.join(', ') || 'no host'
          }, which no change here moves. Each space's connections page shows ` +
          'the instructions beside a connection needing its key. ' +
          (shown
            ? `It is listed in the integration directory, whose page shows ` +
              `it within half a minute: ${url(ctx.env, INTEGRATIONS.path)}#${
                encodeURIComponent(name)
              }`
            : 'It is not listed in the integration directory; listed: true ' +
              'lists it.'),
      }
    },
  },
  {
    name: 'integration_list',
    readOnly: true,
    // A token is welcome and none is needed: the directory is public, and
    // this is how the anonymous door knows it may call this (anon.ts
    // `openly`).
    security: EITHER,
    input: {
      type: 'object',
      properties: {
        words: str(
          'what to look for, in the words the person used: matched against ' +
            "each service's name, title, summary, description, integration details, docs, categories, site, hosts and instructions",
        ),
      },
    },
    run: async (ctx, args) => {
      let words = args.words == null ? '' : String(args.words)
      let offers = await integrationDirectory(ctx.env, ctx.dir, words)
      let services = (await Promise.all(
        offers.filter((i) => i.service).map((i) =>
          serviceOffer(ctx.env, ctx.dir, i)
        ),
      )).filter((i) => i != null)
      let all = [...offers.filter((i) => !i.service), ...services]
      return {
        text: said(await rating(ctx.dir, all), words, ctx.env) +
          services.map((i) =>
            `\n\n${i.name} operations: ${JSON.stringify(i.commands)}`
          ).join(''),
        // What an owner wrote of their integration, unreviewed, and what a
        // service's space says of it are theirs; the catalog's own entries
        // are the platform's words (T-1860).
        ...all.some((i) => i.owner || i.service) ? { heard: true } : {},
      }
    },
  },
]

/** The connector row for attaching a space's connected credential. */
export let connectionTools = CONNECTIONS.map(worded)

/** What a turn's approvals know of the app and connection a call names
 * (operator-approvals.ts `Turn`), each app found as its tool finds it, by
 * slug, eid, or space/slug: who outside the space a connection given to it
 * would reach, how the person knows both, and the space's connections it
 * already uses, which an act widening it opens further. An update of a copy
 * out of the sandbox brings only code its space vets, so it opens none. */
export let appConnections = (
  ctx: Ctx,
): Required<Pick<Turn, 'ours' | 'named' | 'connections'>> => ({
  ours: async (connection, app, anyone) => {
    let at = await inApp({ ...ctx }, { app })
    return outsiders(ctx.env, at.space, connection, at.app.eid, anyone)
  },
  named: async (args) => {
    let [{ app }, named] = await Promise.all([
      inApp({ ...ctx }, { ...args }),
      connectionNamed(ctx.env, String(args.connection)),
    ])
    return {
      app: app.title || app.slug,
      ...named ?? { service: String(args.connection) },
    }
  },
  connections: async (args, tool) => {
    let scope = { ...ctx }
    let call = { ...args }
    if (tool == 'member_add') {
      let { space } = await inSpace(scope, call)
      let app = await scope.dir.app(space, text(call.app, 'app'))
      return app && !app.trashed ? spaceConnections(ctx.env, space, app) : []
    }
    let { space, app } = await inApp(scope, call)
    return tool == 'app_update' && !sandboxed(app)
      ? []
      : spaceConnections(ctx.env, space, app)
  },
})
