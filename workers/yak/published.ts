// The tool list a directory published, and the translations that keep it
// answering (M-37853).
//
// A directory snapshots `tools/list` when a connector is submitted and serves
// that snapshot to everyone who installs it from there. So every name in the
// listing answers, with the arguments it was listed with, until a new listing
// is released. A tool renamed or dropped since is kept here as a translation
// onto what does its work now. Only the connector door answers one (agent.ts
// `platform`), and its `tools/list` names each: a client installed from a
// snapshot checks the live list before it calls a name, and answers "was not
// returned by tools/list" for one it does not find there, without calling
// (T-132627). The builder, which no directory lists, never sees them.
//
// The release that publishes a new listing replaces LISTING with the tools it
// lists and deletes every translation whose name it no longer carries.
import { whyOf } from '@yaks/connections/why'
import { line } from '@yaks/query'
import {
  connect,
  CONNECTION,
  holds,
  INTEGRATION,
  known,
  need,
  type Read,
  used,
  USES,
  visitorPolicy,
  visitorsAllowed,
} from '@yaks/connections'
import type { Bundle, Comp, NamedTool } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { barred, connectionsOf, ctxOf, holdOf, pageOf } from './connections.ts'
import type { Using } from '@yaks/platform/connections-page'
import { CWD, TIMEOUT } from '@yaks/sandbox/cloudflare'
import { vaulted } from '@yaks/platform/vault'
import { APP, type Ctx, inApp, inSpace, SPACE, type Tool } from './tool.ts'
import { refuse, str, text } from '@yaks/tools/arguments'
import { type Row, worded } from './tool-words.ts'
import { call, recover, sandboxJob } from './tools.ts'
import type { Supply } from '@yaks/builders'
import type { Ask } from '@yaks/builders/tools'
import { edgeEid } from '@yaks/edge'
import { heard, LAST } from '@yaks/memory'
import { invokePackage } from './package-tools.ts'
import { apex } from '@yaks/platform/host'
import { instructionsOf } from './catalog.ts'

/** The Claude connector directory's listing: what `tools/list` answered when
 * it was submitted on 2026-09-22, with main at aa4e26e6. */
export let LISTING = {
  directory: 'Claude connector directory',
  submitted: '2026-09-22',
  commit: 'aa4e26e6',
  tools: [
    'space_new',
    'space_set',
    'space_delete',
    'space_restore',
    'space_sell',
    'app_new',
    'app_files',
    'sandbox_exec',
    'sandbox_write',
    'sandbox_read',
    'sandbox_ship',
    'app_deploy',
    'store_load',
    'app_versions',
    'app_rollback',
    'store_restore',
    'app_set',
    'app_secret_set',
    'app_secret_list',
    'app_secret_remove',
    'app_delete',
    'app_restore',
    'app_errors',
    'app_list',
    'commands',
    'command',
    'domain_connect',
    'domain_attach',
    'domain_status',
    'domain_detach',
    'app_publish',
    'app_unpublish',
    'app_published',
    'app_install',
    'app_update',
    'member_add',
    'member_remove',
    'grant',
    'feedback',
    'guide',
    'about',
    'gallery_search',
    'memory_save',
    'memory_recall',
    'app_stats',
    'graph_apply',
    'graph_query',
    'graph_show',
    'graph_schema',
    'search',
    'mail_list',
    'mail_send',
  ],
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

// A secret as the listing named it: the name worker.js reads it by.
let NAME = str(
  'the name worker.js reads as env.NAME, e.g. WEATHER_KEY; letters, digits ' +
    'and underscores, not starting with a digit',
)

// The shared links an app's worker reads a name through.
let linksOf = async (read: Read, app: string) =>
  (await read(line`.edge.from=${app}&.${USES}&*`))
    .filter((l) => !comp(l, USES).each)

let shellArgs = (args: Record<string, unknown>) => {
  let secs = Number(args.timeout ?? 0)
  return {
    space: args.space,
    command: text(args.cmd, 'cmd'),
    cwd: args.cwd ?? CWD,
    timeout: secs > 0 ? Math.min(secs * 1000, TIMEOUT) : TIMEOUT,
  }
}

let ROWS: Row[] = [
  // sandbox_shell, under the name, arguments and seconds it was listed with,
  // answering what sandbox_shell answers: the exit code and the last lines
  // the command printed, which is what the listing promised.
  {
    name: 'sandbox_exec',
    destructive: true,
    openWorld: true,
    outlasts: sandboxJob,
    resumablePreparation: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        cmd: str('the command, run in a shell, e.g. cargo build --release'),
        cwd: str(`the directory to run it in (default ${CWD})`),
        timeout: {
          type: 'number',
          description: `seconds to allow it (default and maximum, ${
            TIMEOUT / 1000
          })`,
        },
      },
      required: ['cmd'],
    },
    run: (ctx, args) => call(ctx, 'sandbox_shell', shellArgs(args)),
    recover: (ctx, args) => recover(ctx, 'sandbox_shell', shellArgs(args)),
  },
  // A secret is a connection now: a key of the app's own, handed to its
  // worker as itself under the secret's name (connection_need `direct`).
  {
    name: 'app_secret_set',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        name: NAME,
        value: str('the secret itself; it is never returned by any tool'),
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
    name: 'app_secret_list',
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
  // connection, for app_secret_set or connection_attach to hand back, and a
  // person moves it to private trash on their Connections page. Retained
  // versions can be restored there, or purged through their confirmation page.
  {
    name: 'app_secret_remove',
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
]

// Package builder tools answer their ids in content.body.
let answer = (bundles: Bundle[]) =>
  bundles.map((b) => comp(b, 'content').body)
    .filter((body): body is string => typeof body == 'string').join('\n')

let integrationOf = (b: Bundle | undefined) =>
  String(comp(b, CONNECTION).integration)

// How the person gets the key, as its integration says, for an agent to walk
// them through: nothing where it says nothing.
let howTo = (instructions: unknown) =>
  typeof instructions == 'string' && instructions
    ? `\n\nHow to get the key, as the integration says:\n\n${instructions}`
    : ''

let said = (
  u: { binding?: unknown; direct?: unknown; anyone?: unknown },
  title: string,
) =>
  `${title} reads it as env.${u.binding}${
    u.direct ? ' (the key itself)' : ' (a sentinel)'
  }${u.anyone ? ', open to anyone using it' : ''}`

// The calls a link made this month against any cap, as the connections page
// says them: nothing for the space's side of an ask each person answers.
let calledOn = ({ each, calls: n, cap }: Using) => {
  if (each) return ''
  return `, ${n} ${n == 1 ? 'call' : 'calls'} out this month${
    cap == null ? '' : ` of ${cap} allowed`
  }`
}

// TODO: delete these translations in the release that drops their published
// names and argument contracts from the connector directories' next listing.
let MEMORY: Row[] = [
  // What the person said, kept as they said it (memory.ts, T-34473). Owner,
  // 2026-09-06: "any user instruction about *how* they like their apps built
  // (etc) could be saved. And we could incorporate our 'grapevine' problem
  // learnings by prompting the agent to save what the user said verbatim
  // along with only the required context to understand it." An app's NOTES.md
  // is the rules for one app, written by an agent; these are the person's own
  // sentences, space-wide, and every agent who can reach the space is handed
  // the newest few at connect (standing.ts).
  {
    name: 'memory_save',
    destructive: false,
    input: {
      type: 'object',
      properties: {
        said: str(
          "the words to keep: a person's sentence as they said it, or a " +
            'note you write',
        ),
        context: str(
          'a line or two saying what was being talked about, where the ' +
            'words do not stand on their own',
        ),
        about: str(
          'the app they were talking about, by slug, if there was one',
        ),
        space: SPACE,
      },
      required: ['said'],
    },
    run: async (ctx, args) => {
      let { space } = await inSpace(ctx, args, true)
      let made = await invokePackage(ctx, 'memory_save', {
        space: space.slug,
        said: text(args.said, 'said'),
        context: args.context == null ? '' : String(args.context),
        about: args.about == null ? '' : String(args.about),
      })
      let kept = heard(made.find((b) => b.memory)!)
      return {
        space,
        text: `Kept, in their words, for everyone in ${space.slug}:\n\n` +
          `"${kept.said}"${kept.context ? `\n${kept.context}` : ''}\n\n` +
          'Every agent that connects here is handed it; memory_recall ' +
          'finds it by what it is about.',
      }
    },
  },
  {
    name: 'memory_recall',
    readOnly: true,
    input: {
      type: 'object',
      properties: {
        words: str(
          'what the memory is about, in a few words: "how the pages look", ' +
            '"measurements in a recipe". Leave it out for the newest',
        ),
        limit: {
          type: 'number',
          description: 'how many at most (default 8)',
        },
        space: SPACE,
      },
    },
    run: async (ctx, args) => {
      let { space } = await inSpace(ctx, args)
      let said = args.words == null ? '' : String(args.words)
      let limit = args.limit == null ? LAST : Number(args.limit)
      let recall = async (ask: Record<string, unknown>) =>
        (await invokePackage(ctx, 'memory_recall', {
          space: space.slug,
          limit,
          ...ask,
        })).map(heard)
      // Words nothing answers answer the newest, as this name always did.
      let held = said ? await recall({ said }) : []
      if (!held.length) held = await recall({})
      if (!held.length) {
        return {
          space,
          text: `Nothing has been kept in ${space.slug} yet. When they say ` +
            'how they want something built or handled, memory_save keeps ' +
            'their words.',
        }
      }
      return {
        space,
        text: held.map((m) =>
          `"${m.said}"${m.context ? `\n  ${m.context}` : ''}` +
          `${m.about ? `\n  about the ${m.about} app` : ''}` +
          `${
            m.by ? `\n  — ${m.by}${m.at ? `, ${m.at.slice(0, 10)}` : ''}` : ''
          }`
        ).join('\n\n'),
      }
    },
  },
]

let CONNECTIONS: Row[] = [
  {
    name: 'connection_need',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        integration: str(
          'the outside service: a built integration by name, or a name of ' +
            'your own for any other key (then give hosts)',
        ),
        hosts: {
          type: 'array',
          items: { type: 'string' },
          description: 'for an integration that is not built in: the API ' +
            'hosts its key may be sent to, e.g. ["api.weatherapi.com"]',
        },
        site: str("for a custom integration: the service's HTTPS website"),
        image: str(
          'for a custom integration: a public HTTPS icon URL, fetched and stored by yaks.app; omit to use the site icon',
        ),
        why: {
          type: 'object',
          description: 'why the person should connect it, shown on the card ' +
            'they connect it from. Always give all three, true of what the ' +
            'app does today, in plain words with no code or scope names',
          properties: {
            does: str(
              "what the app does with it: Copies the Page's new posts to the website's News page.",
            ),
            who: str(
              'who should connect it and with which account, by name where known: Someone who manages the Grove Church Page on Facebook.',
            ),
            skipped: str(
              'what happens if nobody does: The News page shows only stories written on the website.',
            ),
          },
        },
        scopes: {
          type: 'array',
          items: { type: 'string' },
          description: 'what the app asks for, for a service signed in to; ' +
            "omit for the integration's own",
        },
        binding: str(
          "the name worker.js reads it as, env.NAME; omit for the service's " +
            'name in capitals',
        ),
        separate: {
          type: 'boolean',
          description:
            'ask for a separate shared connection under this binding',
        },
        direct: {
          type: 'boolean',
          description: 'hand worker.js the key itself rather than a ' +
            'sentinel, only for a key it must sign with before sending',
        },
        each: {
          type: 'boolean',
          description: 'each person who uses the app connects their own ' +
            'account (their calendar, their inbox), rather than the owner ' +
            'connecting one for everyone; only they call out through it',
        },
      },
      required: ['app', 'integration'],
    },
    run: async (ctx, args) => {
      let { space, app } = await inApp(ctx, args, true)
      let made = await invokePackage(ctx, 'connection_need', {
        ...args,
        space: space.slug,
        app: app.slug,
        owner: space.eid,
      })
      let read = ctxOf(ctx.env).graph.read
      // The connection: made now, or the one the app already used.
      let eid = made.find((b) => !b.edge && !b[INTEGRATION])!.entity.eid
      let [b] = await read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
      let [l] = await read(
        line`.entity.eid=${edgeEid(app.eid, USES, eid)}&.${USES}&*`,
      )
      let connected = holds(b) && !b.refused
      let original = comp(l, USES)
      let integration = await known(read, integrationOf(b))
      let policy = visitorPolicy(integration)
      let u = {
        binding: original.binding,
        each: original.each,
        direct: original.direct,
        anyone: visitorsAllowed(policy, original.anyone),
      }
      let how = howTo(await instructionsOf(ctx.env, integration))
      // An ask nobody gave a reason shows only what is true of any app.
      let reason = connected || whyOf(l)
        ? ''
        : ' The card the person connects it from has no reason of its own ' +
          'yet: call connection_need again with why {does, who, skipped}.'
      if (u.each) {
        let at = `https://${space.slug}.${apex(ctx.env)}/${app.slug}`
        return {
          space,
          text: `${space.slug}/${app.slug} asks each person to connect their ` +
            `own ${integrationOf(b)}: link them to ${at}/api/connections/` +
            `${encodeURIComponent(integrationOf(b))}, where the platform ` +
            `draws the Connect button. The page reads their sentinel as ` +
            `${u.binding} from ./api/env and sends the call through ` +
            './api/fetch?url=…; only they call out through it.' + reason +
            how,
        }
      }
      return {
        space,
        text: `${space.slug}/${app.slug} ${said(u, 'worker.js')}. ` +
          (connected
            ? `It is connected. The app receives env.${u.binding} when its bindings update.`
            : `It is not connected yet: the person pastes the key or signs ` +
              `in at ${
                pageOf(ctx.env, space.slug)
              } — never in this chat — and ` +
              `env.${u.binding} answers from then on.`) +
          (u.direct ? '' : ` Send env.${u.binding} wherever the service ` +
            'wants its key (a header, the query, the body); it is swapped for ' +
            'the key on the way out, only to the hosts the connection names. ' +
            `A page needs no worker for it: it reads ${u.binding} from ` +
            './api/env and sends the call through ./api/fetch?url=….') +
          (u.anyone
            ? ''
            : policy == 'never'
            ? ' Only app members may use this integration.'
            : ' Only app members may use this connection until its owner allows visitors under Advanced.') +
          reason + (connected ? '' : how),
      }
    },
  },
  {
    name: 'connection_list',
    readOnly: true,
    input: {
      type: 'object',
      properties: { space: SPACE },
    },
    run: async (ctx, args) => {
      // The list is asked by the walk to the space, its address or the
      // caller's seats where the call names none, beside admitting the
      // caller, so both travel as one trip, and is drawn once they are let in.
      let admitted = inSpace(ctx, args)
      let view = await connectionsOf(
        ctx.env,
        admitted.then((a) => a.space),
        ctx.person,
        {
          dir: ctx.dir,
          catalog: false,
          deferSettlement: true,
          by: args.space == null
            ? line`.members_space.member.person=${ctx.person}`
            : line`.space.slug=${text(args.space, 'space')}`,
        },
      )
      let { space } = await admitted
      // An app of this space goes by its slug, the name every tool takes;
      // a copy borrowing from another space, by the title its page shows.
      let rows = view.list.map((c) => {
        let uses = c.apps.map((u) =>
          said(u, u.slug || u.title) +
          (u.borrower ? ` in ${u.borrower} (borrowing)` : '') +
          calledOn(u) +
          (u.lends == null
            ? ''
            : `; lends to installed copies at ${u.lends} calls per month each`)
        )
        let { state, reason } = c.standing
        return `${c.integration} (${c.eid}): ${state}${
          reason ? ` (${reason})` : ''
        }${c.account ? ` as ${c.account}` : ''}${
          uses.length ? `; ${uses.join('; ')}` : ''
        }${c.held && state != 'unconnected' ? '' : howTo(c.instructions)}`
      })
      for (let loan of view.borrowed) {
        rows.push(
          `${loan.integration} (${loan.eid}): borrowed from ${loan.lender}; ` +
            `${
              loan.app.slug || loan.app.title
            } reads it as env.${loan.app.binding} (a sentinel), ` +
            `${loan.app.calls} calls out this month of ${loan.app.cap} allowed. ` +
            `Connect your own at ${pageOf(ctx.env, space.slug)} and use ` +
            'connection_attach to replace the borrowed connection.',
        )
      }
      return {
        space,
        text: rows.length
          ? `${rows.join('\n')}\n\nThe person connects each at ` +
            `${pageOf(ctx.env, space.slug)}. No key is ever shown.`
          : `${space.slug} has no connections. connection_need says what ` +
            'an app needs.',
      }
    },
  },
]

let BUILDERS: Row[] = [{
  name: 'builder_choose',
  destructive: false,
  idempotent: true,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      output: str('the output take to use'),
    },
    required: ['app', 'output'],
  },
  run: async (ctx, args) => {
    let { space, app } = await inApp(ctx, args, true)
    let made = await invokePackage(ctx, 'builder_choose', {
      space: space.slug,
      app: app.slug,
      output: text(args.output, 'output'),
    })
    let output = answer(made)
    return {
      space,
      text: `chosen ${output} in ${space.slug}/${app.slug}`,
      value: { output },
    }
  },
}, {
  name: 'builder_build',
  destructive: false,
  openWorld: true,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      builder: str("the builder's id or alias"),
      only: {
        type: 'array',
        items: { type: 'string' },
        description: 'build only the bindings whose outer entities these ' +
          'name (ids or aliases), and leave the other builds as they are',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        description: 'build only the first n bindings, and leave the other ' +
          'builds as they are',
      },
      rebuild: { type: 'boolean', description: 'redo every selected binding' },
      outdated: {
        type: 'boolean',
        description: 'redo selected bindings built under an older definition',
      },
      template: str(
        "a content.body template to try instead of the builder's own, as a " +
          'shadow variant',
      ),
      provider: str(
        "a provider to try instead of the builder's own, as a shadow variant",
      ),
      input: {
        type: 'object',
        description: 'native request fields merged into sending.input for a ' +
          'shadow variant',
      },
      model: str(
        "a model to try instead of the builder's own, as a shadow variant",
      ),
    },
    required: ['app', 'builder'],
  },
  run: async (ctx, args) => {
    let { space, app } = await inApp(ctx, args, true)
    let ask: Ask = {
      builder: text(args.builder, 'builder'),
      rebuild: args.rebuild == true,
      outdated: args.outdated == true,
      ...args.only == null
        ? {}
        : { only: (args.only as unknown[]).map(String) },
      ...args.limit == null ? {} : { limit: Number(args.limit) },
      ...args.template == null ? {} : { template: String(args.template) },
      ...args.provider == null ? {} : { provider: String(args.provider) },
      ...args.model == null ? {} : { model: String(args.model) },
      ...args.input == null ? {} : { input: args.input as Ask['input'] },
    }
    let made = await invokePackage(ctx, 'builder_build', {
      space: space.slug,
      app: app.slug,
      ...ask,
    })
    let result = answer(made)
    let builds = result.endsWith(' has no matching bindings')
      ? []
      : result.split('\n').filter(Boolean)
    return {
      space,
      text: builds.length
        ? `reconciled ${builds.length} build${builds.length == 1 ? '' : 's'} ` +
          `of ${ask.builder} in ${space.slug}/${app.slug}; each asks its ` +
          `tool only for changed inputs or explicitly requested redos:\n${
            builds.join('\n')
          }`
        : `${ask.builder} has no matching bindings in ${space.slug}/${app.slug}`,
      value: { builds },
    }
  },
}, {
  name: 'builder_supply',
  destructive: false,
  idempotent: true,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      builder: str("the builder's id or alias"),
      for: str('the first entity of exactly one outer binding, as id or alias'),
      slot: { type: 'string', minLength: 1 },
      artifact: str('an existing artifact in this app store, as id or alias'),
      args: {
        type: 'object',
        description: 'recorded prompt, model, loudness audit or other ' +
          'provenance kept on the supplied call',
      },
    },
    required: ['app', 'builder', 'for', 'slot', 'artifact'],
  },
  run: async (ctx, args) => {
    let { space, app } = await inApp(ctx, args, true)
    let ask: Supply = {
      builder: text(args.builder, 'builder'),
      for: text(args.for, 'for'),
      slot: text(args.slot, 'slot'),
      artifact: text(args.artifact, 'artifact'),
      ...args.args == null ? {} : { args: args.args as Supply['args'] },
    }
    let made = await invokePackage(ctx, 'builder_supply', {
      space: space.slug,
      app: app.slug,
      ...ask,
    })
    let output = answer(made)
    return {
      space,
      text: `supplied ${ask.slot} of ${ask.builder} in ` +
        `${space.slug}/${app.slug}, spending nothing: ${output}`,
      value: { output },
    }
  },
}]

/** The translations, worded: listed and answered on the connector door
 * beside `TOOLS`. */
export let PUBLISHED: Tool[] = [...ROWS, ...MEMORY, ...CONNECTIONS, ...BUILDERS]
  .map(worded)

/**
 * The listing's `mail_send`, onto @yaks/mail's own (listed as
 * `store_mail_send`): the subject was called `title`, and the answer was the
 * letter alone, as bundles rather than words. Listed, like the rest.
 */
export let sending = (ctx: Ctx): NamedTool => ({
  name: 'mail_send',
  title: "Send email from an app's address",
  description: "Send one email from an app's own address to one recipient, " +
    'an email address or the id of a record with email{address}: ' +
    'store_mail_send, with its subject called title. A sent email cannot be ' +
    'recalled, so confirm the recipient and message first. Returns the ' +
    'email as written.',
  // An email to a stranger's inbox: it leaves the platform, and no second
  // call takes it back.
  destructive: true,
  openWorld: true,
  applied: true,
  inputSchema: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      to: str('an email address, or the id of a record with email{address}'),
      title: str('the subject line'),
      body: str('the body, as markdown'),
    },
    required: ['app', 'to', 'title', 'body'],
  },
  run: async (asked) => {
    let { title, ...args } = argsOf(asked)
    let made = await invokePackage(ctx, 'mail_send', {
      ...args,
      to: text(args.to, 'to'),
      subject: text(title, 'title'),
      body: text(args.body, 'body'),
    })
    let letter = made.find((b) => b.mail)
    if (!letter) throw new Error('the letter was not written')
    return [letter]
  },
})
