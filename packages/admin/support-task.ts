// A thread's feedback letters each file a task on the box (@yaks/mail
// `mail_task`). Their answer is given in the thread, not by mail, so
// completing the thread is what completes them. It archives the letters too, so
// a fixer whose task one of them joined no longer sees a person waiting
// (`waitingThreads`).

import type { Bundle, Comp, ReadTx } from '@yaks/graph'
import { short } from '@yaks/id'
import { footerThread, taskEid } from '@yaks/mail/work'
import { line } from '@yaks/query'
import type { SupportThread } from './api.ts'
import { INBOX, SENDER } from './support-scope.ts'

/** A completed thread's letters, archived, and the open tasks they filed,
 * completed. */
export let closing = async (
  tx: ReadTx,
  t: SupportThread,
): Promise<Bundle[]> => {
  if (!t.completed) return []
  let letters = await tx.read(
    line`.mail.from=${SENDER}&.mail.to=${INBOX}&.mail.verified=true&.doc.body~=${
      t.eid.slice(0, 8)
    }&.fields=doc.body`,
  )
  let filed = letters.filter((l) => {
    let own = footerThread(String((l.doc as Comp | undefined)?.body ?? ''))
    return own == t.eid || own == short(t.eid)
  })
  if (!filed.length) return []
  let tasks = await tx.get(filed.map((l) => taskEid(l.entity.eid)))
  let held = await tx.get(filed.map((l) => l.entity.eid))
  return [
    ...held.filter((b) => b.mail && !b.archived)
      .map((b) => ({ entity: b.entity, archived: {} })),
    ...tasks.filter((b) => b.task && !b.completed && !b.cancelled)
      .map((b) => ({ entity: b.entity, completed: {} })),
  ]
}
