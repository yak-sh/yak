// Judges a recorded app command in its own graph and runs its graph acts as
// that caller. A model turn can take the judged caller away to run a worker
// command outside the store.
import type { Actor, Bundle, Comp, Graph, NamedTool } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { signed } from '@yaks/graph/provenance'
import { readDeletions } from '@yaks/graph/trash'
import { Denied, type Level, mode, policy, reads } from '@yaks/member'
import { appReader, type Vouch } from '@yaks/member/app-authority'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { instrumentActor } from '@yaks/platform/instrument'
import { APP_ROLES } from '@yaks/platform/names'
import type { Line } from '@yaks/query'
import { sessionPackage, sessionStep } from '@yaks/session/lens'
import type { Judged } from '@yaks/session/turn-door'
import { minted } from '@yaks/store/page-wire'
import { commands, type ToolDef, type Tools } from '@yaks/tools/declared'
import { admits, commandReply, runsAs } from './app-command.ts'
import type { AppCommands } from './app-command-run.ts'
import { commandAnswer } from './store-commands.ts'

type AppAt = { space: Space; app: App }

type Directory = {
  appAt: (eid: string) => Promise<AppAt | null>
  standing: (
    space: Space,
    app: App,
    person: string,
    enough: (role: Level | null) => boolean,
  ) => Promise<{ role: Level | null; roles?: string[] }>
}

/** The app, authority and worker a host lends its graph's commands. */
export type GraphCommandHost = {
  app: () => string | null
  name: () => string
  directory: () => Directory | null
  context: () => AppAt | undefined
  ignore: (row: Bundle) => boolean
  authority: (actor: Actor | null) => Vouch | undefined
  learn: (req: Request) => Promise<unknown>
  vouchOf: (req: Request) => Vouch
  vouch: (value: Vouch) => void
  commandAt: (
    ...args: Tail<Parameters<AppCommands<unknown>['commandAt']>>
  ) => ReturnType<AppCommands<unknown>['commandAt']>
  used: () => void
  turn: () => Promise<void>
  /** whether the graph is a draft's branch, whose link holds the app's own
   * standing there: a call recorded through it runs as the app, and a model's
   * turn still runs as whoever asked it */
  draft?: boolean
}

type Tail<T> = T extends [unknown, ...infer Rest] ? Rest : never

type Judgment = {
  held: AppAt | null
  actor: Actor | null
  caller: Who
  appId: string
}

type CommandArgs = [
  g: Graph,
  name: string,
  def: ToolDef,
  call: Bundle,
  input?: Bundle,
]

/** Commands offered to the graph's tool runner or invoked by a model turn. */
export type GraphCommands = {
  offered: (g: Graph, declared: Tools) => NamedTool[]
  run: (...args: CommandArgs) => Promise<Bundle[]>
  turn: (...args: CommandArgs) => Promise<Judged<Who>>
}

/** App commands as judged and run by their graph. */
export let graphCommands = (host: GraphCommandHost): GraphCommands => {
  // Who a command's call speaks for and at what role, as this store judges it:
  // refused where they may not read the app.
  let judge = async (
    g: Graph,
    def: ToolDef,
    call: Bundle,
    input?: Bundle,
  ): Promise<Judgment> => {
    let appId = host.app()
    if (!appId) throw new Error('app store is unavailable')
    let directory = host.directory()
    let held = directory ? await directory.appAt(appId) : null
    if (
      directory && (!held || held.app.trashed || held.space.trashed)
    ) {
      throw new Error('app is unavailable')
    }
    let context = host.context()
    if (held && context) {
      held = {
        space: held.space,
        app: { ...context.app, policy: held.app.policy },
      }
    }
    let actor = instrumentActor(who(input ?? call))
    let signer = host.draft && !input && !actor?.by ? null : actor
    let person = runsAs(appId, signer, host.authority(signer)?.person, !!input)
    let local = policy(g.storage, { ignore: host.ignore })
    let access = held ? mode(held.app.access) : await local.modeOf(appId)
    let standing = person == appId
      ? { role: 'editor' as const }
      : person
      ? held && directory
        ? await directory.standing(
          held.space,
          held.app,
          person,
          (role) => reads(access, role) && admits(def, { person, role }),
        )
        : { role: await local.levelOf(person, appId) }
      : { role: null }
    let { role, roles } = standing
    if (held) {
      let req = new Request('http://store', {
        headers: {
          'x-yak-app': appId,
          'x-yak-access': held.app.access,
          ...(held.app.policy == null
            ? {}
            : { 'x-yak-policy': String(held.app.policy) }),
          ...(person && person != appId ? { 'x-yak-person': person } : {}),
          ...(role ? { 'x-yak-role': role } : {}),
          ...(roles ? { [APP_ROLES]: roles.join(',') } : {}),
        },
      })
      await host.learn(req)
      access = mode(req.headers.get('x-yak-access'))
      if (person != appId) {
        let standing = host.vouchOf(req)
        role = standing.level
        roles = standing.roles
      }
    }
    if (!reads(access, role)) {
      let denied = new Denied(person, appId, 'viewer', 'read')
      if (person) denied.message += ' (invite them, naming the app)'
      throw denied
    }
    if (person) {
      host.vouch({
        person,
        ...(actor?.by && actor.by != person ? { actor: actor.by } : {}),
        via: actor?.via ?? null,
        level: role,
        roles,
        title: null,
      })
    }
    let caller = {
      person,
      role,
      roles,
      ...(actor?.by && actor.by != person ? { actor: actor.by } : {}),
      ...(actor?.via ? { via: actor.via } : {}),
    }
    return { held, actor, caller, appId }
  }

  let run: GraphCommands['run'] = async (
    g: Graph,
    name: string,
    def: ToolDef,
    call: Bundle,
    input?: Bundle,
  ) => {
    let { held, actor, caller, appId } = await judge(g, def, call, input)
    let { person, role, roles } = caller
    // The kept command template is the writer's vocabulary, not
    // the current host's. Only old declarative apply commands need
    // the session bridge; worker replies and current templates
    // already write the current shape.
    let template = def.apply
    let legacyTemplate = (Array.isArray(template) ? template : [template])
      .some((row) => {
        let using = (row as Bundle | undefined)?.using as
          | Comp
          | undefined
        return !(row as Bundle | undefined)?.sending &&
          ['input', 'instructions', 'window', 'tools']
            .some((prop) => using?.[prop] !== undefined)
      })
    let releasedSession = held?.app.lenses?.[sessionPackage]
    let sessionVersion = template === undefined
      ? sessionStep
      : releasedSession ?? (legacyTemplate ? 0 : sessionStep)
    let acts = {
      // A command's own declared line, as @yaks/connector/app-command
      // hands it on.
      query: (asked: string) =>
        Promise.resolve(g.read(asked as Line, { person })),
      apply: async ({ entities }: { entities: Bundle[] }) => {
        let made = await g.apply(signed(
          sessionVersion < sessionStep
            ? entities.map((row) => ({
              ...row,
              $speaks: { [sessionPackage]: sessionVersion },
            }))
            : entities,
          {
            ...(actor?.by || person ? { by: actor?.by ?? person! } : {}),
            ...(actor?.via ? { via: actor.via } : {}),
          },
        ))
        // The command's answer names what its caller may read of what it
        // deleted; the app's own code reads all of it.
        let { rows, unread } = await readDeletions(
          g,
          made,
          person == appId ? { person, administrative: true } : appReader({
            person,
            via: actor?.via ?? null,
            level: role,
            roles,
            browsers: host.authority(actor)?.browsers,
            passes: host.authority(actor)?.passes,
          }),
        )
        return {
          entities: [...new Set(rows.map((b) => b.entity.eid))],
          aliases: minted(made),
          ...unread && { unread },
        }
      },
    }
    let answered = held
      ? await host.commandAt(
        held.space,
        held.app,
        caller,
        name,
        def,
        argsOf(call),
        acts,
        {
          call: call.entity.eid,
          at: String(
            (call.created as Comp | undefined)?.at ?? '',
          ),
          source: String(
            (call.call as Comp | undefined)?.source ??
              call.entity.eid,
          ),
          turn: host.turn,
        },
      )
      : await commandReply(
        host.name(),
        caller,
        name,
        def,
        argsOf(call),
        acts,
      )
    host.used()
    return commandAnswer(call, answered)
  }

  return {
    run,
    offered: (g, declared) =>
      commands(declared).map((tool) => ({
        ...tool,
        // Templates apply their own writes; a worker's answer is kept as the
        // tool's value for a builder that names the command as its tool.
        applied: declared[tool.name!].worker == null,
        run: (call: Bundle) => run(g, tool.name!, declared[tool.name!], call),
      })),
    turn: async (g, name, def, call, input) => {
      if (def.worker != null) {
        let { held, caller } = await judge(g, def, call, input)
        if (held) {
          host.used()
          return { caller }
        }
      }
      return { answer: await run(g, name, def, call, input) }
    },
  }
}
