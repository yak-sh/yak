// What an app's store composes, as @yaks/host's config: the packages its words
// and rules come from, and the store's own plugins (`yak/*`) ahead of and
// behind them. The parts every platform store shares are exported for the
// host's other store configs to build on.
import type { Config, Plug } from '@yaks/host/config'
import type { FacetName } from '@yaks/host'
import { sessionLens } from '@yaks/session/lens'
import { hosted } from './app-vocab.ts'

// A model selector's provider, version pattern and output. The first group
// names the release. Apps can pin snapshots and specialized variants by exact
// name.
export const families = {
  astra: ['openai', /^gpt-(\d+(?:\.\d+)*)-astra$/, 'text'],
  sol: ['openai', /^gpt-(\d+(?:\.\d+)*)-sol$/, 'text'],
  terra: ['openai', /^gpt-(\d+(?:\.\d+)*)-terra$/, 'text'],
  luna: ['openai', /^gpt-(\d+(?:\.\d+)*)-luna$/, 'text'],
  'claude-opus': ['anthropic', /^claude-opus-(\d+(?:-\d{1,3})*)$/, 'text'],
  'claude-sonnet': ['anthropic', /^claude-sonnet-(\d+(?:-\d{1,3})*)$/, 'text'],
  'claude-haiku': ['anthropic', /^claude-haiku-(\d+(?:-\d{1,3})*)$/, 'text'],
  'claude-fable': ['anthropic', /^claude-fable-(\d+(?:-\d{1,3})*)$/, 'text'],
  gemini: [
    'vertex-ai',
    /^gemini-(\d+(?:\.\d+)*)(-flash-lite|-flash|-pro)?$/,
    'text',
  ],
  'gemini-carbon': ['vertex-ai', /^gemini-(\d+(?:\.\d+)*)-carbon$/, 'text'],
  'gemini-neon': ['vertex-ai', /^gemini-(\d+(?:\.\d+)*)-neon$/, 'text'],
  'gemini-hydrogen': [
    'vertex-ai',
    /^gemini-(\d+(?:\.\d+)*)-hydrogen$/,
    'text',
  ],
  'nano-banana': ['vertex-ai', /^gemini-nano-banana-(\d+(?:\.\d+)*)$/, 'image'],
  veo: ['vertex-ai', /^veo-(\d+(?:\.\d+)*)-generate-\d+$/, 'video'],
  'veo-fast': ['vertex-ai', /^veo-(\d+(?:\.\d+)*)-fast-generate-\d+$/, 'video'],
  'veo-lite': ['vertex-ai', /^veo-(\d+(?:\.\d+)*)-lite-generate-\d+$/, 'video'],
  'gpt-image': [
    'openai',
    /^gpt-image-(\d+(?:\.\d+)*)(-flare|-sunburst)?$/,
    'image',
  ],
} as const

/** What each family's releases answer with, by its name. */
export const modelOutputs: Record<string, readonly string[]> = Object
  .fromEntries(
    Object.entries(families).map(([name, [, , output]]) => [name, [output]]),
  )

/** Model names that follow a hosted model family across releases. */
export const modelFamilies: readonly ModelFamily[] = Object.freeze(
  Object.keys(families) as ModelFamily[],
)

export type ModelFamily = keyof typeof families

/** The sandbox image a store's shell jobs run in, by the tag its Dockerfile
 * hashes to. A builder's definition names it, so a new image makes its shell
 * builds outdated (@yaks/builders `preserve`). */
export let SANDBOX_IMAGE = 'base-4075f2f58cabaa94'

/** The rows each read as the entity they name does (@yaks/member
 * `through`): a document's pages, and a heard recording's turns. */
export let THROUGH: Record<string, string> = {
  document_page: 'document',
  heard_turn: 'recording',
}

export let storeFacets: FacetName[] = ['vocab', 'graph', 'effects']
export let toolFacets: FacetName[] = [...storeFacets, 'tools']
export let storePlugins = (plugins: Plug[]): Plug[] =>
  plugins.map((plug) =>
    typeof plug == 'string'
      ? { use: plug, facets: storeFacets }
      : { ...plug, facets: plug.facets ?? storeFacets }
  )

export let spine: string[] = ['entity']
// The stamps every write leaves and who wrote the words a row still holds,
// beside the kernel in every store.
export let provenance: Plug = {
  use: '@yaks/provenance',
  facets: ['vocab', 'graph'],
}
export let relations: string[] = [
  'about',
  'cites',
  'delegates',
  'reads',
  'supersedes',
  'supervises',
  'wants',
  'worked',
]
export let marks: string[] = [
  'opened',
  'archived',
  'image',
  'quarantined',
  'verified',
  'pending',
  'interrupted',
  'failed',
]
export let machine = (persona: string[] = ['person']): Plug[] => [
  { use: '@yaks/persona', facets: ['vocab'], words: persona },
  { use: '@yaks/archetype', words: [] },
  '@yaks/edge',
  '@yaks/key',
]
export let addressed: Plug[] = ['@yaks/alias', '@yaks/wake']
export let links: Plug[] = [
  { use: '@yaks/goal', words: ['satisfies'] },
  { use: '@yaks/dreaming', facets: ['vocab'], words: ['recalled'] },
]

// The plugins that run ahead of every other: the lenses name each component as
// it is now, a session's from before `sending` too, and an app's schema pages are derived from its
// words when read.
export let ahead: Plug[] = [
  { use: '@yaks/lens', facets: ['graph'], with: { pending: [sessionLens] } },
  { use: '@yaks/code', facets: ['graph'] },
]
// What every store does once a write commits, besides rousing the wakes it made
// hold (@yaks/wake/graph): embed the texts it changed, and keep a keyed write's answer, last of the
// commit hooks (@yaks/api/graph).
export let behind: Plug[] = [
  // Its readers see different rows, so a write is not answered with neighbours.
  { use: '@yaks/embedding', facets: ['graph'], with: { reply: false } },
  { use: '@yaks/api', facets: ['graph'] },
]

/** Shared words that come with a platform dependency's app feature. */
export let appLending: Record<string, { use: string; words: string[] }[]> = {
  '@yaks/workflow': [
    { use: '@yaks/session', words: ['claim'] },
    { use: '@yaks/git', words: ['commit'] },
  ],
}

// An app store's plugins but for those that work once a write commits.
let appStack: Plug[] = storePlugins([
  ...ahead,
  {
    use: '@yaks/kernel',
    facets: ['vocab'],
    words: [
      ...spine,
      ...relations,
      ...marks,
      'comment',
      'completed',
      'cancelled',
      'favorite',
      'decided',
    ],
  },
  provenance,
  ...machine(),
  {
    use: '@yaks/machine',
    facets: ['vocab'],
    words: ['workspace', 'shell', 'wait', 'stop', 'read', 'write'],
  },
  { use: '@yaks/egress', facets: ['vocab'], words: ['fetch'] },
  {
    use: '@yaks/process',
    facets: ['vocab'],
    words: ['process', 'exit', 'runtime'],
  },
  // Apps have no numbers, but every store accepts human ids on input.
  { use: '@yaks/id', words: [] },
  ...addressed,
  '@yaks/doc',
  '@yaks/forms',
  // Only the rule a sign-up's people settle by: an app names @yaks/people
  // for its words (vocab.ts `lent`), or declares them itself the same way.
  { use: '@yaks/people', facets: ['graph'] },
  '@yaks/events',
  '@yaks/draft',
  { use: '@yaks/member', with: { through: THROUGH } },
  {
    use: '@yaks/task',
    facets: ['vocab'],
    words: ['contains', 'requires', 'task', 'decision'],
  },
  { use: '@yaks/project', facets: ['vocab'], words: ['filed', 'project'] },
  ...links,
  { use: '@yaks/notify', facets: ['vocab'], words: ['subscription'] },
  {
    use: '@yaks/mail',
    facets: toolFacets,
    with: { sender: { via: 'worker' } },
  },
  // An app's texts: the people it texts and their agreement, the texts it
  // sends from its number and those that arrive at it (app-texts.ts).
  {
    use: '@yaks/phone',
    facets: ['vocab', 'effects'],
    words: ['phone', 'sms_consent', 'text', 'text_post'],
    with: { sender: { via: 'worker' } },
  },
  // What is said on the chat connections the app uses, and what it says
  // there: each message heard lands as a row, and a row it writes to a
  // room is posted by the connection's bot (workers/yak chat.ts).
  { use: '@yaks/chat', facets: ['vocab', 'effects'] },
  {
    use: '@yaks/tools',
    words: [
      'call',
      'result',
      'content',
      'output',
      'refusal',
      'execution',
      'returned',
      'tool',
      'call_ready',
      'call_woken',
      'finding',
      'exception',
    ],
  },
  '@yaks/hook',
  {
    use: '@yaks/session',
    words: [
      'session',
      'entry',
      'ask',
      'using',
      'sending',
      'offer',
      'told',
      'notice',
      'stop',
      'attempt',
      'cancel',
      'dispatch',
      'session_input',
      'session_run',
      'session_resume',
      'session_result',
    ],
  },
  {
    use: '@yaks/model',
    words: [
      'model',
      'submitted',
      'usage',
      'cost',
      'questions',
      'answer',
      'inference',
      'model_result',
      'stream_item',
      'withholds',
    ],
  },
  { use: '@yaks/blob', words: ['artifact', 'representation'] },
  { use: '@yaks/face', facets: toolFacets },
  '@yaks/openai',
  '@yaks/openrouter',
  { use: '@yaks/anthropic', facets: ['vocab'] },
  {
    use: '@yaks/builders',
    facets: toolFacets,
    with: {
      modelSelectors: modelFamilies,
      modelOutputs,
      image: SANDBOX_IMAGE,
    },
    words: [
      'builder',
      'staged',
      'builder_dep',
      'build',
      'build_of',
      'built',
      'chosen',
      'output_of',
      'builder_open',
      'builder_edit',
      'builder_ring',
      'builder_answer',
      'builder_model_answer',
      'builder_build',
      'builder_install',
      'builder_supply',
      'builder_choose',
      'builder_model',
      // A step the person's own agent takes (@yaks/builders/agent).
      'builder_agent',
      // A command run in the app's sandbox (@yaks/builders/shell).
      'shell_job',
      'builder_shell',
      'builder_shell_cut',
      'agent_step',
      'step_list',
      'step_answer',
    ],
  },
  // Steps stored as rows (D-483): run in a write, after it commits through
  // the effect pool, or when a step's wake fires.
  {
    use: '@yaks/workflow',
    words: [
      'step',
      'workflow',
      'workflow_case',
      'made',
      'step_due',
      'step_run',
      'step_fire',
      'work_review_send',
    ],
  },
  { use: '@yaks/effects', words: ['provisional', 'effect', 'lease'] },
  '@yaks/rtc',
  // An app store's own words, and the letters its notices owe.
  { use: '@yaks/platform', words: hosted },
  // Its decisions asked in their person's Updates.
  { use: '@yaks/operator', facets: ['effects'] },
  // Its recordings heard whole.
  { use: '@yaks/speech', facets: ['effects'] },
  // Fundraising's words, which an app's store holds, and its refunds.
  { use: '@yaks/selling', facets: ['vocab', 'effects'] },
  { use: 'yak/documents', facets: ['graph', 'effects'] },
  { use: 'yak/models', with: {} },
  {
    use: '@yaks/identity',
    facets: ['vocab', 'effects'],
    words: ['register_writes'],
  },
])

// What an app store does once a write commits: it tells its kernel what it
// holds and the words the write brought, then what every store does.
let appBehind: Plug[] = storePlugins([
  { use: '@yaks/directory', facets: ['graph', 'effects'] },
  { use: '@yaks/fts', facets: ['graph'] },
  ...behind,
])

export let appConfig: Config = { plugins: [...appStack, ...appBehind] }

/** What an app store composes once it keeps versions: the journal, its
 * versions on and its attribution off, since every row carries its own
 * stamps, and no feed, since a Durable Object is its store's only host. A
 * store's first branch records it as required (@yaks/host `meet`), and that
 * record is what makes a store compose {@link appVersionsConfig}. */
export let versions = {
  use: '@yaks/journal',
  facets: ['graph'] as FacetName[],
  with: { versions: true, attribution: false, feed: false },
} satisfies Plug

/** An app store that keeps versions: {@link appConfig} and {@link versions},
 * ahead of the hooks that run once a write commits. */
export let appVersionsConfig: Config = {
  plugins: [...appStack, versions, ...appBehind],
}
