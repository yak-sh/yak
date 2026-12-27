// Every session handler a host binds, in one place: transcripts advanced
// (./run.ts), a person's comment taken up (./start.ts) and sessions titled
// (./title.ts). A host gives each its data, and leaves none out.
import type { Handlers } from '@yaks/effects'
import type { Graph } from '@yaks/graph'
import { handoffReply } from './mail-reply.ts'
import { type Runner, running } from './run.ts'
import { type Starting, starting } from './start.ts'
import { type Titles, titling } from './title.ts'
import type { Telling } from './watch.ts'

/** What a host lends its sessions. */
export type Handling = {
  /** how a step is taken, and by whom */
  runner: Runner | Promise<Runner>
  /** the runner one transcript is answered with (./run.ts `running`) */
  scope?: Parameters<typeof running>[2]
  /** what a session started on a comment opens with, and how many may be at
   * work at once */
  starts: Starting
  /** how a task's watchers hear it change here (./watch.ts) */
  telling?: Telling
  /** the model that titles a session */
  titles: Titles
}

/**
 * The handlers of every session effect, over what the host lends.
 *
 * ```ts
 * import { handling } from '@yaks/session'
 *
 * // fx.handle(handling(graph, { runner, starts: { opening }, titles }))
 * ```
 */
export let handling = (
  g: Graph,
  { runner, scope, starts, telling, titles }: Handling,
): Handlers => ({
  ...running(g, runner, scope, telling),
  ...starting(g, starts, telling?.bus),
  ...titling(g, titles),
  ...g.vocab.comp('mail')
    ? {
      session_mail_reply: (e) => handoffReply(g, e.entity.eid),
    }
    : {},
})
