/**
 * The Operator's store: a session's store, the conversations a person has with
 * their Operator and the work it does for them. yaks.app's Builder object
 * composes it, a person's session on the box names the same list (T-163657),
 * and a test composes it over memory (@yaks/operator/testing).
 *
 * @module
 */
import type { Config, Plug } from '@yaks/host/config'
import {
  mail as spaceMail,
  workers as spaceWorkers,
} from '@yaks/platform/space-letters'
import { words } from './vocab.ts'

/** The store's config, with what its host lends: the plugins only that host
 * can compose. */
export let operatorConfig = (lent: Plug[] = []): Config => ({
  // Only the kernel asks these routes. It vouches for the caller through
  // @yaks/operator's `arrived`; a session header cannot select another actor.
  facets: {
    routes: ['@yaks/api', '@yaks/context', '@yaks/operator'],
    ui: [],
    effects: { except: ['@yaks/persona'] },
  },
  authenticate: false,
  plugins: [
    // Its plugins' routes, asked by its kernel alone (./routes.ts). The graph
    // itself is asked through ./operator-api.ts, which screens what each person
    // reads, so @yaks/api's own doors stay shut.
    { use: '@yaks/api', with: { doors: false } },
    '@yaks/kernel',
    '@yaks/provenance',
    '@yaks/doc',
    // Its tasks and the questions it asks, and the space's goals and the work
    // that serves them, with their tools, which the Operator holds over the
    // store as its person reads it (@yaks/operator/operator-own).
    '@yaks/task',
    {
      use: '@yaks/design',
      facets: ['vocab'],
      words: ['design', 'review', 'architecture'],
    },
    // What a task copied in from another graph wears (./operator-kernel-door.ts),
    // and a row owed to a person's own machine, sent over the space's tunnel
    // (operator-runtime.ts `carry_send`).
    {
      use: '@yaks/reach',
      facets: ['vocab'],
      words: ['carried', 'carry', 'carry_send'],
    },
    // Rules kept as rows, such as one that carries new letters to a machine.
    {
      use: '@yaks/workflow',
      // A person's step acts as them (./operator-stored-step.ts).
      with: { authored: true },
      facets: ['vocab', 'graph', 'effects'],
      words: [
        'step',
        'workflow',
        'workflow_case',
        'made',
        'step_due',
        'step_run',
        'step_fire',
      ],
    },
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
    {
      use: '@yaks/spawn',
      with: { holds: false, starts: false },
    },
    // Its model calls, and the replies of the providers that answer them
    // (`operatorProviders`); a model an input names is a row from then on
    // (`requesting`).
    '@yaks/model',
    // Its rows take their prices from the directory's as a turn starts
    // (operator-runtime.ts `resolveModel`), so no wake refreshes them here.
    {
      use: '@yaks/openrouter',
      facets: ['vocab'],
      words: ['listed_price', 'price_refresh'],
    },
    // How its persona speaks on a call (operator-persona.ts).
    '@yaks/speech',
    '@yaks/anthropic',
    '@yaks/openai',
    // @yaks/wake runs a scheduled call once, as the person it is for.
    { use: '@yaks/tools', with: { callWoken: false } },
    // Where each day's requests went, tallied by an effect since no duty stands
    // here. It names every person's conversations, so it is nobody's to read
    // (@yaks/operator/operator-owner) but the admin's, whose inspector draws it.
    {
      use: '@yaks/spend',
      facets: ['vocab', 'graph', 'effects'],
      words: ['spend', 'untallied', 'tally_days'],
      with: { pooled: true },
    },
    // Its REPLs and their cells (@yaks/code-mode/repl-rows).
    '@yaks/code-mode',
    '@yaks/context',
    '@yaks/effects',
    '@yaks/edge',
    // The releases a task shipped (@yaks/session/changes).
    '@yaks/git',
    // The letters its Operator writes, sent by yak-letters running @yaks/mail's
    // `mail_post` (workers/yak metered.ts `spaceLetters`).
    spaceMail,
    // Its own words, and the `owner{person}` a person's reads are screened
    // by (@yaks/operator/vocab, @yaks/operator/graph).
    { use: '@yaks/operator', words: words },
    // A skill installed from another space keeps where it came from and the
    // version it took, and one someone outside yaks.app wrote keeps its
    // source and licence notice (@yaks/gallery/shared-skill).
    {
      use: '@yaks/platform',
      facets: ['vocab'],
      words: ['installed', 'upstream', 'build_slot'],
    },
    // The rounds a skill is compared and improved in (@yaks/operator/operator-trials),
    // which its public page shows (@yaks/gallery/skill-page), and the names a round's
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
    // series from 1 (@yaks/operator/operator-plan), and its tools take back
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
    // and what they may call (operator-runtime.ts `Wakes`).
    '@yaks/wake',
    '@yaks/topic',
    // What the platform's admin reads of every tracker's bugs, offered only to
    // an admin's turn (@yaks/operator/operator-own `administering`), and what
    // the host lends beside it.
    {
      use: '@yaks/tracker',
      facets: ['vocab', 'tools'],
      words: ['admin_errors', 'bug_list', 'bug_show'],
    },
    ...lent,
    // Bodies kept once by their address, in the store's own file.
    '@yaks/blob',
    // What was said, embedded and ranked by meaning. Its readers see different
    // rows, so a write is not answered with neighbours.
    { use: '@yaks/embedding', with: { reply: false } },
    // Rings its workers.
    { use: '@yaks/durable-object', facets: ['graph'] },
  ],
  workers: spaceWorkers,
})
