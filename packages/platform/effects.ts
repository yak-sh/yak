// The effects a hosted app's store owes that are this package's own:
// `notice_post`, a posted notice sent to its confirmed subscribers, in a store
// whose app declares notices and whose host lends what they are sent with.
import type { Handlers } from '@yaks/effects'
import { noticeEnabled } from './notices-vocab.ts'
import type { Noticing } from './notices.ts'

/** What a host lends this package's effects. */
export type Lent = { noticing?: Noticing }

export let effects = (_host: unknown, { noticing }: Lent = {}): Handlers =>
  noticing && noticeEnabled(noticing.graph.vocab)
    ? {
      notice_post: async (...args) =>
        await (await import('./notices.ts')).noticePost(noticing)(...args),
    }
    : {}
