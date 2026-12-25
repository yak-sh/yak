import { PAYMENT_PREFIX } from '@yaks/platform/directory-names'
// The packages and Worker domains each kind of store composes. Chosen words
// preserve the vocabulary each store already holds. An app's store composes
// @yaks/platform/config's `appConfig`.
import type { FacetName } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import {
  appConfig,
  behind,
  machine,
  provenance,
  spine,
} from '@yaks/platform/config'
import { beside } from '@yaks/platform/facets'
import type { Lends } from '@yaks/model/machine'
import { directoryConfigWith } from '@yaks/directory/directory-config'
import { staffed } from '@yaks/directory/staffed'
import { words as operatorWords } from '@yaks/operator/vocab'
import { bindingOptions } from '@yaks/workers-ai/bindings'
import { NANO_BANANA, PROVIDER as VERTEX } from '@yaks/vertex-ai'

export let directoryConfig: Config = directoryConfigWith({
  use: '@yaks/admin',
  facets: ['vocab'],
  words: ['admin_action'],
})

/** What rings each of the directory's workers, by the worker's name. */
export let bells = {
  letters: 'LETTERS',
  git: 'GIT_RINGS',
  build: 'BUILD',
  upkeep: 'UPKEEP',
  account: 'ACCOUNT',
  steps: 'STEPS',
} as const

/** The directory with every worker it may have. */
export let staffedConfig: Config = staffed(directoryConfig, Object.keys(bells))

/** The workers whose bells a deploy binds. */
export let staffOf = (bind: { [B in Bell]?: unknown }): string[] =>
  Object.entries(bells).filter(([, bell]) => bind[bell]).map(([name]) => name)

let staffs = new Map<string, Config>()
/** The directory where the deploy binds these workers' bells: it does the work
 * of any other itself. */
export let directoryFor = (bind: { [B in Bell]?: unknown }): Config => {
  let names = staffOf(bind)
  let key = names.join()
  let made = staffs.get(key)
  if (!made) staffs.set(key, made = staffed(directoryConfig, names))
  return made
}
type Bell = typeof bells[keyof typeof bells]

export let gitConfig: Config = {
  numbers: true,
  plugins: [
    { use: '@yaks/kernel', facets: ['vocab'], words: spine },
    provenance,
    ...machine(),
    '@yaks/id',
    '@yaks/alias',
    '@yaks/wake',
    '@yaks/blob',
    // A path in a repository is a `file` rooted in it.
    '@yaks/file',
    // This store's blob is a Git object's bytes, not an app upload.
    // Its tools work a checkout on the host's own disk, which a Worker has none of.
    { use: '@yaks/git', facets: ['vocab'] },
    { use: '@yaks/tools', facets: ['vocab'], words: ['exception'] },
    {
      use: '@yaks/platform',
      facets: ['vocab'],
      words: ['archetype', 'retired'],
    },
    ...behind,
  ],
}

/**
 * The Operator's store (operator-store.ts): a session's store, the
 * conversations a person has with their Operator and the work it does for
 * them. The Builder object composes it, and a person's
 * session on the box names the same list (T-163657).
 */
export let operatorConfig: Config = {
  plugins: [
    '@yaks/api',
    '@yaks/kernel',
    provenance,
    '@yaks/doc',
    // Its tasks and the questions it asks, and the space's goals and the work
    // that serves them, with their tools, which the Operator holds over the
    // store as its person reads it (@yaks/operator/operator-own).
    '@yaks/task',
    '@yaks/goal',
    '@yaks/project',
    '@yaks/persona',
    // Of its tools a turn holds the general ones, and `session_send` lent whom
    // it may reach (@yaks/operator/operator-own).
    '@yaks/session',
    // The sessions a developer's own machine takes and runs for the space
    // (@yaks/spawn/machines): the machine, and each run's process and how it
    // ended.
    '@yaks/machine',
    '@yaks/process',
    // The tools those sessions are asked for and run by, called through the
    // connector (@yaks/operator/operator-work). A person's own machine takes and
    // runs them, so the store starts none, and a Worker answers at once: a spawn
    // asked to wait says where the run is.
    { use: '@yaks/spawn', with: { holds: false, starts: false } },
    // Its model calls, and the replies of the providers that answer them
    // (`operatorProviders`); a model an input names is a row from then on
    // (`requesting`).
    '@yaks/model',
    // How its persona speaks on a call (operator-persona.ts).
    '@yaks/speech',
    '@yaks/anthropic',
    '@yaks/openai',
    '@yaks/tools',
    // Where each day's requests went, tallied by an effect since no duty stands
    // here. It names every person's conversations, so it is nobody's to read
    // (@yaks/operator/operator-owner) but the admin's, whose inspector draws it.
    {
      use: '@yaks/spend',
      facets: ['vocab', 'graph', 'effects'],
      words: ['spend', 'untallied', 'tally_days'],
      with: { pooled: true },
    },
    // Its REPLs and their cells (repl.ts).
    '@yaks/code-mode',
    '@yaks/context',
    '@yaks/effects',
    '@yaks/edge',
    // The releases a task shipped (@yaks/session/changes).
    '@yaks/git',
    // The letters its Operator writes, sent by @yaks/mail's `mail_post`
    // through the sender the store lends as `operator` (metered.ts
    // `operatorPost`).
    {
      use: '@yaks/mail',
      with: { sender: { via: 'operator' } },
    },
    // Its own words, and the `owner{person}` a person's reads are screened
    // by (@yaks/operator/vocab, @yaks/operator/graph).
    { use: '@yaks/operator', words: operatorWords },
    // A skill installed from another space keeps where it came from and the
    // version it took, and one someone outside yaks.app wrote keeps its
    // source and licence notice (shared-skill.ts).
    {
      use: '@yaks/platform',
      facets: ['vocab'],
      words: ['installed', 'upstream', 'build_slot'],
    },
    // The rounds a skill is compared and improved in (@yaks/operator/operator-trials),
    // which its public page shows (skill-page.ts), and the names a round's
    // file finds its rows again by.
    '@yaks/trial',
    // The texts it sends and receives for a person (operator-texts.ts).
    '@yaks/phone',
    // What it hears and answers on a chat platform a space connected
    // (chat.ts): each answer a row @yaks/chat's `chat_post` posts through the
    // chatter the store lends for its platform.
    '@yaks/chat',
    // A person's Updates from the Operator (@yaks/operator/operator-updates): what it
    // tells them, which of it answers what they wrote, and what each has
    // read.
    '@yaks/notify',
    '@yaks/draft',
    // Its tasks, goals and memories are numbered, each in its letter's
    // series from 1 (operator-store.ts `NUMBERS`), and its tools take back
    // the id or the `#id` they were shown.
    '@yaks/id',
    // Its prose keeps the eid each id typed in it names, drawn back as the
    // id for whoever reads it (@yaks/markdown/graph).
    '@yaks/markdown',
    '@yaks/key',
    '@yaks/alias',
    '@yaks/memory',
    // The wake-ups and subscriptions set for the people it works for. The
    // store lends it `run`, since it runs their firings (`wake_run`,
    // operator-schedules.ts), and each turn lends its tools whose they are
    // and what they may call (operator.ts `Wakes`).
    '@yaks/wake',
    '@yaks/topic',
    // What the platform's admin reads of the platform: every tracker's bugs,
    // and any space's budget and fee. Only an admin's turn is offered them,
    // lent what they read (@yaks/operator/operator-own `administering`).
    {
      use: '@yaks/tracker',
      facets: ['vocab', 'tools'],
      words: ['admin_errors', 'bug_list', 'bug_show'],
    },
    {
      use: '@yaks/admin',
      facets: ['vocab', 'tools'],
      words: ['admin_budget', 'admin_fee'],
    },
    // Bodies kept once by their address, in the store's own file.
    '@yaks/blob',
    // What was said, embedded and ranked by meaning. Its readers see different
    // rows, so a write is not answered with neighbours.
    { use: '@yaks/embedding', with: { reply: false } },
  ],
}

/** What the admin's view of an Operator's store draws with (admin.ts
 * `inspecting`): the browsing app, the inspector, and the views of each plugin
 * the store composes. A person's view loads none of these. */
export let inspectorPlugins: Plug[] = [
  '@yaks/browse',
  '@yaks/inspect',
  ...operatorConfig.plugins ?? [],
]

/** What the admin's view of the directory's own store draws with: the same,
 * and the directory's people, spaces and apps (@yaks/directory/views). */
export let directoryInspectorPlugins: Plug[] = [
  '@yaks/browse',
  '@yaks/inspect',
  ...directoryConfig.plugins ?? [],
]

// A provider plugin's options, with the secrets in the Worker's environment
// that its credentials are kept in.
let phone = (use: string, options: Record<string, unknown>): Plug => ({
  use,
  facets: ['graph'],
  with: options,
})

/**
 * What the kernel itself composes, outside any store: the phone providers
 * the platform texts and calls through (phones.ts). Each lends its phone
 * under its name; `PHONE_SENDER` picks the one the platform sends from, and
 * a space's `sender{via}` another. `sells` names the numbers a space buys
 * through it (numbers.ts): toll-free from Telnyx, local from our voip.ms
 * account. A `{"secret": "NAME"}` is read from the
 * Worker's environment at its use.
 */
export let phoneConfig: Config = {
  plugins: [
    phone('@yaks/telnyx', {
      key: { secret: 'TELNYX_API_KEY' },
      profile: 'yaks.app',
      tollFree: true,
      sells: ['toll_free'],
      api: { secret: 'TELNYX_API' },
      door: { key: { secret: 'TELNYX_PUBLIC_KEY' } },
    }),
    phone('@yaks/pinnacle', {
      key: { secret: 'PINNACLE_API_KEY' },
      number: { secret: 'PINNACLE_NUMBER' },
      api: { secret: 'PINNACLE_API' },
      door: { key: { secret: 'PINNACLE_SIGNING_SECRET' } },
    }),
    phone('@yaks/voipms', {
      user: { secret: 'VOIPMS_USERNAME' },
      key: { secret: 'VOIPMS_API_PASSWORD' },
      number: { secret: 'VOIPMS_NUMBER' },
      api: { secret: 'VOIPMS_API' },
      sells: ['local'],
    }),
  ],
}

/**
 * The payment provider the platform takes money through (payments.ts): its
 * plugin lends it under its name, with its key, the Connect client a seller
 * connects an account they already have through, the clock its calls wait on,
 * each plan's prices as they are sold here, by the month and the year, the
 * prices a plan no longer sells but its subscribers before a raise are still
 * on, the metered price use past a plan is billed at and the meter it is
 * reported to, and the secret each of its webhook doors verifies with, which it serves at
 * `/<via>/<door>` (payment-doors.ts). A `{"secret": "NAME"}` is read from the
 * Worker's environment at its use; the prices are `[vars]` (wrangler.toml),
 * and a plan whose price is unset is not on sale. The secrets are the
 * owner's to set (README.md); a door whose secret is unset answers 503.
 * `bankDebit` is what the provider calls US bank debits, and `methods` the
 * page of a seller's dashboard where they turn them on (a space's blockers,
 * @yaks/connections/blockers).
 */
export let payments: Config & {
  via: string
  title: string
  bankDebit?: string
  methods?: string
} = {
  via: PAYMENT_PREFIX,
  title: 'Stripe',
  bankDebit: 'ACH Direct Debit',
  methods: 'https://dashboard.stripe.com/settings/payment_methods',
  plugins: [{
    use: '@yaks/stripe',
    facets: ['graph'],
    with: {
      key: { secret: 'STRIPE_KEY' },
      publishableKey: { secret: 'STRIPE_PUBLISHABLE_KEY' },
      walletKey: { secret: 'STRIPE_WALLET_KEY' },
      invoiceKey: { secret: 'STRIPE_INVOICE_KEY' },
      client: { secret: 'STRIPE_CLIENT_ID' },
      clock: { binding: 'CLOCK' },
      prices: {
        plus: {
          month: { secret: 'STRIPE_PRICE' },
          year: { secret: 'STRIPE_PRICE_YEAR' },
        },
        pro: {
          month: { secret: 'STRIPE_PRICE_PRO' },
          year: { secret: 'STRIPE_PRICE_PRO_YEAR' },
        },
      },
      kept: { plus: { secret: 'STRIPE_PRICE_KEPT' } },
      past: {
        month: { secret: 'STRIPE_PRICE_PAST' },
        year: { secret: 'STRIPE_PRICE_PAST_YEAR' },
      },
      meter: { secret: 'STRIPE_METER' },
      doors: {
        webhook: { secret: 'STRIPE_WEBHOOK_SECRET' },
        connect: { secret: 'STRIPE_CONNECT_WEBHOOK_SECRET' },
      },
    },
  }],
}

export let sandboxPayments: typeof payments = {
  via: payments.via,
  title: payments.title,
  bankDebit: payments.bankDebit,
  methods: payments.methods,
  plugins: [{
    use: '@yaks/stripe',
    facets: ['graph'],
    with: {
      key: { secret: 'STRIPE_SANDBOX_KEY' },
      publishableKey: { secret: 'STRIPE_SANDBOX_PUBLISHABLE_KEY' },
      walletKey: { secret: 'STRIPE_SANDBOX_WALLET_KEY' },
      clock: { binding: 'CLOCK' },
      doors: { connect: { secret: 'STRIPE_SANDBOX_WEBHOOK_SECRET' } },
    },
  }],
}

/** The Workers AI models Cloudflare retired, each with the current model of
 * nearest price and ability that answers a caller still naming it: a shipped
 * app, a builder row, a transcript's `using`. */
export let successors: Record<string, string> = {
  '@cf/zai-org/glm-5.3-flash': '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
}

// Workers AI over the Worker's `AI` binding, which is its authorization.
let workersAi: Plug = {
  use: '@yaks/workers-ai',
  with: bindingOptions(successors),
}

let vertex: Plug = {
  use: '@yaks/vertex-ai',
  with: { key: { secret: 'GOOGLE_VERTEX_SERVICE_ACCOUNT' } },
}

// ElevenLabs' sound effects, on the key yaks.app speaks through.
let elevenlabs: Plug = {
  use: '@yaks/speech',
  with: { key: { secret: 'ELEVENLABS_API_KEY' } },
}

// OpenAI, on a key of the platform's: by default the "yaks.app images"
// project's, which may use only the GPT Image models. Apps use the models
// project for text and vision turns. The Operator's key searches the web
// (`web`). `OPENAI_API` is a probe's door to another endpoint.
//
// No request runs in background mode: there OpenAI also declares a
// conversation's `additional_tools` ahead of its cached prefix, so every
// request bills them twice and a tool loaded mid-conversation rewrites the
// whole conversation into the cache (T-2432). A deploy gives a running
// Operator thirty minutes to finish (wrangler.toml), which is what kept turns
// from being cut.
let openai = (
  key = 'OPENAI_API_KEY',
  web = false,
  textKey?: string,
  socket?: readonly string[],
): Plug => ({
  use: '@yaks/openai',
  with: {
    key: { secret: key },
    ...textKey ? { textKey: { secret: textKey } } : {},
    ...socket ? { socket } : {},
    base: { binding: 'OPENAI_API' },
    credentialFallback: false,
    web,
    images: false,
  },
})

/** The model providers the platform's own layers are lent (providers.ts):
 * each a plugin exporting `./provider` (@yaks/model `ProviderFacet`), with
 * the options it is given. No layer imports one; it asks for a model by the
 * provider name it serves under. */
let supplied = (
  key: string,
  web = false,
  socket?: readonly string[],
): Config => ({
  plugins: [
    workersAi,
    { use: '@yaks/anthropic', with: { key: { secret: 'ANTHROPIC_API_KEY' } } },
    openai(key, web, undefined, socket),
    vertex,
  ],
})

export let providing: Config = supplied('OPENAI_API_KEY')

let customerImageKey = 'OPENAI_API_KEY'
let customerTextKey = 'OPENAI_MODELS_KEY'

// Order photos use the customer projects directly, with data sharing off.
export let privateModels: Config = {
  plugins: [{
    use: '@yaks/openai',
    with: {
      key: { secret: customerImageKey },
      textKey: { secret: customerTextKey },
      credentialFallback: false,
      store: false,
      images: false,
      web: false,
    },
  }],
}

/** The providers of Operator conversations: OpenAI on the key of the
 * "yaks.app operator" project, never the images key, so the Operator is on
 * OpenAI only where the Worker holds that key, searching the web as Claude
 * does. Image generation and apps keep `providing`'s. */
export let operatorProviders: Config = supplied('OPENAI_OPERATOR_API_KEY', true)
export let operatorSocketProviders: Config = supplied(
  'OPENAI_OPERATOR_API_KEY',
  true,
  ['gpt-6.2-sol'],
)

/** What the platform's own agents run on, each a model of a provider
 * `providing` (the Operator's, `operatorProviders`) names: the Operator's
 * choices, the first taken whose provider the Worker holds every credential
 * of. The model the directory's base persona names
 * (@yaks/operator/operator-model) comes first, and these answer where it names
 * none. `machine` is what the Operator of someone whose own machine serves it
 * asks that machine for instead. */
export let agents: {
  operator: { provider: string; model: string }[]
  free: { provider: string; model: string }[]
  machine: Lends
} = {
  operator: [
    { provider: 'openai', model: 'gpt-6.2-sol' },
    { provider: 'anthropic', model: 'claude-opus-5-6' },
    { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' },
  ],
  // What an app's chat asks in a space whose plan pays for cheaper models only
  // (@yaks/billing/standing `beyondPlan`), in the order asked.
  free: [
    { provider: 'openai', model: 'gpt-6-luna' },
    { provider: 'anthropic', model: 'claude-haiku-5-5' },
    { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3-flash' },
  ],
  // What an Operator asks its person's own machine for, where they chose it
  // (@yaks/model/machine): a model for each provider a machine lends, by the
  // model's own name, in the order asked. The machine says which of its
  // providers answers each. The box's GPT-6.2 Sol has a 1M-token window.
  machine: [{ model: 'gpt-6.2-sol', context: 1_000_000 }],
}

/** The Operator's image models in default selection order, grouped by the
 * provider `providing` names. */
export let images = [
  {
    provider: 'openai',
    models: [
      'gpt-image-2.6-flare',
      'gpt-image-2.6-sunburst',
      'gpt-image-2.5-flare',
      'gpt-image-2.5-sunburst',
    ],
  },
  { provider: VERTEX, models: [NANO_BANANA] },
]

/** The model providers an app's store is lent (models.ts), the same way: by
 * the provider name each serves under, the first serving a model no row says
 * the provider of. A provider named bare is the app's own, called on the
 * app's connection to the integration named as it serves and refused where
 * the app has none; one given options of the Worker's is the platform's,
 * which pays. A `{"secret": NAME}` among them is a credential, which a call
 * the hosted executor makes (inference.ts) carries as a sentinel, exchanged
 * on the way to the provider's `hosts`; a `{"binding": NAME}` is what the
 * Worker holds that is no credential (a setting, a binding), carried as it
 * is. `mock` answers free placeholders, so a store's builders or studio run a
 * whole book end to end without spending (@yaks/mock). */
export let serving: Config = {
  plugins: [
    workersAi,
    '@yaks/openrouter',
    openai(customerImageKey, false, customerTextKey),
    vertex,
    elevenlabs,
    {
      use: '@yaks/anthropic',
      with: { key: { secret: 'ANTHROPIC_API_KEY' }, web: false },
    },
    '@yaks/mock',
  ],
}

/** The integration whose connection pays for an app transcript's calls of
 * each `serving` provider, in place of yaks.app's key (providers.ts
 * `ownKey`). OpenAI's is its API key, never the ChatGPT sign-in. */
export let ownKeys: Record<string, string> = {
  openrouter: 'openrouter',
  openai: 'openai-api',
  anthropic: 'anthropic',
}

/** The names a yaks app already asks `./api/ai/run` and its worker's `AI`
 * binding for, each the OpenAI model of matching ability that answers it:
 * GPT-6 Luna for chat with tools and for pictures, GPT-6.1 Terra for GLM's
 * larger model. */
export let aliases: Record<string, string> = {
  '@cf/zai-org/glm-5.3-flash': 'gpt-6-luna',
  '@cf/meta/llama-4-scout-17b-16e-instruct': 'gpt-6-luna',
  '@cf/google/gemma-4-26b-a4b-it': 'gpt-6-luna',
  '@cf/openai/gpt-oss-120b': 'gpt-6-luna',
  '@cf/zai-org/glm-5.3': 'gpt-6.1-terra',
}

/** The providers `./api/ai/run` asks, each through its own door (meter.ts
 * `metered`): the first whose door answers the model asked for and whose key
 * the Worker holds. OpenAI answers the names in `aliases`, on the "yaks.app
 * models" project's key, which may use only the models they name; Workers AI
 * answers the rest, embeddings among them, since an app's stored vectors were
 * made by the model it names. */
export let answering: Config = {
  plugins: [
    {
      use: '@yaks/openai',
      with: { key: { secret: 'OPENAI_MODELS_KEY' }, aliases },
    },
    vertex,
    workersAi,
  ],
}

/** The embedders a store's vectors may be made by (embedding.ts): each a
 * plugin whose graph facet lends one by name (@yaks/host `Host.embedders`),
 * given the store's `AI` binding, which the store holds to its space's
 * budget. embedding.json says which one makes them, and with what model. */
export let embedding: Config = {
  plugins: [{
    use: '@yaks/workers-ai',
    facets: ['graph'],
    with: { ai: { binding: 'AI' }, clock: { binding: 'CLOCK' } },
  }],
}

/** The Worker itself (index.ts, @yaks/workerd `compose`): each plugin's
 * `./worker` facet, in the order the router asks them, and the kinds of child
 * stack it keeps, each by its own plugins: a space's is its Builder object's
 * (operator-store.ts), and the rest its Store objects' (graph.ts `kind`).
 * The deploy's version answers first, before the kernel's router is loaded. */
export let worker = {
  plugins: [
    {
      use: '@yaks/workerd',
      with: { name: 'kernel', version: { binding: 'CF_VERSION_METADATA' } },
    },
    'yak/kernel',
  ],
  stacks: {
    app: appConfig,
    directory: directoryConfig,
    git: gitConfig,
    space: operatorConfig,
  },
} satisfies Config

// What the connector takes of a plugin: its declarations and their code.
let reached: FacetName[] = ['vocab', 'tools']

/** The plugins whose tools the connector offers across a person's spaces
 * (connector-tools.ts), each lent the caller's reach
 * (@yaks/platform/tool-reach). A tool that works inside one store is its
 * store's instead (`worker.stacks`). A package declares them as `named`, so its
 * entry names each one it takes. */
export let connector: Config = {
  plugins: [
    { use: '@yaks/connector', facets: reached },
    { use: '@yaks/documents', facets: reached },
    { use: '@yaks/friends', facets: reached },
    { use: '@yaks/store', facets: reached },
    {
      use: '@yaks/directory',
      facets: reached,
      words: [
        'space_new',
        'space_set',
        'space_delete',
        'space_restore',
        'space_sell',
        'space_donation_account',
      ],
    },
    '@yaks/visits',
    {
      use: '@yaks/release',
      facets: reached,
      words: [
        'app_preview',
        'app_test',
        'app_new',
        'app_files',
        'attachment_read',
        'sandbox_ship',
        'app_deploy',
        'app_versions',
        'app_rollback',
        'store_restore',
        'app_set',
        'app_delete',
        'app_restore',
        'app_erase',
        'app_errors',
        'app_list',
        'sandbox_shell',
        'sandbox_wait',
        'sandbox_stop',
        'sandbox_write',
        'sandbox_read',
        'sandbox_exec',
        'app_transfer',
        'app_propose',
        'app_proposals',
        'app_proposal_review',
      ],
    },
    { use: '@yaks/gallery', facets: reached },
    {
      use: '@yaks/blob',
      facets: reached,
      words: ['app_upload', 'app_upload_link'],
    },
    '@yaks/maps',
    {
      use: '@yaks/connections',
      facets: reached,
      words: [
        'connection_attach',
        'connection_lend',
        'secret_set',
        'secret_list',
        'secret_remove',
        'search_stats',
        'search_inspect',
        'search_sitemap',
        'service_connect',
        'integration_publish',
        'integration_set',
        'integration_list',
        'platform_connection_import',
        'space_gmail_mailbox',
      ],
    },
    {
      use: '@yaks/mcp-client',
      facets: reached,
      words: [
        'mcp_connect',
        'mcp_remove',
      ],
    },
    {
      use: '@yaks/member',
      facets: reached,
      words: [
        'member_add',
        'member_remove',
        'grant',
        'app_roles',
        'role_set',
        'role_remove',
        'member_roles',
      ],
    },
    '@yaks/domains',
    {
      use: '@yaks/phone',
      facets: reached,
      words: [
        'number_find',
        'number_buy',
        'number_assign',
        'number_release',
        'number_verify',
        'number_status',
      ],
    },
    {
      use: '@yaks/operator',
      facets: reached,
      words: [
        'operator_chat',
        'operator_run',
        'conversation_projects',
        'conversation_start',
        'conversation_send',
        'conversation_read',
        'conversation_recent',
        'helper_spawn',
        'operator_read',
        'operator_remove',
        'operator_settle',
        'operator_stop',
        'operator_retry',
        'screen_pair',
      ],
    },
    '@yaks/browser',
    // Older forms of these packages' own tools, which a directory still lists.
    // TODO: delete these four at the next directory listing.
    'yak/connections',
    'yak/memory',
    'yak/builders',
    'yak/mail',
  ],
}

/** The mail providers the kernel Worker itself lends to its layers: letters
 * it sends (post.ts), the notices a provider posts about them
 * (mail-receipts.ts) and the letters that arrive (inbox.ts). An option names
 * the Worker's env it is read from when accessed: `{"secret": NAME}` a secret
 * or var, `{"binding": NAME}` a binding the Worker holds. */
export type Post = Config & {
  /** the sender these letters take where the deploy's MAIL_VIA names none */
  via: string
}

// The same providers carry both kinds of letter, each kind on its own Resend
// key: Resend restricts a key to one sending domain.
let mailing = (token: string): Plug[] => [
  {
    use: '@yaks/cloudflare-mail',
    facets: ['graph'],
    with: {
      // The Worker's own account sends its mail.
      account: { secret: 'CF_ACCOUNT' },
      token: { secret: 'MAIL_TOKEN' },
      base: { secret: 'MAIL_API' },
      fetch: { binding: 'MAIL_FETCH' },
      binding: { binding: 'MAIL' },
    },
  },
  {
    use: '@yaks/resend',
    facets: ['graph'],
    with: {
      token: { secret: token },
      base: { secret: 'RESEND_API' },
      fetch: { binding: 'MAIL_FETCH' },
      receipts: { secret: { secret: 'RESEND_WEBHOOK_SECRET' } },
      // The box receives a durable handoff after the webhook is authenticated.
      receiving: { defer: true },
    },
  },
]

export let posts: Record<'platform' | 'apps', Post> = {
  // The platform's own letters, sign-in codes and notices, from bot.yak.sh.
  platform: { via: 'cloudflare', plugins: mailing('RESEND_PLATFORM_TOKEN') },
  // What apps and Operators send, from yaks.app.
  apps: { via: 'binding', plugins: mailing('RESEND_TOKEN') },
}

/** The providers a domain's mail is set up at (`mail_domain{via}`): Resend,
 * which a new one is set up with (its direct fixture for in-process domain
 * tests; production runs its operations through the box), and `binding`, a
 * domain the Worker's own account carries in Email Sending. */
export let mailDomains: Config & { via: string } = {
  via: 'resend',
  plugins: [{
    use: '@yaks/cloudflare-mail',
    facets: ['graph'],
    with: { binding: { binding: 'MAIL' } },
  }, {
    use: '@yaks/resend',
    facets: ['graph'],
    with: {
      base: { secret: 'RESEND_API' },
      fetch: { binding: 'MAIL_FETCH' },
      domains: { token: { secret: 'RESEND_FIXTURE_TOKEN' } },
    },
  }],
}

/** The arrival that reads a letter Email Routing hands `email()` (inbox.ts). */
export let ARRIVAL = 'cloudflare'

/** Worker domains export the same store facets as packages: @yaks/platform's
 * for what moved there (`facets`), and beside them at local paths what is
 * still the Worker's own. */
export let domains = beside({
  // What a Worker runs of @yaks/admin: the package's own `./vocab` and
  // `./tools` add the box's commands, over its saved accounts and checkout.
  '@yaks/admin': {
    vocab: '@yaks/admin/hosted-vocab',
    tools: '@yaks/admin/rates',
  },
  'yak/kernel': { worker: './facets/kernel-worker.ts' },
  '@yaks/directory': {
    effects: './facets/directory-effects.ts',
  },
  '@yaks/domains': {
    effects: '@yaks/directory/domains-effects',
  },
  '@yaks/identity': { effects: './facets/attribution-effects.ts' },
})
