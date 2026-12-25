// An app store's letters, texts, chat messages and notices, and the worker that
// sends them (@yaks/host `workers`). Apart from ./config.ts, whose every
// vocabulary the worker needs none of.
import type { Config, Plug } from '@yaks/host/config'
import type { About } from '@yaks/host/workers'

/** @yaks/mail as an app's store composes it. */
export let mail: Plug = {
  use: '@yaks/mail',
  facets: ['vocab', 'graph', 'effects', 'tools'],
  with: { sender: { via: 'worker' } },
}

/** @yaks/phone as an app's store composes it: the people it texts and their
 * agreement, the texts it sends from its number and those that arrive at it. */
export let phone: Plug = {
  use: '@yaks/phone',
  facets: ['vocab', 'effects'],
  words: ['phone', 'sms_consent', 'text', 'text_post'],
  with: { sender: { via: 'worker' } },
}

/** The worker that sends them. `notice_post` is declared by an app's own
 * manifest (./notices-vocab.ts `noticeEffects`). */
export let workers: Config['workers'] = {
  letters: {
    realtime: true,
    plugins: [
      '@yaks/mail',
      '@yaks/phone',
      { use: '@yaks/platform', words: ['notice_post'] },
    ],
  },
}

/** What it has the code of. A store deploys first, so an effect is here, live,
 * before a store leaves it to this worker. */
export let able: Config['workers'] = {
  letters: {
    realtime: true,
    plugins: [
      ...workers!.letters.plugins,
      '@yaks/chat',
      { use: '@yaks/forms', words: ['form_post'] },
    ],
  },
}

/** Where an app's pages are served, from the address its letters leave under:
 * `<space>.<app>@<apex>`, or `<space>@<apex>` for the app that is the
 * space's home. */
/// siteOf('ward.app@yaks.app') -> 'https://ward.yaks.app/app/'
/// siteOf('ward@yaks.app') -> 'https://ward.yaks.app/'
/// siteOf(null) -> undefined
export let siteOf = (mail: string | null): string | undefined => {
  let [, name, apex] =
    /^([a-z0-9-]+(?:\.[a-z0-9-]+)?)@(.+)$/.exec(mail ?? '') ?? []
  let [space, app] = (name ?? '').split('.')
  return space ? `https://${space}.${apex}/${app ? `${app}/` : ''}` : undefined
}

/** What an app's store says of itself as it rings a worker: who pays for what
 * it sends, and the addresses it is sent from. */
export type AppAbout = About & {
  /** its own name, which a provider's notice about a letter comes back by */
  store: string
  app: string | null
  /** its own name while it runs a preview of the app, null otherwise: the
   * live app is told nothing of a preview's rows */
  preview: string | null
  space: string | null
  /** the address its letters leave from */
  mail: string | null
  /** its own number, empty for none */
  phone: string | null
  /** where the owner's copy of its mail goes, empty for none */
  bcc: string | null
}

/** Its owner's copy, as @yaks/mail's `bcc` option takes it. */
export let copied = (bcc: string | null): string[] => bcc ? [bcc] : []
