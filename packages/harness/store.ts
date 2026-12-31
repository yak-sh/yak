// The graph a harness runs over: the one a `yak` config names, composed as
// every `yak` process composes it (@yaks/cli `compose`), and seen the way the
// runner and its tools use it. The harness keeps no graph of its own: which
// packages make it up, and so what a write means, is the config's to say, and
// a graph it runs over is the same graph with the same rules whichever process
// opened it.

import { shown } from '@yaks/tools/readable'
import { type Blobs } from '@yaks/blob'
import type { Effects } from '@yaks/effects'
import type { Eid, Graph, NamedTool, Storage } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import type { Host, MigrationMonitor, Plug } from '@yaks/host'
import type { Vault } from '@yaks/secrets'
import type { Reply } from '@yaks/tools'

/** A graph as a harness runs over it: the store under it, the graph
 * over it, the effects registry the runner is handled on, and the process
 * working it. */
export type Harness = {
  /** The configured person whose default provider accounts serve native sessions. */
  person?: Eid
  /** the plugins the config names: the providers among them are the ones
   * a session may ask (./providers.ts) */
  plugins?: readonly Plug[]
  store: Storage
  g: Graph
  fx: Effects
  vocab: Vocab
  /** the process row this graph is worked by: what a run's lease names */
  me: Eid
  /** whether a lease's holder is over, so what it held is had now rather than
   * at its expiry (@yaks/cli `Host.gone`) */
  gone: (holder: Eid) => Promise<boolean>
  /** where this graph's secrets are kept — its sign-ins among them */
  vault: Vault
  /** a secret's value by name, answered at once (@yaks/host `Host.secret`) */
  secret?: Host['secret']
  /** the host's ranking by meaning (@yaks/host `Host.meaning`), asked at each
   * use, since a host has it only once composed */
  meaning?: () => Host['meaning']
  /** Explicitly lent workspace and sandbox bindings; no host disk is assumed. */
  sandboxes?: Host['sandboxes']
  resolveHome?: Host['resolveHome']
  workspaces?: Host['workspaces']
  /** Binary artifacts shared with the host's blob door. */
  artifacts: Blobs
  /** what a tool call the agent makes directly is owed beside its answer,
   * as the host's own runner adds it (@yaks/cli `Host.reply`): the entities
   * near one it just created, among them */
  reply?: Reply
  /** a tool's answer with the eids in its prose drawn as ids, as the host
   * draws one for any caller (@yaks/host `Host.readable`): a large one on its
   * reader, off this thread */
  readable?: Host['readable']
  /** The host's catch boundary, delivering original failures to its tracker. */
  report?: Host['report']
  /** hears how the outside services it calls fare (@yaks/host
   * `Host.observed`) */
  observed?: Host['observed']
  /** every tool the host runs, its plugins' own among them (`memory_around`),
   * read when a transcript names one the harness does not carry for all */
  hostTools?: () => NamedTool[]
  migrations?: MigrationMonitor
  /** has a worker's run wait for work it leaves going (@yaks/host
   * `Host.keep`) */
  keep?: Host['keep']
  close: () => void | Promise<void>
}

/** The graph a `yak` config composed, as a harness runs over it: its store,
 * graph, effects and vault are the host's. Closing the harness runs `close`,
 * which by default leaves the host open for whoever composed it to close. */
export let hosted = (
  host: Host,
  close: () => void | Promise<void> = () => {},
): Harness => {
  return {
    person: host.config.person,
    plugins: host.configuredPlugins?.() ?? host.config.plugins,
    store: host.storage,
    g: host.graph,
    fx: host.fx,
    vocab: host.vocab,
    me: host.me,
    gone: host.gone,
    vault: host.vault,
    secret: host.secret,
    meaning: () => host.meaning,
    artifacts: host.artifacts,
    sandboxes: host.sandboxes,
    resolveHome: host.resolveHome,
    workspaces: host.workspaces,
    reply: host.reply,
    // Asked at each call: a host is given its way to draw once composed, after
    // its effects have opened the harness.
    readable: (answer) => (host.readable ?? shown(host.graph))(answer),
    report: host.report,
    observed: host.observed,
    hostTools: () => host.tools,
    migrations: host.storage.migrations,
    keep: host.keep,
    close,
  }
}
