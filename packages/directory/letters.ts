// The directory's letters and texts, and the worker that sends them, every app
// store's and every Operator's (@yaks/platform/app-letters,
// @yaks/platform/space-letters, @yaks/host `workers`): sign-in codes and the platform's notices, handed over by a
// process of their own, so no other work of the directory holds one up. Apart
// from ./directory-config.ts, whose every vocabulary the worker needs none of.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'
import * as app from '@yaks/platform/app-letters'
import * as space from '@yaks/platform/space-letters'

/** @yaks/mail as the directory composes it. */
export let mail: Plug = {
  use: '@yaks/mail',
  facets: ['vocab', 'graph', 'effects'],
  words: [
    'notified',
    'mail',
    'deliver',
    'delivered',
    'bounced',
    'complained',
    'mail_post',
  ],
  with: { sender: { via: 'platform' } },
}

/** @yaks/phone as the directory composes it. */
export let phone: Plug = {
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
}

/** The worker that sends them (./staffed.ts). */
export let workers: Config['workers'] = {
  letters: { realtime: true, plugins: ['@yaks/mail', '@yaks/phone'] },
}

// Imported when first rung, so a ring is answered before the code is read.
let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/mail/vocab': () => import('@yaks/mail/vocab'),
  '@yaks/mail/effects': () => import('@yaks/mail/effects'),
  '@yaks/phone/vocab': () => import('@yaks/phone/vocab'),
  '@yaks/phone/effects': () => import('@yaks/phone/effects'),
  '@yaks/chat/vocab': () => import('@yaks/chat/vocab'),
  '@yaks/chat/effects': () => import('@yaks/chat/effects'),
  '@yaks/forms/vocab': () => import('@yaks/forms/vocab'),
  '@yaks/forms/effects': () => import('@yaks/forms/effects'),
  '@yaks/platform/vocab': async () => ({
    docs: [(await import('@yaks/mail/notices-vocab')).anyNotice],
  }),
  '@yaks/platform/effects': () => import('@yaks/mail/notice-post'),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `letters` Worker, given its environment. */
export let letters = <Env extends object>(
  given: (env: Env) => Rung,
): Working<Env> =>
  rung(
    'letters',
    {
      stacks: {
        directory: { plugins: [mail, phone], workers },
        app: {
          plugins: [
            app.mail,
            app.phone,
            '@yaks/platform',
            '@yaks/chat',
            '@yaks/forms',
          ],
          workers: app.workers,
        },
        space: { plugins: [space.mail, '@yaks/chat'], workers: space.workers },
      },
    },
    load,
    given,
  )
