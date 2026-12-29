// The platform directory's graph configuration. A host lends the directory's
// storage and any runtime facets its deployment supports.
import type { Config, Plug } from '@yaks/host/config'
import { connectionsDoc } from '@yaks/connections/vocab'
import { memoryDoc } from '@yaks/memory/vocab'
import { words as directoryWords } from './vocab.ts'
import { mail, phone } from './letters.ts'
import { git } from './git-worker.ts'
import { release } from './build.ts'
import {
  behind,
  links,
  machine,
  marks,
  provenance,
  relations,
  spine,
  storeFacets,
  toolFacets,
} from '@yaks/platform/config'

/** Directory configuration, with the hosted audit vocabulary when supplied. */
export let directoryConfigWith = (audit?: Plug): Config => ({
  numbers: true,
  plugins: [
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
        // platform suggested (@yaks/directory/friend-relationship, D-472).
        'decided',
        'proposed',
      ],
    },
    provenance,
    ...(audit ? [audit] : []),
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
    // on offer (@yaks/gallery/shared-skill), and each person's side of a friendship
    // (@yaks/directory/friend-relationship).
    ...machine(['person', 'persona', 'skill', 'relationship']),
    // How every Operator's calls are answered, on that base persona: the
    // platform's choice (operator-voice.ts).
    '@yaks/speech',
    '@yaks/id',
    '@yaks/alias',
    // Its tools would be listed on the connector, beside the Operator's own.
    // Nor `wake_brief` or `wake_run`: a schedule here asks for a sweep, never a
    // session or a person's call, and no worker takes either.
    {
      use: '@yaks/wake',
      facets: storeFacets,
      words: ['wake', 'snoozed', 'resurfaced', 'fired', 'watch', 'occurrence'],
    },
    '@yaks/doc',
    '@yaks/draft',
    // doc.body uses the blob keyword and graph hooks without artifact words.
    { use: '@yaks/blob', words: [] },
    { use: '@yaks/task', facets: ['vocab'], words: ['contains', 'requires'] },
    ...links,
    // A support thread (@yaks/feedback/support): a conversation whose messages are
    // comments, and the letter each message owes Shep, as each hour's
    // refusal report is one (refusals.ts), sent by
    // yak-letters through the platform's own sender so a mail outage
    // keeps the letter waiting rather than losing it.
    { use: '@yaks/inbox', facets: ['vocab'], words: ['conversation'] },
    mail,
    // A person's mobile number beside their address, the words they agreed
    // to before being texted, and the numbers their own connected phone
    // account holds (@yaks/connections/own-numbers), with the words each answers carrier
    // keywords in. The directory sends platform notices using the same text
    // queue an app uses. The Operator keeps its own conversations.
    phone,
    // Where a place is, as a geocoder answered it once for every space
    // (@yaks/maps/tools).
    { use: '@yaks/maps', facets: ['vocab'], words: ['geocode'] },
    // The browsers and phone apps a person allowed notifications on, and
    // each phone message Expo took until its receipt is read
    // (@yaks/operator/operator-alerting).
    '@yaks/push',
    // The passkeys a person signs in with (@yaks/identity/passkeys).
    '@yaks/passkey',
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
    {
      use: '@yaks/tunnel',
      words: ['tunnel', 'tunnel_trashed', 'machine_link'],
    },
    // Who has a sandbox in each space and until when it is awake
    // (sandbox.ts `awake`): what a space's plan counts and its erasure destroys.
    {
      use: '@yaks/sandbox',
      facets: ['vocab'],
      words: ['lent', 'lent_turn'],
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
    {
      use: '@yaks/connections',
      facets: toolFacets,
      // connection_mint waits for the door that checks its caller may use the
      // connection, and the form its bounds are set in (T-3881).
      words: Object.keys(connectionsDoc.$defs ?? {})
        .filter((name) => name != 'connection_mint'),
    },
    // The room of a chat connection's server its Operator hears in full
    // (chat.ts `choose`, `arrived`), and the servers a bot a space brought
    // is in (@yaks/chat/speaking `serves`). The messages themselves are the Operator's
    // to keep, not here.
    {
      use: '@yaks/chat',
      facets: ['vocab'],
      words: ['chat_hears', 'chat_serves'],
    },
    { use: '@yaks/mcp-client', facets: ['vocab'] },
    // Each call out through a `uses` link counted on it (outbound.ts).
    // Not `fetch`: nothing here asks for one, and no worker takes it.
    {
      use: '@yaks/egress',
      facets: ['vocab', 'graph'],
      words: ['calls', 'called', 'sent'],
    },
    '@yaks/secrets',
    // The pool's rows: the directory's effects (a deploy's Git commit, trash
    // delivery) are recorded beside the write and run after it, durably, so
    // no writer waits on them.
    {
      use: '@yaks/effects',
      facets: storeFacets,
      words: ['provisional', 'effect', 'effect_hour', 'lease'],
    },
    {
      use: '@yaks/tools',
      // Not `call_ready` or `call_woken`: a call here is claimed by the
      // request that writes it, and none is scheduled.
      words: [
        'content',
        'call',
        'result',
        'output',
        'refusal',
        'execution',
        'returned',
        'tool',
        'exception',
      ],
    },
    '@yaks/platform',
    // The model every Operator runs on (@yaks/operator/operator-model): the
    // base persona's `using`, naming a model row that carries its price, and
    // its `drops`: what an Operator has replied past leaves its context.
    {
      use: '@yaks/model',
      facets: ['vocab'],
      words: ['cost', 'model', 'price', 'provider'],
    },
    { use: '@yaks/session', facets: ['vocab'], words: ['using', 'drops'] },
    { use: '@yaks/openrouter', facets: ['vocab', 'effects'] },
    {
      use: '@yaks/platform',
      facets: ['vocab'],
      words: [
        'archetype',
        'retired',
        'referenced',
        'error',
        'blob',
        'attachment',
        // The hour's tool refusals, reported to Shep.
        'report_refusals',
        // What every Operator would write its people, tried and never sent.
        'outreach_trial',
        'outreach_batch',
        'outreach_letter',
        'outreach_written',
        'outreach_write',
        'outreach_read',
        // yaks.app's letters to its members and who unsubscribed from them
        // (@yaks/mail/member-letters).
        'member_letter',
        'member_letter_proof',
        'member_letter_sent',
        'member_letter_prove',
        'member_letter_send',
        'unsubscribed',
      ],
    },
    { use: '@yaks/directory', words: directoryWords },
    { use: '@yaks/visits', facets: ['vocab'], words: ['ad_report'] },
    { use: '@yaks/billing', with: { paidStatus: 'active' } },
    release,
    // Page views of yaks.app's own pages recorded for replay, one row a
    // view and a click, forgotten 90 days on by the daily `yak-replays` wake.
    '@yaks/replay',
    // Its tools are the connector's.
    { use: '@yaks/domains', facets: storeFacets },
    git,
    {
      use: '@yaks/identity',
      words: [
        'browser',
        'attribute_writes',
        'signin_email',
        'signin_removed',
      ],
    },
    ...behind,
  ],
})

/** The directory configuration for a host with no hosted audit plugin. */
export let directoryConfig: Config = directoryConfigWith()

/** How a directory journals once its recorded values are versions
 * (packages/store/journal-move.ts): who changed what as before, the values in
 * versions, and no branch or feed. */
export let directoryHistory = { versions: true, branches: false, feed: false }

/** A directory's config once it keeps versions. */
export let versioned = (config: Config): Config => ({
  ...config,
  plugins: config.plugins?.map((p) =>
    typeof p == 'object' && p.use == '@yaks/journal'
      ? { ...p, with: { ...p.with, ...directoryHistory } }
      : p
  ),
})
