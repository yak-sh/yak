// Running one of an app's commands (./app-commands.ts) for a caller, whatever
// reaches the store and the app's worker: yaks.app's page door, its connector
// and its stores each lend the acts, and the answer is the same words and
// value for all of them.
import { invoke, mayCall, type ToolDef, type Tools } from '@yaks/tools/declared'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { display } from '@yaks/tools/display'
import { legacyOptions } from '@yaks/vocab/tools'
import { unlisted } from '@yaks/graph/trash'
import type { Actor, Bundle } from '@yaks/graph'

/** Who runs a command: the person, their role in the app, and whether the
 * app's access lets them in at all (`reads`, default yes). A caller the app's
 * access keeps out still runs a `floor: "person"` command: the app opened that
 * one to anyone signed in, as a shop's checkout is open to people who are not
 * its staff. */
export type Caller = {
  person: string | null
  role: string | null
  reads?: boolean
}

/** Whether `who` may run `tool`: its floor, and the app's access for every
 * command that does not open itself to anyone signed in.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * let open = { floor: 'person' } as const, members = {}
 * assert(admits(open, { person: 'p', role: null, reads: false }))
 * assert(!admits(members, { person: 'p', role: null, reads: false }))
 * assert(!admits(open, { person: null, role: null, reads: true }))
 * ```
 */
export let admits = (tool: Pick<ToolDef, 'floor'>, who: Caller): boolean =>
  mayCall(tool.floor, who.person, who.role) &&
  (who.reads !== false || tool.floor == 'person')

/** Who an app's command runs as: the person the door vouched for (`vouched`),
 * else the author stamped on the call, else the app itself, but only for a
 * call nobody wrote, as a schedule's is. A model acts for the author of the
 * turn's `input`, nobody included, so a signed-out turn's commands run as
 * nobody, from a browser or not.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(runsAs('app', { by: 'ada' }, null, true), 'ada')
 * assertEquals(runsAs('app', {}, null, false), 'app')
 * ```
 */
export let runsAs = (
  app: string,
  actor: Actor | null | undefined,
  vouched: string | null | undefined,
  input: boolean,
): string | null => vouched ?? actor?.by ?? (input || actor?.via ? null : app)

/** A command's answer: what is said, and the value beside it. It is `heard`
 * unless its words are only the receipt of a write: the rows a query shows
 * and a worker's words are whoever wrote them, which a caller that narrows
 * what it does after reading outsiders' words hears as theirs. */
export type Reply = {
  text: string
  value: Record<string, unknown>
  /** A worker's answer read as JSON, where it answered JSON: what a call run
   * in the store answers as its value, so a builder can name a worker command
   * as its tool (D-467). */
  json?: unknown
  heard?: true
}

/** What a command reaches through its caller: the store's writes and reads,
 * and the app's worker where its host has one. */
export type Acts = {
  apply: (
    mutation: { entities: Bundle[] },
  ) => Promise<{
    entities: string[]
    aliases: Record<string, string>
    /** deleted rows `entities` leaves out, the caller not one to read them */
    unread?: number
  }>
  query: (line: string) => Promise<unknown>
  worker?: (path: string, args: Record<string, unknown>) => Promise<Reply>
  /** A file the caller hands the app, kept among the app's uploads as the
   * caller, where its host has files to hand: a space's Operator attachment. */
  file?: (given: Given) => Promise<Handed>
}

/** A file argument as a caller names it: an Operator attachment's id, and the
 * name to keep it under where it says one. */
export type Given = { attachment: string; name?: string }

/** A file as the app is handed it: its upload's address, as `POST
 * ./api/blob` answers it, and what it is. */
export type Handed = {
  url: string
  sha: string
  name: string
  type: string
  size: number
}

let givenOf = (v: unknown, k: string): Given => {
  let o = typeof v == 'string'
    ? { attachment: v }
    : v && typeof v == 'object' && !Array.isArray(v)
    ? v as Record<string, unknown>
    : {}
  let id = typeof o.attachment == 'string'
    ? o.attachment.replace(/^attachment\s+/, '').trim()
    : ''
  if (!/^[0-9a-f]{64}$/.test(id)) {
    throw new CallError(
      'arguments',
      refusalWords(
        `${k} is a file: an attachment id, as a conversation or `,
        commandRef('browser_act'),
        `'s ` +
          'download names it, or {attachment, name}',
      ),
    )
  }
  let name = typeof o.name == 'string' ? o.name.trim() : ''
  return { attachment: id, ...name ? { name } : {} }
}

/** The arguments with each file argument (`"format": "file"`) handed to the
 * app: an attachment the caller names becomes the app's upload, said as its
 * address where the argument is a string and whole otherwise.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let sha = 'a'.repeat(64)
 * let tool = { description: 'File a receipt', worker: '/receipts',
 *   input: { pdf: { type: 'object', format: 'file' },
 *            at: { type: 'string', format: 'file' } } }
 * let file = ({ attachment, name }: { attachment: string; name?: string }) =>
 *   Promise.resolve({ url: `./api/blob/${attachment}`, sha: attachment,
 *     name: name ?? 'file', type: 'application/pdf', size: 3 })
 * equal(
 *   await handedFiles(tool, { pdf: { attachment: sha, name: 'r.pdf' },
 *     at: `attachment ${sha}` }, { file }),
 *   { pdf: { url: `./api/blob/${sha}`, sha, name: 'r.pdf',
 *            type: 'application/pdf', size: 3 },
 *     at: `./api/blob/${sha}` },
 * )
 * ``` */
export let handedFiles = async (
  tool: Pick<ToolDef, 'input'>,
  args: Record<string, unknown>,
  door: Pick<Acts, 'file'>,
): Promise<Record<string, unknown>> => {
  let files = Object.entries(tool.input).filter(([k, arg]) =>
    arg.format == 'file' && args[k] != null
  )
  if (!files.length) return args
  if (!door.file) {
    throw new CallError('arguments', 'Files cannot be handed to an app here.')
  }
  let out = { ...args }
  for (let [k, arg] of files) {
    let handed = await door.file(givenOf(args[k], k))
    out[k] = arg.type == 'string' ? handed.url : handed
  }
  return out
}

/** Keep the worker's bytes for clients and show JSON as readable fields. */
export let workerReply = async (
  res: Response,
  name: string,
  at: string,
): Promise<Reply> => {
  let answer = await res.text()
  let mime = res.headers.get('content-type')?.split(';')[0].trim()
    .toLowerCase()
  let json = (mime == 'application/json' || mime?.endsWith('+json')) &&
      answer
    ? { json: JSON.parse(answer) }
    : null
  return {
    text: json
      ? `${name}: answered in ${at}\n\n${display(json.json)}`
      : `${name}: ${answer || 'done'} in ${at}`,
    value: { answer },
    ...json,
  }
}

// A row as a command answers it: the entity's id, its kind and its
// components. The store's read also carries its own bookkeeping, the
// archetype the entity's tables are filed under and the `$` keys (a body's
// read token, `$was`), and none of it is the row's data. A model reads every
// field it is handed as data, and may copy it into its next write.
let said = (row: unknown): unknown => {
  if (!row || typeof row != 'object' || Array.isArray(row)) return row
  let out = Object.fromEntries(
    Object.entries(row).filter(([k]) => !k.startsWith('$')),
  )
  let entity = out.entity as Record<string, unknown> | undefined
  if (entity && 'archetype' in entity) {
    let { archetype: _, ...rest } = entity
    out.entity = rest
  }
  return out
}

/** A command as a page is shown it: the fields it needs to present and fill
 * one. */
export type Listed =
  & Pick<ToolDef, 'description' | 'input' | 'required' | 'positional' | 'model'>
  & { options?: ReturnType<typeof legacyOptions> }

/** The commands `who` can discover, as a page is shown them. */
export let listed = (tools: Tools, who: Caller): Record<string, Listed> =>
  Object.fromEntries(
    Object.entries(tools)
      .filter(([, tool]) => tool.discoverable !== false && admits(tool, who))
      .map(([name, tool]) => {
        let options = legacyOptions({
          positional: tool.positional,
          inputSchema: { properties: tool.input },
        })
        return [name, {
          description: tool.description,
          input: tool.input,
          required: tool.required,
          ...(tool.positional ? { positional: tool.positional } : {}),
          ...(Object.keys(options).length ? { options } : {}),
          model: tool.model,
        }]
      }),
  )

/** Invoke a command through its caller's acts, with one authorization and
 * answer shape whether its graph is local or hosted. `at` is the app's
 * address, which the answer names. */
export let commandReply = async (
  at: string,
  who: Caller,
  name: string,
  tool: ToolDef,
  args: Record<string, unknown>,
  door: Acts,
): Promise<Reply> => {
  if (!admits(tool, who)) {
    throw new CallError(
      'access',
      mayCall(tool.floor, who.person, who.role)
        ? `${name} is for people this app lets in`
        : `${name} requires the app ${tool.floor}`,
    )
  }
  let sent = await named(name, at, () => handedFiles(tool, args, door))
  return await named(name, at, () =>
    invoke<Reply>(tool, sent, {
      worker: async (path, args) => {
        if (!door.worker) throw new Error('app worker is unavailable')
        return { ...await door.worker(path, args), heard: true }
      },
      query: async (line) => {
        let read = await door.query(line)
        let rows = Array.isArray(read) ? read.map(said) : read
        let n = Array.isArray(rows) ? rows.length : 1
        return {
          text: `${name}: ${
            Array.isArray(rows) ? `${n} ${n == 1 ? 'row' : 'rows'}` : 'answered'
          } in ${at}\n\n${display(rows)}`,
          value: { rows },
          heard: true,
        }
      },
      apply: async (bundles) => {
        let { entities, aliases, unread } = await door.apply({
          entities: bundles,
        })
        // Each entity written, by the alias it was minted under where it had
        // one: the words carry what the data does.
        let named = new Set(Object.values(aliases))
        let said = [
          ...Object.entries(aliases).map(([alias, eid]) => `${alias}=${eid}`),
          ...entities.filter((eid) => !named.has(eid)),
        ]
        return {
          text: `${name}: wrote ${entities.length} ${
            entities.length == 1 ? 'entity' : 'entities'
          } in ${at}${said.length ? `: ${said.join(', ')}` : ''}${
            unread ? `\n${unlisted(unread)}` : ''
          }`,
          value: { entities, aliases, ...unread && { unread } },
        }
      },
    }))
}

// A refusal of what a command was sent says which command and where: a
// caller running several reads "title is required" as about none of them.
// What the command said is kept as its cause, for a door that is the app's
// own.
let named = async <T>(
  name: string,
  at: string,
  run: () => T | Promise<T>,
) => {
  try {
    return await run()
  } catch (e) {
    if (!(e instanceof CallError) || e.code != 'arguments') throw e
    let said = new CallError(e.code, `${name} in ${at}: ${e.summary}`, e.detail)
    said.ask = e.ask
    said.cause = e
    throw said
  }
}
