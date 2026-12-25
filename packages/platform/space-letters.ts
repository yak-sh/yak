// The letters and chat messages of a space's Operator, and the worker that
// sends them (@yaks/host `workers`). Apart from the Operator's own config, whose
// every vocabulary the worker needs none of.
import type { Config, Plug } from '@yaks/host/config'

/** @yaks/mail as an Operator's store composes it. */
export let mail: Plug = {
  use: '@yaks/mail',
  facets: ['vocab', 'graph', 'tools', 'effects'],
  with: { sender: { via: 'operator' } },
}

/** The worker that sends them. */
export let workers: NonNullable<Config['workers']> = {
  letters: {
    realtime: true,
    plugins: [
      { use: '@yaks/mail', words: ['mail_post'] },
      { use: '@yaks/chat', words: ['chat_post'] },
    ],
  },
}
