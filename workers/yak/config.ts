import { PAYMENT_PREFIX } from '@yaks/platform/directory-names'
// The packages and Worker domains each kind of store composes. Chosen words
// preserve the vocabulary each store already holds. An app's store composes
// @yaks/platform/config's `appConfig`.
import type { Config, Plug } from '@yaks/host/config'
import {
  addressed,
  appConfig,
  behind,
  links,
  machine,
  marks,
  provenance,
  relations,
  spine,
  storePlugins,
  toolFacets,
} from '@yaks/platform/config'
import { beside } from '@yaks/platform/facets'
import type { Lends } from '@yaks/model/machine'
import { memoryDoc } from '@yaks/memory/vocab'
import { spawnDoc } from '@yaks/spawn/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { toolsIn } from '@yaks/vocab/tools'
import { NANO_BANANA, PROVIDER as VERTEX } from '@yaks/vertex-ai'

export let directoryConfig: Config = {
  numbers: true,
  plugins: storePlugins([
    { use: 'yak/lower', facets: ['graph'] },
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
        'unchecked',
        // A person's answer on their side of a friendship, and a side the
        // platform suggested (@yaks/platform/friends, D-472).
        'decided',
        'proposed',
      ],
    },
    provenance,
    { use: '@yaks/admin', facets: ['vocab'], words: ['admin_action'] },
    // Who changed a space's or an app's address or title, who may open an
    // app, a space's seats and invitations, when and from what (T-135993):
    // read as `_change` and `_tx` rows. Only these words: most of the rest is
    // written on every visit and spend.
    {
      use: '@yaks/journal',
      facets: ['vocab', 'graph'],
      words: ['_tx', '_change'],
      with: {
        components: [
          'space',
          'app',
          'doc',
          'former',
          'member',
          'grant',
          'invite',
          'face_recognition',
        ],
        feed: false,
      },
    },
    // The directory keeps the persona every Operator is worn on
    // (operator-persona.ts), each skill a space publishes, at the version
    // on offer (shared-skill.ts), and each person's side of a friendship
    // (@yaks/platform/friends).
    ...machine(['person', 'persona', 'skill', 'relationship']),
    // How every Operator's calls are answered, on that base persona: the
    // platform's choice (operator-voice.ts).
    { use: '@yaks/speech', facets: ['vocab'] },
    '@yaks/id',
    ...addressed,
    '@yaks/doc',
    '@yaks/draft',
    // doc.body uses the blob keyword and graph hooks without artifact words.
    { use: '@yaks/blob', words: [] },
    { use: '@yaks/task', facets: ['vocab'], words: ['contains', 'requires'] },
    ...links,
    // A support thread (support.ts): a conversation whose messages are
    // comments, and the letter each message owes Shep, as each hour's
    // refusal report is one (refusals.ts), sent by the pool
    // through the platform's own sender (graph.ts `senders`) so a mail outage
    // keeps the letter waiting rather than losing it.
    { use: '@yaks/inbox', facets: ['vocab'], words: ['conversation'] },
    {
      use: '@yaks/mail',
      words: [
        'notified',
        'mail',
        'deliver',
        'delivered',
        'bounced',
        'mail_post',
      ],
      with: { sender: { via: 'platform' } },
    },
    // A person's mobile number beside their address, the words they agreed
    // to before being texted, and the numbers their own connected phone
    // account holds (operator-line.ts), with the words each answers carrier
    // keywords in. The directory sends platform notices using the same text
    // queue an app uses. The Operator keeps its own conversations.
    {
      use: '@yaks/phone',
      facets: ['vocab', 'effects'],
      words: [
        'phone',
        'own_number',
        'keyword_replies',
        'sms_consent',
        'sender',
        'text',
        'text_post',
      ],
      with: { sender: { via: 'platform' } },
    },
    // Where a place is, as a geocoder answered it once for every space
    // (@yaks/maps/tools).
    { use: '@yaks/maps', facets: ['vocab'], words: ['geocode'] },
    // The browsers and phone apps a person allowed notifications on, and
    // each phone message Expo took until its receipt is read
    // (operator-alerts.ts).
    {
      use: '@yaks/push',
      facets: ['vocab'],
      words: [
        'push_subscription',
        'push_device',
        'push_loss',
        'push_ticket',
        'push_receipts',
      ],
    },
    // The passkeys a person signs in with (@yaks/platform/passkeys).
    { use: '@yaks/passkey', facets: ['vocab'], words: ['passkey'] },
    // Where each person is available now, channel by channel (whereabouts.ts):
    // read by their own Operator, and by friends as their presence. A message
    // between friends is a knock aimed at the person it is for (friends.ts).
    {
      use: '@yaks/notify',
      facets: ['vocab'],
      words: ['whereabouts', 'knock'],
    },
    // A machine's tunnel and its trashing. Not `tunnel_tell`: that effect
    // runs on the machine, at knocks on sessions, and the directory keeps
    // neither sessions nor a machine's knocks.
    { use: '@yaks/tunnel', words: ['tunnel', 'tunnel_trashed'] },
    // Who has a sandbox in each space and until when it is awake
    // (sandbox.ts `awake`): what a space's plan counts and its erasure destroys.
    {
      use: '@yaks/sandbox',
      facets: ['vocab'],
      words: ['lent'],
    },
    {
      use: '@yaks/memory',
      facets: toolFacets,
      // The directory shares spaces. Only the space-bound memory loop belongs
      // here; transcript walks and globally identified topics need an app store.
      words: Object.entries(memoryDoc.$defs ?? {}).filter(([name, entry]) =>
        entry.tool !== true ||
        ['memory_save', 'memory_recall', 'memory_forget'].includes(name)
      ).map(([name]) => name),
    },
    { use: '@yaks/topic', facets: ['vocab', 'graph'], words: ['topic'] },
    { use: '@yaks/connections', facets: toolFacets },
    // The room of a chat connection's server its Operator hears in full
    // (chat.ts `choose`, `arrived`), and the servers a bot a space brought
    // is in (chat.ts `serves`). The messages themselves are the Operator's
    // to keep, not here.
    {
      use: '@yaks/chat',
      facets: ['vocab'],
      words: ['chat_hears', 'chat_serves'],
    },
    { use: '@yaks/mcp-client', facets: ['vocab'] },
    // Each call out through a `uses` link counted on it (outbound.ts).
    { use: '@yaks/egress', facets: ['vocab', 'graph'] },
    '@yaks/secrets',
    // The pool's rows: the directory's effects (a deploy's Git commit, trash
    // delivery) are recorded beside the write and run after it, durably, so
    // no writer waits on them.
    { use: '@yaks/effects', words: ['provisional', 'effect', 'lease'] },
    {
      use: '@yaks/tools',
      words: [
        'content',
        'call',
        'result',
        'output',
        'refusal',
        'execution',
        'returned',
        'tool',
        'call_ready',
        'call_woken',
        'exception',
      ],
    },
    { use: '@yaks/git', words: ['ref', 'repository', 'commit'] },
    '@yaks/platform',
    // The model every Operator runs on (@yaks/platform/operator-model): the
    // base persona's `using`, naming a model row that carries its price, and
    // its `drops`: what an Operator has replied past leaves its context.
    {
      use: '@yaks/model',
      facets: ['vocab'],
      words: ['cost', 'model', 'price', 'provider'],
    },
    { use: '@yaks/session', facets: ['vocab'], words: ['using', 'drops'] },
    {
      use: 'yak/app',
      words: [
        'archetype',
        'retired',
        'referenced',
        'error',
        'blob',
        'attachment',
      ],
    },
    'yak/directory',
    'yak/trash',
    'yak/meter',
    'yak/refusals',
    // Page views of yaks.app's own pages recorded for replay, one row a
    // view and a click (@yaks/replay), forgotten 90 days on by the daily
    // `yak-replays` wake (replay-effects.ts).
    { use: '@yaks/replay', facets: ['vocab'] },
    { use: 'yak/replays', facets: ['effects'] },
    'yak/outreach',
    // yaks.app's letters to its members and who unsubscribed from them
    // (@yaks/platform/member-letters).
    'yak/letters',
    'yak/domains',
    'yak/pages',
    { use: 'yak/publishing', facets: ['graph'] },
    { use: 'yak/attribution', words: ['browser', 'attribute_writes'] },
    'yak/git',
    { use: 'yak/wrap', facets: ['graph'] },
    { use: 'yak/remake', facets: ['graph'] },
    { use: 'yak/toolkit', facets: ['graph'] },
    { use: 'yak/kills', facets: ['graph'] },
    {
      use: 'yak/plan-trial',
      facets: ['graph'],
      with: { paidStatus: 'active' },
    },
    { use: 'yak/signin', facets: ['graph'] },
    ...behind,
  ]),
}

export let gitConfig: Config = {
  numbers: true,
  plugins: storePlugins([
    { use: '@yaks/kernel', facets: ['vocab'], words: spine },
    provenance,
    ...machine(),
    '@yaks/id',
    ...addressed,
    { use: '@yaks/blob', words: [] },
    // A path in a repository is a `file` rooted in it.
    '@yaks/file',
    // This store's blob is a Git object's bytes, not an app upload.
    '@yaks/git',
    { use: '@yaks/tools', facets: ['vocab'], words: ['exception'] },
    { use: 'yak/app', words: ['archetype', 'retired'] },
    { use: 'yak/trash', words: [] },
    { use: 'yak/meter', words: [] },
    { use: 'yak/lower', facets: ['graph'] },
    ...behind,
  ]),
}

/**
 * The Operator's store (operator-store.ts): a session's store, the
 * conversations a person has with their Operator and the work it does for
 * them. The Builder object composes it, and a person's
 * session on the box names the same list (T-163657).
 */
export let operatorConfig: Config = {
  plugins: [
    { use: '@yaks/api', facets: ['graph'] },
    { use: '@yaks/kernel', facets: ['vocab', 'tools'] },
    provenance,
    { use: '@yaks/doc', facets: ['vocab'] },
    // Its tasks and the questions it asks, and the space's goals and the work
    // that serves them, with their tools, which the Operator holds over the
    // store as its person reads it (@yaks/platform/operator-own).
    { use: '@yaks/task', facets: ['vocab', 'tools'] },
    { use: '@yaks/goal', facets: ['vocab', 'tools'] },
    { use: '@yaks/project', facets: ['vocab'] },
    { use: '@yaks/persona', facets: ['vocab'] },
    { use: '@yaks/session', facets: ['vocab', 'graph'] },
    // The sessions a developer's own machine takes and runs for the space
    // (@yaks/spawn/machines): the machine, and each run's process and how it
    // ended.
    {
      use: '@yaks/machine',
      facets: ['vocab'],
      words: ['machine', 'machine_browser'],
    },
    { use: '@yaks/process', facets: ['vocab'], words: ['process', 'exit'] },
    // The tools those sessions are asked for and run by, called through the
    // connector (operator-tasks.ts). Its effects start a run on the host's own
    // machine, which this store has none of.
    {
      use: '@yaks/spawn',
      facets: ['vocab', 'tools'],
      words: toolsIn([spawnDoc]).map((d) => d.name!),
    },
    // Its model calls, and the replies of the providers that answer them
    // (`operatorProviders`); a model an input names is a row from then on
    // (`requesting`).
    { use: '@yaks/model', facets: ['vocab', 'graph'] },
    // How its persona speaks on a call (operator-persona.ts).
    { use: '@yaks/speech', facets: ['vocab'] },
    { use: '@yaks/anthropic', facets: ['vocab'] },
    { use: '@yaks/openai', facets: ['vocab'] },
    // A wake's call is `wake_run`'s to run, as the person it is set for
    // (@yaks/wake below), so the store owes no `call_woken`.
    {
      use: '@yaks/tools',
      facets: ['vocab'],
      words: Object.keys(toolsDoc.$defs ?? {}).filter((w) => w != 'call_woken'),
    },
    // Its REPLs and their cells (repl.ts).
    { use: '@yaks/code-mode', facets: ['vocab'] },
    { use: '@yaks/context', facets: ['vocab'] },
    { use: '@yaks/effects', facets: ['vocab'] },
    { use: '@yaks/edge', facets: ['vocab'] },
    // The letters its Operator writes, sent by @yaks/mail's `mail_post`
    // through the sender the store lends as `operator` (metered.ts
    // `operatorPost`).
    {
      use: '@yaks/mail',
      facets: ['vocab', 'effects'],
      with: { sender: { via: 'operator' } },
    },
    // Its own words, and the `owner{person}` a person's reads are screened
    // by (@yaks/platform/operator-vocab, operator-graph).
    { use: 'yak/operator', facets: ['vocab', 'graph'] },
    // A skill installed from another space keeps where it came from and the
    // version it took, and one someone outside yaks.app wrote keeps its
    // source and licence notice (shared-skill.ts).
    {
      use: '@yaks/platform',
      facets: ['vocab'],
      words: ['installed', 'upstream', 'build_slot'],
    },
    // The rounds a skill is compared and improved in (operator-trials.ts),
    // which its public page shows (skill-page.ts), and the names a round's
    // file finds its rows again by.
    { use: '@yaks/trial', facets: ['vocab', 'tools'] },
    // The texts it sends and receives for a person (operator-texts.ts).
    {
      use: '@yaks/phone',
      facets: ['vocab'],
      words: ['text', 'sender', 'text_post'],
    },
    // What it hears and answers on a chat platform a space connected
    // (chat.ts): each answer a row @yaks/chat's `chat_post` posts through the
    // chatter the store lends for its platform.
    { use: '@yaks/chat', facets: ['vocab', 'effects'] },
    // A person's Updates from the Operator (@yaks/platform/operator-updates): what it
    // tells them, which of it answers what they wrote, and what each has
    // read.
    {
      use: '@yaks/notify',
      facets: ['vocab'],
      words: ['notification', 'reply', 'subscription'],
    },
    { use: '@yaks/draft', facets: ['vocab', 'graph'] },
    // Its tasks, goals and memories are numbered, each in its letter's
    // series from 1 (operator-store.ts `NUMBERS`), and its tools take back
    // the id or the `#id` they were shown.
    { use: '@yaks/id', facets: ['vocab', 'graph'] },
    // Its prose keeps the eid each id typed in it names, drawn back as the
    // id for whoever reads it (@yaks/markdown/graph).
    { use: '@yaks/markdown', facets: ['graph'] },
    { use: '@yaks/key', facets: ['vocab', 'graph'] },
    { use: '@yaks/alias', facets: ['vocab', 'graph'] },
    { use: '@yaks/memory', facets: ['vocab', 'tools'] },
    // The wake-ups and subscriptions set for the people it works for, whose
    // firings it runs (`wake_run`, operator-schedules.ts).
    { use: '@yaks/wake', facets: ['vocab', 'graph'], with: { run: true } },
    { use: '@yaks/topic', facets: ['vocab', 'graph'] },
    // What the platform's admin reads of the platform: every tracker's bugs,
    // and any space's budget and fee. Only an admin's turn is offered them,
    // lent what they read (@yaks/platform/operator-own `administering`).
    { use: 'yak/tracker', facets: ['vocab', 'tools'] },
    { use: 'yak/admin', facets: ['vocab', 'tools'] },
    // Bodies kept once by their address, in the store's own file.
    { use: '@yaks/blob', facets: ['vocab', 'graph'] },
  ],
}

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
 * @yaks/platform/blockers).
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
  with: {
    ai: { binding: 'AI' },
    gateway: { binding: 'AI_GATEWAY' },
    successors,
  },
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
 * (@yaks/platform/operator-model) comes first, and these answer where it names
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
  // (@yaks/platform/standing `beyondPlan`), in the order asked.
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
 * `./worker` facet, in the order the router asks them, and the kinds of store
 * its Store object serves, each by its own plugins (graph.ts `storeKind`).
 * The deploy's version answers first, before the kernel's router is loaded. */
export let worker = {
  plugins: [
    {
      use: '@yaks/workerd',
      with: { name: 'kernel', version: { binding: 'CF_VERSION_METADATA' } },
    },
    'yak/kernel',
  ],
  stores: {
    app: appConfig,
    directory: directoryConfig,
    git: gitConfig,
  },
} satisfies Config

/** The plugins whose tools the connector offers across a person's spaces
 * (connector-tools.ts), each lent the caller's reach
 * (@yaks/platform/tool-reach). A tool that works inside one store is its
 * store's instead (`worker.stores`). */
export let connector: Config = {
  plugins: [
    'yak/library',
    'yak/stores',
    'yak/stats',
    'yak/upload',
    '@yaks/maps',
    'yak/connections',
    'yak/mcp-servers',
    'yak/member',
    'yak/app-roles',
    '@yaks/domains',
    'yak/credentials',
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
  'yak/tracker': {
    vocab: '@yaks/tracker/platform-vocab',
    tools: '@yaks/tracker/platform-tools',
  },
  'yak/kernel': { worker: './facets/kernel-worker.ts' },
  'yak/app': { effects: './facets/app-effects.ts' },
  'yak/directory': {
    effects: './facets/directory-effects.ts',
  },
  'yak/trash': { effects: './facets/trash-effects.ts' },
  'yak/refusals': { effects: './facets/refusals-effects.ts' },
  'yak/replays': { effects: './facets/replay-effects.ts' },
  'yak/outreach': { effects: './facets/outreach-effects.ts' },
  'yak/letters': { effects: './facets/letters-effects.ts' },
  'yak/domains': {
    vocab: '@yaks/domains/vocab',
    effects: './facets/domains-effects.ts',
  },
  'yak/pages': {
    graph: './facets/pages-graph.ts',
    effects: './facets/pages-effects.ts',
  },
  'yak/attribution': { effects: './facets/attribution-effects.ts' },
  'yak/models': { effects: './facets/models-effects.ts' },
  'yak/git': {
    vocab: './facets/git-vocab.ts',
    effects: './facets/git-effects.ts',
  },
})
