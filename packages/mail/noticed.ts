// A provider's notice about letters, for a host that keeps many graphs: a
// verified receipt goes to the graph the letter's tags name, and letters the
// provider received go to the host's inbox. The provider's API ids stay
// outside those graphs; only RFC Message-IDs land. A failure of the host's
// throws, so the provider tries again.
import type { Graph } from '@yaks/graph'
import { type Incoming, type Notices, Unsigned } from '@yaks/host/senders'
import { receipted, unsent } from './receipts.ts'
import { taggedStore } from './sending.ts'

type Letters = Pick<Graph, 'get' | 'apply'>

/** What a host lends the notices of the letters it carries. */
export type NoticeHost = {
  /** the readers its providers lend, by the provider's name */
  notices: Readonly<Record<string, Notices>>
  /** queue an authenticated arrival that is still to be retrieved */
  pending?: (email: string, request: Request) => Promise<unknown>
  received: (letters: Incoming[]) => Promise<unknown>
  /** the graph of the Operator a letter was tagged with */
  operator: (space: string) => Letters
  /** the graph of the store a letter was tagged with */
  store: (name: string) => Letters
  caught: (error: unknown, about: Record<string, string | undefined>) => void
}

/** Answer the notice a provider posted, `via` its name. */
export let noticed = async (
  request: Request,
  via: string,
  host: NoticeHost,
): Promise<Response> => {
  let ok = () => Response.json({ ok: true })
  let telling = async (
    run: () => Promise<unknown>,
    about: Record<string, string | undefined>,
  ) => {
    try {
      await run()
    } catch (error) {
      host.caught(error, { ...about, provider: via })
      throw error
    }
  }
  if (!Object.hasOwn(host.notices, via)) {
    return new Response(null, { status: 404 })
  }
  if (request.method != 'POST') return new Response(null, { status: 405 })
  let original = host.pending ? request.clone() as Request : undefined
  let arrived
  try {
    arrived = await host.notices[via](request)
  } catch (error) {
    if (!(error instanceof Unsigned)) throw error
    return Response.json({ error: error.message }, { status: 401 })
  }
  let { pending, letters, receipt, tags } = arrived
  if (pending) {
    if (!original) throw new Error('No queue takes arrivals to retrieve here')
    await host.pending!(pending, original)
    return ok()
  }
  if (letters) {
    await telling(() => host.received(letters), {
      request: 'mail arrival',
      domain: letters[0]?.to.split('@').pop(),
    })
    return ok()
  }
  if (!receipt) return ok()
  let store = taggedStore(tags)
  let about = { request: 'mail receipt', letter: receipt.letter }
  let changed: boolean | undefined
  if (tags?.yak_operator) {
    changed = await receipted(host.operator(tags.yak_operator), receipt)
  } else if (store) {
    await telling(async () => {
      changed = await receipted(host.store(store), receipt)
    }, { ...about, store })
  }
  let failure = changed && unsent(receipt)
  if (failure) host.caught(failure, { ...about, store, provider: via })
  return ok()
}
