// The platform directory's graph configuration. A host lends the directory's
// storage and any runtime facets its deployment supports.
import type { Config, Plug } from '@yaks/host/config'
import { connectionsDoc } from '@yaks/connections/vocab'
import { memoryDoc } from '@yaks/memory/vocab'
import {
  addressed,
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

/** Directory configuration, with the hosted audit vocabulary when supplied. */
export let directoryConfigWith = (audit?: Plug): Config => ({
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
    // The model every Operator runs on (@yaks/operator/operator-model): the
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
})

/** The directory configuration for a host with no hosted audit plugin. */
export let directoryConfig: Config = directoryConfigWith()
