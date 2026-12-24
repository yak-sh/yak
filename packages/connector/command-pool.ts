// A caller lists and runs commands through its own app and source reach.
// Hosts supply admission and effects; how names resolve and what the caller
// learns are the same in the connector and the app's own command pool.
import { addressed } from '@yaks/connections'
import type { Comp } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import {
  mayCall,
  schemaOf,
  type ToolDef,
  type Tools,
} from '@yaks/tools/declared'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import type { Image } from '@yaks/tools/value'
import { legacyOptions } from '@yaks/vocab/tools'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Host, spaceHost } from '@yaks/platform/host'
import { closestApps } from '@yaks/platform/names'
import { PLATFORM, toolAt } from '@yaks/platform/tool-by-name'

/** One app, as a command names it: `recipes`, or `yourname/recipes` where two
 * spaces spell one slug. */
export let at = (space: Space, app: App): string => `${space.slug}/${app.slug}`

// The apps a call means: all the caller can reach, or the one it named —
// `recipes`, or `yourname/recipes` where two spaces spell one slug.
export let picked = <R extends { space: Space; app: App }>(
  all: R[],
  said: string,
): R[] => {
  if (!said) return all
  let [one, two] = said.split('/')
  return all.filter((r) =>
    two ? r.space.slug == one && r.app.slug == two : r.app.slug == one
  )
}

/** One app as a caller's commands reach it: who they are in it and what it
 * declares for them. A `customer` holds no seat or grant there, and is offered
 * only what the app opens to them. */
export type Offering = {
  space: Space
  app: App
  who: Who
  tools: Tools
  guest?: boolean
  customer?: boolean
}

/** A command answer before the host appends news from its space. */
export type CommandAnswer = {
  text: string
  value?: Comp
  heard?: true
  images?: Image[]
  space?: Space
}

/** What the command pool reaches with a particular caller's credential. */
type AppPlace = { space: Space; app: App }

export type CommandReach<A extends AppPlace = AppPlace> = {
  host: Host
  /** App code uses the pool for its connected sources only. */
  externalOnly: boolean
  apps: () => Promise<A[]>
  seated: (apps: A[]) => Promise<Offering[]>
  customers: (at: string, seated: Offering[]) => Promise<Offering[]>
  outside: (at: string) => Promise<Command[]>
  source: (
    at: string,
  ) => ((name: string, args: Comp) => Promise<CommandAnswer>) | undefined
  invoke: (
    one: Offering & { tool: ToolDef },
    name: string,
    args: Comp,
  ) => Promise<CommandAnswer>
  ahead: (space: Space, who: Who) => void
}

/** The whole machine listing, with a named app's entry when one is requested. */
export type Listing = {
  commands: Command[]
  uses: { at: string; names: string[] }[]
  named?: { space: Space; app: App }
  heard?: boolean
}

// What there is instead, when a caller asks for a command nobody has: every
// app they reach and what it offers, so the next call is the right one rather
// than another guess. An app declaring nothing is left out — naming it would
// only say where not to look.
let offered = (mine: Offering[]) => {
  let said: string[] = []
  for (let { space, app, who, tools } of mine) {
    let names = Object.entries(tools)
      .filter(([, tool]) =>
        tool.discoverable !== false &&
        mayCall(tool.floor, who.person, who.role)
      ).map(([name]) => name)
    if (names.length) said.push(`${at(space, app)}: ${names.join(', ')}`)
  }
  return said
}

// A view a tool declares (T-32687): a page in the app's own files, offered
// at this door as a `ui://` resource the host renders the answer in. The
// address is the app's own, with the scheme swapped — `ui://<space>/<app>/
// <file>` — so a host that read the resource and a host that read the tool
// name the same thing without either knowing the other.
export let viewUri = (space: Space, app: App, file: string): string =>
  `ui://${space.slug}/${app.slug}/${file}`

// A hosted command declares its actual effect after `command` resolves it.
let readsOnly = (tool: ToolDef) => tool.query != null || tool.readOnly === true

/**
 * One command, run. `said` names the app where the caller named one, and is ''
 * where they left it out — which works whenever one app of theirs declares the
 * command, and says which apps do where several are.
 *
 * A name nobody has is a sentence saying what there IS, never an empty answer:
 * the command list is a person's own and a model cannot have memorized it.
 */
export let runCommand = async <A extends AppPlace>(
  reach: CommandReach<A>,
  said: string,
  name: string,
  args: Record<string, unknown>,
): Promise<CommandAnswer> => {
  let source = reach.source(said)
  if (source) return source(name, args)
  if (reach.externalOnly) {
    throw refuse(
      'arguments',
      'at names a source, mcp:, service: or connection:; leave it out for this app’s own commands',
    )
  }
  // The connector serves these as the tool's own call before `command` runs
  // (tool-by-name.ts); a caller with no cached list has the tool itself.
  if (toolAt(said) != null) {
    throw refuse(
      'arguments',
      said == PLATFORM
        ? `call ${name} itself here: it is one of your tools`
        : `app is "${PLATFORM}", with the tool in name and its arguments in args`,
    )
  }
  let all = await reach.apps()
  let seated = await reach.seated(picked(all, said))
  let declaring = (of: Offering[]) =>
    of.flatMap((o) =>
      Object.hasOwn(o.tools, name) ? [{ ...o, tool: o.tools[name] }] : []
    )
  // Their own apps first; the ones they are a customer of where none of
  // theirs has the command, or the name is none of theirs.
  let found = declaring(seated)
  let theirs = !found.length && (!said || !seated.length)
    ? await reach.customers(said, seated)
    : []
  // An app they are only a customer of takes their arguments where they name it.
  if (said) found.push(...declaring(theirs))
  let mine = [...seated, ...theirs]
  if (said && !mine.length) {
    throw new CallError(
      'missing',
      refusalWords(
        'Command target not found. Call ',
        commandRef('app_list', {}),
        ' and use the app’s space and slug.',
      ),
      refusalWords(
        `no app ${said}. `,
        commandRef('app_list', {}),
        ' lists your apps.',
        ...(all.length
          ? [closestApps(said, all.map((r) => at(r.space, r.app)))]
          : [' You have no apps yet. ', commandRef('app_new'), ' makes one.']),
      ),
    )
  }
  if (found.length > 1) {
    throw refuse(
      'arguments',
      `${name} is a command of ${
        found.map((f) => at(f.space, f.app)).join(' and ')
      } — say which app`,
    )
  }
  if (!found.length) {
    let there = offered(mine)
    throw refuse(
      'missing',
      `no command ${name}${said ? ` in ${said}` : ''} — ${
        there.length
          ? `your apps offer ${there.join('; ')}`
          : 'no app you can reach declares one'
      }. commands lists them with their arguments. A yaks.app tool missing ` +
        `from your tool list runs with app "${PLATFORM}".`,
    )
  }
  let { space, app, who, guest, customer, tool } = found[0]
  let lookup = readsOnly(tool)
  // Start the optional reply's tracker read beside the app's work, as the
  // other writing tools do. `answered` still rechecks the seat before using
  // it. Administrative reach can supply a role without a seat.
  if (
    !lookup && !guest && !customer && mayCall(tool.floor, who.person, who.role)
  ) reach.ahead(space, who)
  let answer = await reach.invoke(found[0], name, args).catch((e) => {
    throw e instanceof CallError && e.code == 'arguments'
      ? retried(e, name, at(space, app), tool, args)
      : e
  })
  return {
    ...answer,
    // A customer's answer is the app's words, not their own.
    ...customer ? { heard: true as const } : {},
    // The space on an answer is for the news rider, which reads and marks
    // unseen errors. A declared lookup must leave that news untouched, and a
    // customer is owed none of it.
    ...!lookup && !customer ? { space } : {},
  }
}

// An argument refusal ended with the call that works: what was sent, each
// required argument it lacks held by a placeholder, inside `args`.
let retried = (
  e: CallError,
  name: string,
  app: string,
  tool: ToolDef,
  sent: Record<string, unknown>,
) => {
  let lacked = (tool.required ?? []).filter((arg) => sent[arg] == null)
  if (!lacked.length) return e
  let args = {
    ...sent,
    ...Object.fromEntries(lacked.map((arg) => [arg, `<${arg}>`])),
  }
  let said = new CallError(
    e.code,
    e.summary,
    `${e.detail ? `${e.detail} ` : ''}Call command with ${
      JSON.stringify({ name, app, args })
    }.`,
  )
  said.ask = e.ask
  return said
}

/** One command, as `commands` says it. */
export type Command = {
  /** where it is, as `command` takes it: `yourname/recipes` */
  at: string
  name: string
  title: string
  description: string
  readOnly: boolean
  /** its arguments, as JSON Schema — what `command` fills `args` with */
  input: unknown
  /** command-line grammar, only where the app explicitly declared it */
  positional?: ToolDef['positional']
  /** Spelling kept for previously published readers. */
  options?: ReturnType<typeof legacyOptions>
  /** the page a host draws its answer in, where it named one */
  view?: string
}

/**
 * Every command the caller can reach, or the ones of the one app they named.
 *
 * A command's own name is its whole name — `add_recipe`, not
 * `recipes__add_recipe` — because the app is said beside it rather than
 * spliced into it, and nothing here has to be a host-safe MCP tool name any
 * more. Its description carries the app's title and address: a slug is not
 * what the person called it, and a model choosing between commands reads the
 * words. Two apps may spell one command; both are listed, and `command` asks
 * which when it is called with neither named.
 */
export let commandListing = async <A extends AppPlace>(
  reach: CommandReach<A>,
  said = '',
): Promise<Listing> => {
  if (reach.externalOnly || addressed(said)) {
    return { commands: await reach.outside(said), uses: [] }
  }
  let out = said ? [] : await reach.outside('')
  let seated = await reach.seated(picked(await reach.apps(), said))
  let theirs = !said || !seated.length
    ? await reach.customers(said, seated)
    : []
  let named = said && seated.length == 1 ? seated[0] : undefined
  let heard = !!named?.app.installed || theirs.length > 0
  let uses = said ? [] : theirs.map(({ space, app, tools }) => ({
    at: at(space, app),
    names: Object.entries(tools)
      .filter(([, tool]) => tool.discoverable !== false)
      .map(([name]) => name),
  }))
  for (
    let { space, app, who, tools } of said ? [...seated, ...theirs] : seated
  ) {
    for (let [name, tool] of Object.entries(tools)) {
      if (
        tool.discoverable === false ||
        !mayCall(tool.floor, who.person, who.role)
      ) continue
      heard ||= !!app.installed
      let input = schemaOf(tool, { short: true })
      let options = legacyOptions({
        positional: tool.positional,
        inputSchema: input,
      })
      out.push({
        at: at(space, app),
        name,
        title: `${app.title || app.slug}: ${name}`,
        description: `${tool.description} — ${app.title || app.slug}, an app ` +
          `at ${spaceHost(reach.host, space.slug)}/${app.slug}/`,
        // The declaration says which it is: a `query` tool is a filter line
        // and reads, an `apply` tool is a template and writes. Nothing an app
        // writes here leaves the platform, so none of them is open-world, and
        // a template carrying nulls can drop a component — so a writer takes
        // the destructive default rather than a promise this side cannot keep.
        readOnly: readsOnly(tool),
        input,
        ...(Object.keys(options).length ? { options } : {}),
        ...(tool.positional ? { positional: tool.positional } : {}),
        // The page this command's answer draws itself in, where it named one
        // (T-32687). It is still a `ui://` resource of this door's — the
        // resource list is a caller's own and no directory snapshots it — so
        // what moved is only who names it: `command` carries the uri on its
        // answer rather than a per-app tool carrying it in the tool list.
        ...(tool.view ? { view: viewUri(space, app, tool.view) } : {}),
      })
    }
  }
  return { commands: out, uses, named, heard }
}
