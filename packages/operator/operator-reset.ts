// The end of a space's Operator's incarnation: its storage emptied when the
// space is deleted, and put back to a moment when the space is restored.
import type { Door } from '@yaks/durable-object/door'
import { clearStorage, type DurableStorage } from '@yaks/durable-object/sql'
import {
  onceRead,
  restart,
  type Restartable,
} from '@yaks/workerd/worker-version'

/** What the work under way when its space was deleted fails with: a reset's
 * words, so the instance reports none of it and a caller sends it again. */
export let WIPED = 'Durable Object reset because its space was deleted'

/** Empty an object's storage, its alarm first, so no incarnation wakes to
 * plant a store for a space that no longer exists. */
export let emptied = async (
  storage: DurableStorage & {
    deleteAll(): Promise<void>
    deleteAlarm?: () => Promise<void>
  },
): Promise<void> => {
  await storage.deleteAlarm?.()
  await clearStorage(storage)
}

/** `wipe`, answered, and the incarnation ended once the answer is had: what
 * it had opened knows the file before it was emptied. */
export let wipedAnswer = async (
  ctx: Restartable,
  wipe: () => Promise<void>,
): Promise<Response> => {
  await wipe()
  return onceRead(Response.json({ ok: true }), () => restart(ctx, WIPED))
}

/** The Operator's `/restore` and `/restart` as a restore asks them: a
 * restart's reset is its answer, and the restarted object is then told to
 * take up what its restored rows owe, since the alarm put back with them is
 * not scheduled. */
export let recovery = ({ send, revive, report }: {
  send: (
    path: string,
    init?: RequestInit,
    headers?: Record<string, string>,
  ) => Promise<Response>
  revive: () => Promise<void>
  report: (error: unknown) => void
}): Pick<Door, 'consume'> => ({
  consume: async (path, read, init, headers) => {
    try {
      return await read(
        await send(path, init as RequestInit, headers as never),
      )
    } finally {
      if (path == '/restart') await revive().catch(report)
    }
  },
})
