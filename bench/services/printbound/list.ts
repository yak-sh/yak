import { expire } from '@yaks/effects'
import { type Bundle, eidOf, type Graph, Stale, token } from '@yaks/graph'
import { absent, and, eq, line } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }

export let vocab = loadVocab(doc)
let id = eidOf(doc, 'signup')
let at = (now: number) => new Date(now).toISOString()

export type Subscriber = { email: string; unsubscribe_token: string }

type Signup = {
  email: string
  source: string
  utm: string | null
  ip_hash: string | null
  user_agent: string | null
}

let guarded = async (g: Graph, batch: Bundle[]) => {
  try {
    await g.apply(batch)
    return true
  } catch (error) {
    if (error instanceof Stale) return false
    throw error
  }
}

export let captureSignup = async (
  g: Graph,
  { ip_hash, user_agent, ...signup }: Signup,
  now = Date.now(),
) => {
  let entity = { eid: id(signup.email) }
  let [prior] = await g.get([entity.eid], ['signup', 'unsubscribed'])
  if (prior && !prior.unsubscribed) return { created: false }
  let unsubscribe_token = crypto.getRandomValues(new Uint8Array(16)).toHex()
  let created = await guarded(g, [
    prior
      ? {
        entity,
        signup: { unsubscribe_token },
        unsubscribed: null,
        $was: { signup: { '': token(prior.signup) } },
      }
      : {
        entity,
        signup: { ...signup, at: at(now), unsubscribe_token },
        triage: ip_hash || user_agent ? { ip_hash, user_agent } : null,
        $was: { entity: { eid: null } },
      },
  ])
  return { created }
}

export let unsubscribe = async (g: Graph, key: string, now = Date.now()) => {
  if (!key) return
  let [row] = await g.read(
    and(eq('signup.unsubscribe_token', key), absent('unsubscribed')),
  )
  if (row) {
    await guarded(g, [{
      entity: row.entity,
      unsubscribed: { at: at(now) },
      $was: {
        signup: { unsubscribe_token: token(key) },
        unsubscribed: { at: null },
      },
    }])
  }
}

let recipient = ({ signup }: Bundle): Subscriber => {
  let { email, unsubscribe_token } = signup as Subscriber
  return { email, unsubscribe_token }
}

export let activeSubscribers = async (g: Graph) =>
  (await g.read('.signup !unsubscribed .order=signup.at')).map(recipient)

export let pendingGuideEmails = async (
  g: Graph,
  limit: number,
  now = Date.now(),
) =>
  (await g.read(
    line`.signup.at>"7d ago" !unsubscribed !guide_email .order=signup.at .limit=${limit}`,
    { now },
  )).map(recipient)

export let claimGuideEmail = async (
  g: Graph,
  email: string,
  now = Date.now(),
  expectedToken?: string,
) => {
  let [row] = await g.get([id(email)], ['signup'])
  if (!row?.signup) return false
  let key = expectedToken ?? (row.signup as Subscriber).unsubscribe_token
  return guarded(g, [{
    entity: row.entity,
    guide_email: { at: at(now) },
    $was: {
      signup: { unsubscribe_token: token(key) },
      unsubscribed: { at: null },
      guide_email: { at: null },
    },
  }])
}

export let releaseGuideEmail = async (g: Graph, email: string) => {
  await g.apply([{ entity: { eid: id(email) }, guide_email: null }])
}

export let expireTriage = (g: Graph, now = Date.now()) => expire(g, { now })
