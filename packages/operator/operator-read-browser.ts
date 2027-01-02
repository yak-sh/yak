import { anySignal, sleep } from '@yaks/fp'

let PAUSES = [1000, 2000, 4000, 8000]

/** Read a conversation, retrying a lost or failed answer. Each attempt has
 * its own request id and carries the first attempt's id for the tracker. */
export let readConversation = async (
  url: string,
  what: string,
  signal: AbortSignal,
  {
    fetch: send = globalThis.fetch,
    wait = sleep,
    timeout = 10_000,
  }: {
    fetch?: typeof globalThis.fetch
    wait?: typeof sleep
    timeout?: number
  } = {},
): Promise<unknown> => {
  let first = crypto.randomUUID()
  for (let i = 0;; i++) {
    let pause = PAUSES[i]
    signal.throwIfAborted()
    let response
    try {
      response = await send(url, {
        headers: {
          'x-yak-page-request': i == 0 ? first : crypto.randomUUID(),
          'x-yak-page-retry': `${first}:${i + 1}:${PAUSES[i - 1] ?? 0}`,
        },
        signal: anySignal([signal, AbortSignal.timeout(timeout)]),
      })
      if (response.ok) return await response.json()
    } catch (error) {
      if (signal.aborted || pause == null || error instanceof SyntaxError) {
        throw error
      }
    }
    if (response && !response.ok) {
      if (response.status < 500 || pause == null) {
        let said = await response.text().catch(() => '')
        throw new Error(
          `${what} could not be read: ${response.status} ${said.slice(0, 500)}`,
        )
      }
      void response.body?.cancel().catch(() => {})
    }
    await wait(pause, signal)
  }
}
