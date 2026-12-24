// The directory's letters, and the worker that sends them (@yaks/host
// `workers`): sign-in codes and the platform's notices, handed over by a
// process of their own, so no other work of the directory holds one up. Apart
// from ./directory-config.ts, whose every vocabulary the worker needs none of.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'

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
    'mail_post',
  ],
  with: { sender: { via: 'platform' } },
}

let workers: Config['workers'] = {
  letters: { realtime: true, plugins: ['@yaks/mail'] },
}

/** A directory's config with its letters left to the `letters` worker, which
 * the host's @yaks/durable-object options bind. */
export let lettered = (config: Config): Config => ({
  ...config,
  plugins: [
    ...config.plugins ?? [],
    { use: '@yaks/durable-object', facets: ['graph'] },
  ],
  workers,
})

// Imported when first rung, so a ring is answered before the code is read.
let load: Load =
  (async (plugin: string, facet: string) =>
    plugin != '@yaks/mail'
      ? null
      : facet == 'vocab'
      ? await import('@yaks/mail/vocab')
      : facet == 'effects'
      ? await import('@yaks/mail/effects')
      : null) as Load

/** The `letters` Worker, given its environment. */
export let letters = <Env extends object>(
  given: (env: Env) => Rung,
): Working<Env> =>
  rung(
    'letters',
    { stacks: { directory: { plugins: [mail], workers } } },
    load,
    given,
  )
