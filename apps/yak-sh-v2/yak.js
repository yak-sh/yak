// The yak command, running in this page. A graph over memory (@yaks/ram)
// with the kernel, id, edge, doc, tools, task, project, file, model and
// session packages, composed from their facets by @yaks/host's assembly as
// `yak` and yaks.app compose theirs; the tools those packages declare for the
// command line; and @yaks/cli's grammar reading each line through each tool's
// input schema. The packages are the toolkit yaks.app compiles every app
// with (package.json names them "platform"), so they always fit together.
//
// A line runs the way `yak …` runs on a machine (@yaks/cli local.ts): a
// `call` entity is written, the runner executes it, and the answer is printed
// through the packages' own views as the lines `yak … | cat` prints. Every
// example on every disk runs through `run`, so they all write to this one
// graph.
//
// Nothing runs as this module loads: `open()` makes the graph, so a failure
// there is its promise's, and the rest of the page keeps running.
import * as graphMod from '@yaks/graph'
import { assembly } from '@yaks/host/assembly'
import { numbering } from '@yaks/host/config'
import * as ramMod from '@yaks/ram'
import * as vocabMod from '@yaks/vocab'
import { effects } from '@yaks/effects'
import { whole } from '@yaks/query'
import { ailing, answerOf, faulted, structured, toolEid } from '@yaks/tools'
import {
  argsFor,
  commandFor,
  toolHelp,
  toolLines,
  Usage,
} from '@yaks/cli/grammar'
import { registry } from '@yaks/cli/answer'
import { show } from '@yaks/cli/terminal'
import { human, short } from '@yaks/id'
import * as kernelVocab from '@yaks/kernel/vocab'
import * as kernelGraph from '@yaks/kernel/graph'
import * as idVocab from '@yaks/id/vocab'
import * as idGraph from '@yaks/id/graph'
import * as edgeVocab from '@yaks/edge/vocab'
import * as edgeGraph from '@yaks/edge/graph'
import * as docMod from '@yaks/doc'
import * as docVocab from '@yaks/doc/vocab'
import * as docGraph from '@yaks/doc/graph'
import * as docViews from '@yaks/doc/views'
import * as toolsVocab from '@yaks/tools/vocab'
import * as toolsViews from '@yaks/tools/views'
import * as taskVocab from '@yaks/task/vocab'
import * as taskGraph from '@yaks/task/graph'
import * as taskTools from '@yaks/task/tools'
import * as taskViews from '@yaks/task/views'
import * as projectVocab from '@yaks/project/vocab'
import * as fileVocab from '@yaks/file/vocab'
import * as modelMod from '@yaks/model'
import * as modelVocab from '@yaks/model/vocab'
import * as sessionMod from '@yaks/session'
import * as sessionVocab from '@yaks/session/vocab'
import * as sessionViews from '@yaks/session/views'

let { graph, mint, offered } = graphMod

/** Each package the page's graph is made of, and the facets it imports: what
 * a config lists and a host's `load` answers, imported up front so the page
 * is one bundle. A session's claims are its graph plugin. */
let PACKAGES = {
  '@yaks/kernel': { vocab: kernelVocab, graph: kernelGraph },
  '@yaks/id': { vocab: idVocab, graph: idGraph },
  '@yaks/edge': { vocab: edgeVocab, graph: edgeGraph },
  '@yaks/doc': { vocab: docVocab, graph: docGraph, views: docViews },
  '@yaks/tools': { vocab: toolsVocab, views: toolsViews },
  '@yaks/task': {
    vocab: taskVocab,
    graph: taskGraph,
    tools: taskTools,
    views: taskViews,
  },
  '@yaks/project': { vocab: projectVocab },
  '@yaks/file': { vocab: fileVocab },
  '@yaks/model': { vocab: modelVocab },
  '@yaks/session': {
    vocab: sessionVocab,
    graph: { plugins: () => [sessionMod.sessions()] },
    views: sessionViews,
  },
}

/** The packages the page's graph is composed of. */
export let packages = Object.keys(PACKAGES)

/** What a module example may import, by the name it imports it by. */
export let modules = {
  '@yaks/doc': docMod,
  '@yaks/graph': graphMod,
  '@yaks/model': modelMod,
  '@yaks/ram': ramMod,
  '@yaks/session': sessionMod,
  '@yaks/tools/vocab': toolsVocab,
  '@yaks/vocab': vocabMod,
}

let load = (plugin, facet) => Promise.resolve(PACKAGES[plugin]?.[facet] ?? null)

let about = 'yak, running in this page: a graph in memory with the task ' +
  'vocabulary, every package from the toolkit yaks.app compiles apps with.'

/** Make the page's graph, and the command line typed into it. */
export let open = async () => {
  // Whoever wants to see each commit, and each refusal, as the graph's own
  // `effect` and `audit` phases see them.
  let watchers = new Set()
  let tell = (said) => watchers.forEach((w) => w(said))
  let watch = (fn) => (watchers.add(fn), () => watchers.delete(fn))
  let seen = {
    name: 'yak.sh',
    hooks: {
      effect: (applied) => (tell({ applied }), applied),
      audit: (bundles, _tx, err) => (err && tell({ refused: err }), bundles),
    },
  }

  // Numbered the way a config's `"numbers": true` numbers them: by the prefix
  // each component declares, so the first task here is T-1.
  let plan = await assembly(
    { plugins: packages, numbers: true },
    ['graph'],
    load,
  )
  let working = Promise.resolve()
  let work = () => working = working.then(() => host.fx.work(host.graph))
  let { host } = plan.bind({
    host: {
      me: 'yak.sh',
      stopping: new AbortController().signal,
      report: (error) => globalThis.reportError(error),
    },
    storage: (host) =>
      ramMod.ram(host.vocab, {
        number: numbering(host.vocab, host.config.numbers),
      }),
    // What a commit owes runs in this page, after the commit, as a store runs
    // its effects.
    effects: (host, disabled) =>
      effects(host.vocab, {
        disabled,
        singleOwner: true,
        write: (b) => host.graph.apply(b, { trusted: true }),
        nudge: () => void work(),
        report: (error) => globalThis.reportError(error),
      }),
    graph: (options) =>
      graph({ ...options, plugins: [...options.plugins ?? [], seen] }),
  })
  let { vocab, graph: g } = host
  await g.install()

  let tools = host.tools.filter(offered('cli'))
  let calls = host.runner
  await calls.ensure(tools.map((t) => t.name))
  let views = await registry(
    packages.filter((name) => PACKAGES[name].views),
    (name) => Promise.resolve(PACKAGES[name].views),
  )
  let from = {
    lookup: (eids) => g.get(eids),
    query: (q) => g.read(whole(q)),
  }

  // Every live entity, as last committed: read again after each commit, so
  // the panes draw without waiting.
  let rows = new Map()
  let reading = Promise.resolve()
  let reread = () =>
    reading = reading.then(async () => {
      let all = await g.read('*')
      rows = new Map(all.map((b) => [b.entity.eid, b]))
    })
  watch(({ applied }) => applied && reread())
  await reread()

  // One tool, its call written and run (or, for a read, run), and its answer
  // printed through the views, or as data under `--json`. A refusal is an
  // answer too, and exit code 1.
  let invoke = async (tool, args, { json, out }) => {
    let eid = mint()
    let call = { entity: { eid }, call: { to: toolEid(tool.name), args } }
    let landed = await (tool.readOnly ? calls.read(call) : calls.call(call))
    let answer = answerOf(landed, eid)
    if (json) out(JSON.stringify(structured(tool, answer), null, 2))
    else await show({ tui: false, out }, views, vocab, answer, {}, from, tool)
    await reading
    return faulted(landed, eid) || ailing(tool, answer) ? 1 : 0
  }

  return {
    g,
    vocab,
    /** Be told of every commit (`{ applied }`) and refusal (`{ refused }`);
     * the answer stops the telling. */
    watch,
    /** Run one command line's words after `yak`. `out` gets what stdout
     * would, `note` what stderr would; the answer is the exit code. */
    run: async (argv, { out, note }) => {
      try {
        let help = argv[0] == 'help' || argv.includes('--help')
        let json = argv.includes('--json')
        let words = argv.filter((w) =>
          !['help', '--help', '--json'].includes(w)
        )
        if (!words.length) {
          out(`${about}\n\n${toolLines(tools)}`)
          return 0
        }
        // `help task`: the commands of one noun.
        let noun = tools.filter((t) => t.noun == words[0])
        if (help && words.length == 1 && noun.length) {
          out(toolLines(noun))
          return 0
        }
        let found = commandFor(tools, words)
        if (!found) throw new Usage(`yak: no command ${words.join(' ')}`)
        if (help) {
          out(toolHelp(found.verb))
          return 0
        }
        let args = await argsFor(found.verb, found.args)
        return await invoke(found.verb, args, { json, out })
      } catch (e) {
        note(e instanceof Error ? e.message : String(e))
        return e instanceof Usage ? 2 : 1
      }
    },
    /** Every live entity. */
    everything: () => [...rows.values()],
    /** The id a person types for an entity: `T-7`, or its short eid. */
    id: human(vocab),
    /** What an entity the page no longer holds is called: its short eid
     * handle, `#3b5bc70420`, as the `yak` command calls it. */
    short,
    /** The kind an entity prints as: the component that names what it is. */
    kind: (b) => vocab.kindOf(b) ?? 'entity',
    /** Where a task stands, as @yaks/task computes it: open, done or
     * cancelled. */
    status: (b) => b.task?.status,
    /** The words the command line knows, for completion: every tool's two. */
    spoken: tools.map((t) => [t.noun, t.verb].filter(Boolean).join(' ')),
  }
}
