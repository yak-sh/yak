// The directory's upkeep and the worker that does it (@yaks/host `workers`):
// what its schedules owe the meters, plans and numbers its spaces hold
// (@yaks/billing/effects), its trash and its kill sweep, and what its writes owe
// the edge and its seats (./effects.ts); and, done by its host (./relay.ts),
// yaks.app's letters and reports, its samples, icons and splashes. It does what
// each app's store owes outside itself too (@yaks/platform/app-upkeep). A slow
// phone company or a long sweep
// holds up nothing else the directory owes.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import type { Lent as Billing } from '@yaks/billing/effects'
import type { Lent as Directory } from './effects.ts'
import { type Relay, relayed } from './relay.ts'
import * as app from '@yaks/platform/app-upkeep'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'

let billing: Plug = { use: '@yaks/billing', facets: ['vocab', 'effects'] }
let OWN = [
  'collect_trash',
  'send_erasures',
  'run_backup',
  'report_kills',
  'check_alarms',
  'purge_pages',
  'tell_seats',
  'revoke_softphones',
]
// What each plugin declares that the host does.
let RELAYED: Record<string, string[]> = {
  '@yaks/directory': [
    'notify_trash',
    'make_sample',
    'clear_sample',
    'clear_face_templates',
    'sweep_install',
    'remind_gallery',
    'app_icon_draw',
    'app_splash_draw',
  ],
  '@yaks/platform': [
    'member_letter_prove',
    'member_letter_send',
    'outreach_write',
    'outreach_read',
    'report_refusals',
  ],
  '@yaks/push': ['push_receipts'],
  '@yaks/replay': ['forget_replays'],
  '@yaks/embedding': ['embed_texts'],
}
// A batch sent twice is paid for twice.
let ONCE = ['outreach_write']
let relays = (plugin: string) => ({
  effects: (_host: unknown, { relay }: { relay?: Relay }) =>
    relay
      ? relayed(
        relay,
        [
          ...RELAYED[plugin],
          ...plugin == '@yaks/platform' ? app.relayed : [],
        ],
        ONCE,
      )
      : {},
})
let directory: Plug = {
  use: '@yaks/directory',
  facets: ['vocab', 'effects'],
  words: [...OWN, ...RELAYED['@yaks/directory']],
}
let others: Plug[] = ['@yaks/platform', '@yaks/push', '@yaks/replay'].map(
  (use) => ({ use, facets: ['vocab', 'effects'], words: RELAYED[use] }),
)
let embedding: Plug = {
  use: '@yaks/embedding',
  facets: ['vocab', 'effects'],
  words: RELAYED['@yaks/embedding'],
}

/** The worker that does it (./staffed.ts). */
export let workers: Config['workers'] = {
  upkeep: {
    plugins: [
      '@yaks/billing',
      directory,
      ...others,
      embedding,
      '@yaks/openrouter',
    ],
  },
}

let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/openrouter/vocab': () => import('@yaks/openrouter/vocab'),
  '@yaks/openrouter/effects': () => import('@yaks/openrouter/effects'),
  '@yaks/billing/vocab': () => import('@yaks/billing/vocab'),
  '@yaks/billing/effects': () => import('@yaks/billing/effects'),
  '@yaks/directory/vocab': () => import('./vocab.ts'),
  '@yaks/directory/effects': async () => {
    let { effects } = await import('./effects.ts')
    return {
      effects: (host: unknown, lent: Directory & { relay: Relay }) => ({
        ...effects(host, lent),
        ...relays('@yaks/directory').effects(host, lent),
      }),
    }
  },
  // The directory's words of it, and an app store's.
  '@yaks/platform/vocab': async () => ({
    docs: (await Promise.all([
      import('@yaks/blog/vocab'),
      import('@yaks/mail/letters-vocab'),
      import('@yaks/mail/outreach-vocab'),
      import('@yaks/tracker/refusals-vocab'),
      import('@yaks/platform/app-vocab').then(({ appsDoc, kernelDoc }) => ({
        docs: [kernelDoc, appsDoc],
      })),
    ])).flatMap(({ docs }) => docs),
  }),
  // Each stack gets the handlers of what it is lent, and runs those its own
  // entry names.
  '@yaks/platform/effects': async () => {
    let { effects } = await import('./effects.ts')
    return {
      effects: (host: unknown, lent: Directory & { relay?: Relay }) => ({
        ...effects(host, lent),
        ...relays('@yaks/platform').effects(host, lent),
      }),
    }
  },
  '@yaks/push/vocab': () => import('@yaks/push/vocab'),
  '@yaks/push/effects': () => Promise.resolve(relays('@yaks/push')),
  '@yaks/replay/vocab': () => import('@yaks/replay/vocab'),
  '@yaks/replay/effects': () => Promise.resolve(relays('@yaks/replay')),
  '@yaks/embedding/vocab': () => import('@yaks/embedding/vocab'),
  '@yaks/embedding/effects': () => Promise.resolve(relays('@yaks/embedding')),
  '@yaks/forms/vocab': () => import('@yaks/forms/vocab'),
  '@yaks/forms/effects': () => import('@yaks/forms/effects'),
  '@yaks/rtc/vocab': () => import('@yaks/rtc/vocab'),
  '@yaks/rtc/effects': () => import('@yaks/rtc/effects'),
  '@yaks/identity/vocab': () => import('@yaks/identity/vocab'),
  '@yaks/identity/effects': async () => {
    let { registering } = await import('@yaks/identity/attribution-effects')
    return {
      effects: (
        _host: unknown,
        { register }: { register: (via: string) => Promise<unknown> },
      ) => registering(register),
    }
  },
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `upkeep` Worker, given its environment and what each plugin is lent. */
export let upkeepWorker = <Env extends object>(
  given: (env: Env) => Omit<Rung, 'options'> & {
    billing: Billing
    directory: Pick<
      Directory,
      'trash' | 'erasures' | 'backup' | 'kills' | 'pages' | 'seats'
    >
    relay: Relay
  },
): Working<Env> =>
  rung(
    'upkeep',
    {
      stacks: {
        directory: {
          plugins: [
            billing,
            directory,
            ...others,
            embedding,
            '@yaks/openrouter',
          ],
          workers,
        },
        app: { plugins: app.plugins, workers: app.workers },
      },
    },
    load,
    (env) => {
      let { billing, directory, relay, ...rest } = given(env)
      let lent: Record<string, object> = {
        '@yaks/billing': billing,
        '@yaks/directory': {
          ...directory,
          ...directory.erasures && {
            erasures: {
              exclude: (event) => directory.erasures!.exclude(event),
              report: (error) =>
                (rest.report ?? console.error)(error, 'backup erasure'),
            } satisfies Directory['erasures'],
          },
          ...directory.backup && {
            backup: { step: () => directory.backup!.step() },
          },
          alarms: {
            children: rest.children,
            report: (error: unknown, store: string) =>
              (rest.report ?? console.error)(error, `alarm check ${store}`),
          },
        },
      }
      return {
        ...rest,
        options: (plugin, said) => ({ ...said, ...lent[plugin], relay }),
      }
    },
  )
