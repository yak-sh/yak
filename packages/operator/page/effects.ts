// Takes in what a person sent on their own host's conversation page
// (../box-conversation.ts). Whoever runs that host's sessions
// (@yaks/harness) answers it, as any session.
import type { Handlers } from '@yaks/effects'
import type { Host } from '@yaks/host'
import type { PageOptions } from '../page-options.ts'

export let effects = (host: Host, options: PageOptions = {}): Handlers => ({
  operator_arrive: async (event, _tx, _write, attempt) =>
    await (await import('../box-conversation.ts')).takeIn(
      host,
      options,
      event.entity.eid,
      attempt,
    ),
})
