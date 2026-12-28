// The subcommands a remote MCP server contributes: every tool `tools/list`
// names becomes a subcommand of the same name, with that tool's own input
// schema as its grammar and its own help page. This is what `yak` has always
// done; it is a separate module so that the account subcommands and the apps'
// commands can sit beside these in one list, all printed by one usage page.
//
// The tool list is fetched once and cached (store.ts), so it costs a round
// trip on a cold cache and nothing after that. What a tool result reports
// about that list on the way back is read here too — `printed` is the one
// place a tool's result becomes stdout, an exit code, and a cache that is
// still current.
//
// A result's answer is shown the way a local graph's is, through the views
// (./answer.ts): the reply carries the bundles the tool answered, and the
// server's vocabulary, asked for once, says what they are and which packages'
// views draw them. Only a reply with no bundles in it — a tool with an output
// schema of its own, a server that is not a graph — is printed as the text it
// came as.

import { Usage } from './args.ts'
import { uploads } from './files.ts'
import type { Bundle } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import type { Command, Ctx } from './run.ts'
import type { Drawn } from './answer.ts'
import { initialize, type Rpc } from './rpc.ts'
import { commandsIn, refusedBy } from './refusal.ts'
import { schemaOf } from './member.ts'
import {
  newsOf,
  type Result,
  rosterAfter,
  saidBy,
  versionIn,
} from './roster.ts'
import { cached, forget, remember, type Roster } from './store.ts'
import { declaredPairs, type Listed, type Schema, spelling } from './tool.ts'

/** The tool list for a host: the cached one, or an `initialize` handshake
 * followed by `tools/list` — always the latter when `fresh`. The protocol
 * version is negotiated on that same path and cached beside the list, and so
 * is the roster `version` an `about` answered just before it (roster.ts). */
export let rosterOf = async (
  host: string,
  ask: Rpc,
  state?: string,
  fresh = false,
  version?: string,
): Promise<Roster> => {
  let kept = fresh ? null : await cached(host, state)
  if (kept) return kept
  let hello = await initialize(ask)
  let listed = await ask('tools/list')
  let roster: Roster = {
    ...version ? { version } : {},
    protocol: String(hello.protocolVersion ?? ''),
    tools: (listed.tools ?? []) as Listed[],
    ...listed.nouns ? { nouns: listed.nouns as Record<string, string> } : {},
  }
  await remember(host, roster, state)
  return roster
}

// A reply's answer as entities: the bundles under `structuredContent.result`,
// which every tool whose answer is entities sends (@yaks/mcp `answerSchema`).
// A tool with an output schema of its own sends its value there instead.
let answered = (said: Result): Bundle[] | null => {
  let result = (said.structuredContent as { result?: unknown } | undefined)
    ?.result
  return Array.isArray(result) ? result : null
}

// The server's vocabulary in full: the index `graph_schema` answers with no
// arguments names every component, and asking for all of them by name returns
// each as declared — the letter its ids are printed with, and which kind wins
// the display. Asked once and kept beside the tool list, so it goes when the
// list does. A server that lists no `graph_schema` has none to give.
let vocabOf = async (c: Ctx, held?: Roster): Promise<VocabDoc | null> => {
  let roster = held ?? await rosterOf(c.host, c.ask, c.state)
  if (roster.vocab) return roster.vocab
  if (!roster.tools.some((t) => t.name == 'graph_schema')) return null
  let whole = await schemaOf(c.ask)
  if (!whole) return null
  await remember(c.host, { ...roster, vocab: whole }, c.state)
  return whole
}

type Drawing = {
  doc: VocabDoc
  ready: Promise<Awaited<ReturnType<typeof import('./reported.ts').reported>>>
}

type Prepare = (doc: VocabDoc) => Drawing['ready']
let prepare: Prepare = (doc) =>
  import('./reported.ts').then(({ reported }) => reported(doc))

// A cached vocabulary and a declared entity answer let independent, pure
// drawing preparation run beside the tool call. Its failure is reported only
// if that answer actually needs drawing; tool errors retain their own output.
let preparing = (
  c: Ctx,
  roster: Roster,
  t: Listed,
  load: Prepare,
): Drawing | undefined => {
  if (
    c.json || !roster.vocab ||
    t.outputSchema?.properties?.result?.type != 'array'
  ) return
  let doc = roster.vocab
  let ready = load(doc)
  void ready.catch(() => {})
  return { doc, ready }
}

/**
 * Show a tool's result, and the roster notice the server added beside it
 * (roster.ts). Returns the exit code. A caller holding no tool list passes
 * `null` — a staleness notice still drops the cache. `tool` is what the server
 * listed about the tool that decides how its answer is drawn (./answer.ts
 * `Drawn`).
 */
export let printed = async (
  c: Ctx,
  roster: Roster | null,
  name: string,
  said: Result,
  args: Record<string, unknown> = {},
  tool: Drawn = { readOnly: true },
  drawing?: Drawing,
): Promise<number> => {
  let { text, stale } = saidBy(said)
  // What this result reported about the tool list this client is holding
  // (roster.ts). A staleness notice alone is enough to drop the cache; a
  // caller holding no list has nothing of its own to keep fresh, and must not
  // throw away somebody else's. An `about` that did not confirm the list is
  // the moment to list again: the version it named is the one to stamp.
  let held = roster && rosterAfter(roster, name, said)
  let seen = name == 'about' ? versionIn(said) : undefined
  if (roster && !held && seen) {
    held = await rosterOf(c.host, c.ask, c.state, true, seen)
      .catch(() => null)
  }
  if ((roster || stale) && !held) await forget(c.host, c.state)
  if (stale) c.note(stale)
  if (said.isError) {
    let code = refusedBy(said)
    if (code && c.refused) {
      c.refused(text, code, commandsIn(said), (name) => {
        let t = roster?.tools.find((t) => t.name == name)
        return t && { name, ...spelling(t, declaredPairs(roster!.tools)) }
      })
    } else c.note(text || 'the tool erred and said nothing')
    return 1
  }
  if (c.json) {
    c.out(JSON.stringify(said.structuredContent ?? said, null, 2))
    return 0
  }
  let answer = answered(said)
  let vocab = answer && await vocabOf(c, held ?? undefined)
  if (answer && vocab) {
    // Imported only to draw, so a command that never does pays nothing.
    let [{ show }, { reported }] = await Promise.all([
      import('./tty.ts'),
      import('./reported.ts'),
    ])
    let { views, vocab: read, components } =
      await (drawing?.doc == vocab ? drawing.ready : reported(vocab))
    // What the drawing asks for beyond the answer — the entities its
    // references name, a page's links and comments — asked of the same host
    // in the same app the call named. A drawing that cannot get them draws
    // without them.
    let scope = Object.fromEntries(
      ['app', 'space'].flatMap((k) => args[k] == null ? [] : [[k, args[k]]]),
    )
    let asked = (tool: string, more: Record<string, unknown>) =>
      c.ask('tools/call', { name: tool, arguments: { ...scope, ...more } })
        .then((r) => answered(r as Result) ?? [], () => [])
    await show(
      c,
      views,
      read,
      answer,
      c.tty || c.tui ? { views: await components() } : {},
      {
        lookup: (ids) => asked('graph_show', { ids }),
        query: (q) => asked('graph_query', { q }),
      },
      tool,
    )
    let news = newsOf(said)
    if (news) c.out(news)
  } else if (text) c.out(text)
  return 0
}

// One tool the server listed, as a subcommand this program runs: its published
// input schema is the command-line grammar, and running the subcommand makes
// the call. The tool's two words and its argument layout come along where it
// declared them (tool.ts `spelling`), so `yak task new 'ship it'` is typed the
// way the tool declared, and a flat name is typed at its first underscore
// unless those two words are a pair another tool declared (`taken`).
let toolOf = (
  roster: Roster,
  t: Listed,
  load: Prepare,
  taken: ReadonlySet<string>,
): Command => ({
  name: t.name,
  ...spelling(t, taken),
  ...(t.title ?? t.annotations?.title
    ? { title: t.title ?? t.annotations?.title }
    : {}),
  description: t.description ?? '',
  run: async (args, c) => {
    let drawing = preparing(c, roster, t, load)
    return await printed(
      c,
      roster,
      t.name,
      await c.ask('tools/call', {
        name: t.name,
        arguments: await uploads(args, t.inputSchema, c.ask.upload),
      }) as Result,
      args,
      { readOnly: t.annotations?.readOnlyHint, page: spelling(t).page },
      drawing,
    )
  },
})

// The uploader stays a listed app tool. Only the CLI adds a local path as
// input, and it calls the existing binary-upload tool with the file's facts.
let localUpload = (tool: Command, schema: Schema): Command => ({
  ...tool,
  description:
    'Upload a local file and print its URL. Use --path for a public link, or --file for a ChatGPT attachment.',
  positional: ['local'],
  inputSchema: {
    ...schema,
    type: 'object',
    required: (schema.required ?? []).filter((p) => p != 'file'),
    properties: {
      ...schema.properties,
      local: { type: 'string', description: 'the local filename' },
      path: {
        type: 'string',
        description: 'the app-relative path for a public link',
      },
    },
  },
  run: async (args, c) => {
    if (args.local != null) {
      return (await import('./app-upload.ts')).appUpload(args, c)
    }
    if (args.path != null || args.file == null) {
      throw new Usage(
        'Give a local file: yak app upload <file> --app <app> [--path <public-path>]',
      )
    }
    return tool.run(args, c)
  },
})

/** A held roster as commands. Drawing preparation is a separate boundary
 * so a tool error or plain reply can be answered even if its views fail. */
export let commands = (roster: Roster, load: Prepare = prepare): Command[] => {
  let taken = declaredPairs(roster.tools)
  let binary = roster.tools.some((t) => t.name == 'app_upload_link')
  return roster.tools.map((t) => {
    let tool = toolOf(roster, t, load, taken)
    return binary && t.name == 'app_upload'
      ? localUpload(tool, t.inputSchema ?? {})
      : tool
  })
}

/** Every tool this server lists, as a subcommand. This is the list that costs
 * a round trip (run.ts `more`), so a command that never needs it pays
 * nothing, and `fresh` asks the server past the cache. */
export let listed = async (
  c: Ctx,
  o: { fresh?: boolean } = {},
): Promise<Command[]> => {
  let roster = await rosterOf(c.host, c.ask, c.state, o.fresh)
  return commands(roster)
}
