// The queues a Worker consumes, as its config names them and as Cloudflare
// has them. Wrangler attaches the consumers a config names and never detaches
// one it stopped naming, and Cloudflare then refuses every upload whose code
// dropped the `queue` handler too: on 2026-12-25 yak-git went from a queue to
// a service binding and its next build could not deploy.
import { stripVTControlCharacters } from 'node:util'
import { parse } from 'smol-toml'
import { type Account, accountUrl, answered, replied, resent } from './api.ts'

type Queues = { queues?: { consumers?: { queue: string }[] } }

/// consumed('[[queues.consumers]]\nqueue="a"') -> ['a']
/// consumed('[[queues.consumers]]\nqueue="a"\n[env.s]\nname="w"', 's') -> []
/** The queues a config's Worker consumes in an environment. As in Wrangler,
 * an environment inherits none. */
export let consumed = (toml: string, env?: string): string[] => {
  let config = parse(toml) as Queues & { env?: Record<string, Queues> }
  let { queues } = (env ? config.env?.[env] : config) ?? {}
  return (queues?.consumers ?? []).map(({ queue }) => queue)
}

/// handlerless('Queue handler is missing. Please see our docs [code: 11001]') -> true
/// handlerless('Uncaught ReferenceError: x is not defined [code: 10021]') -> false
/** Whether Cloudflare refused an upload because the Worker still consumes a
 * queue and the upload has no `queue` handler. This reads Wrangler's own
 * output; a failed build's report (./builds) rewrites it as `[code 11001]`. */
export let handlerless = (output: string): boolean =>
  /\[code: 11001\]/.test(stripVTControlCharacters(output))

// Cloudflare's API reference names a consumer's Worker `script_name`; Wrangler
// reads `script`, or `service` for one attached to an environment.
type Consumer = {
  consumer_id: string
  type?: string
  script_name?: string
  script?: string
  service?: string
}

type Queue = {
  queue_id: string
  queue_name: string
  consumers?: Consumer[]
}

let consumes = (
  { type, script_name, script, service }: Consumer,
  name: string,
) => type == 'worker' && [script_name, script, service].includes(name)

/** Detach the Worker `name` from every queue but those in `keep`, and answer
 * the queues it was detached from. The queues and their messages stay. */
export let detach = async (
  env: Account,
  name: string,
  keep: string[],
  headers: HeadersInit,
): Promise<string[]> => {
  let send = (path: string, method = 'GET') =>
    resent(
      accountUrl(env, `/queues${path}`),
      { method, headers },
      { timeout: 30_000, patient: true },
    )
  let queues: Queue[] = []
  for (let page = 1, pages = 1; page <= pages; page++) {
    let { result, result_info } = await replied(await send(`?page=${page}`))
    queues.push(...result as Queue[])
    pages = result_info?.total_pages ?? 1
  }
  let gone: string[] = []
  for (let { queue_id, queue_name, consumers = [] } of queues) {
    if (keep.includes(queue_name)) continue
    for (let consumer of consumers) {
      if (!consumes(consumer, name)) continue
      await answered(
        await send(`/${queue_id}/consumers/${consumer.consumer_id}`, 'DELETE'),
      )
      gone.push(queue_name)
    }
  }
  return gone
}

/** Run a deploy step, and when Cloudflare refuses it as {@link handlerless},
 * run it again once `release` has detached the queues the config dropped. A
 * step that detached none keeps its refusal: its config still names a queue
 * its code no longer handles. */
export let consuming = async <T extends { code: number; output: string }>(
  step: () => Promise<T>,
  release: () => Promise<string[]>,
  note: (line: string) => void = console.log,
): Promise<T> => {
  let result = await step()
  if (!result.code || !handlerless(result.output)) return result
  let gone = await release()
  if (!gone.length) return result
  note(`detached from ${gone.join(', ')}, which its config no longer consumes`)
  return await step()
}
