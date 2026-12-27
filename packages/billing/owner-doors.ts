/** What a host lends the doors an owner of the platform's space sets a space's
 * or a person's terms at: a plan (./plan-door.ts), a comp (./comp-door.ts), an
 * allowance of free spaces (./free-spaces-door.ts) and an invite's credit
 * (./invite-credit-door.ts). The ordinary graph door cannot write these
 * stamped properties; each door vouches for them, to that owner alone. */
import type { Bundle } from '@yaks/graph'
import type { Directory } from '@yaks/platform/directory-client'
import type { Role } from '@yaks/platform/directory-types'
import type { Billing } from './billing-host.ts'

export type OwnerDoors = Omit<Billing, 'directory'> & {
  directory: () => Directory
  /** who is asking, with the role `role` gives them */
  who: (
    req: Request,
    role: (person: string) => Promise<Role | null>,
  ) => Promise<{ person: string | null; role: Role | null }>
  /** write as the owner who asked */
  write: (mutation: { entities: Bundle[] }, by: string) => Promise<Bundle[]>
}

export let refusal = (
  status: number,
  code: string,
  message: string,
): Response => Response.json({ error: { code, message } }, { status })
