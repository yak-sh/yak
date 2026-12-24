/**
 * Whose a step of yaks.app's funnel is (./funnel-step.ts) when its browser
 * says nothing of it: the platform owner's private window, or a browser of
 * ours beside it, carries no cookie and reads as a stranger's. What it shares
 * with the owner's signed-in browser is its network. So a page an owner of the
 * platform's space loads signed in keeps that network for a day, as a digest
 * under the session secret (./signin.ts `visitor`), and a signed-out step from
 * it counts apart. Only an owner's network is ever kept: a visitor's is
 * compared and forgotten.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { source } from '@yaks/workerd/rate'
import type { Directory } from '@yaks/platform/directory-client'
import { visitor } from '@yaks/identity/signin'
import type { Taker } from './view-point.ts'

/** How long an owner's network is remembered after a signed-in page. */
export let REMEMBERED: number = 86_400_000

/** What telling whose a step is needs: the directory, and the session secret
 * the digest is made under. */
export type Near = {
  dir: Pick<Directory, 'platform' | 'read' | 'role' | 'stamp'>
  secret?: string
}

let digestOf = (req: Request, { secret }: Near) =>
  secret ? visitor(secret, source(req)) : Promise.resolve('')

let eidOf = (digest: string) => identityEid('owner_network', [digest])

// Keep the network of a page `person` loaded, where they own the platform.
let remember = async (req: Request, person: string, near: Near) => {
  let digest = await digestOf(req, near)
  if (!digest) return
  let platform = await near.dir.platform()
  if (!platform || await near.dir.role(platform, person) != 'owner') return
  let until = new Date(Date.now() + REMEMBERED).toISOString()
  await near.dir.stamp({
    entities: [{
      entity: { eid: eidOf(digest) },
      owner_network: { digest, until },
    }],
  })
}

let remembered = async (req: Request, near: Near) => {
  let digest = await digestOf(req, near)
  if (!digest) return false
  let [row] = await near.dir.read(
    line`.entity.eid=${eidOf(digest)}&.owner_network`,
  ) as (Bundle & { owner_network?: { until: string } })[]
  return Date.parse(row?.owner_network?.until ?? '') > Date.now()
}

/**
 * Whose a step is, by who is signed in (`person`) and else by its network:
 * undefined is a stranger's, as far as anything tells. One whose network could
 * not be looked up is `untold`, never a stranger's, and the failure is
 * reported; nothing here throws.
 */
export let takerOf = async (
  req: Request,
  person: string | null,
  near: Near,
): Promise<Taker | undefined> => {
  try {
    if (person) await remember(req, person, near)
    else if (await remembered(req, near)) return 'owner_network'
  } catch (e) {
    caught(e, { request: 'funnel network' })
    if (!person) return 'untold'
  }
  return person ? 'signed_in' : undefined
}
