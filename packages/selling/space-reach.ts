// The host capabilities lent to the space tools.
import type { Comp } from '@yaks/graph'
import type { Payments } from '@yaks/host/payments'
import type { Who } from '@yaks/platform/caller'
import type { Letter } from '@yaks/mail/directory-letter'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { LogoInput } from '@yaks/blob/space-logo'
import type { Reach } from '@yaks/platform/tool-reach'

type Seat = { space: Space; who: Who }

/** One signed-in person's space operations, including retained trash. */
export type SpaceReach = {
  host: Host
  person: string
  caller: Who
  dir: Pick<
    Directory,
    | 'apps'
    | 'at'
    | 'byline'
    | 'domainOrders'
    | 'emailAt'
    | 'formerly'
    | 'hideBadge'
    | 'showSpaceName'
    | 'hosts'
    | 'lines'
    | 'members'
    | 'mint'
    | 'nameAt'
    | 'owners'
    | 'read'
    | 'recognition'
    | 'recognize'
    | 'rename'
    | 'role'
    | 'space'
    | 'spaceRoom'
    | 'spaces'
    | 'storesMore'
    | 'welcome'
    | 'zones'
    | 'stamp'
  >
  own: (args: Comp) => Promise<Seat>
  bin: (args: Comp) => Promise<Seat>
  /** the call is one its person approved, run as whoever approved it */
  approved: boolean
  /** file the call with the space's Operator, which asks an owner to approve
   * it, and answer what it said; absent where no Operator asks */
  ask?: (space: Space, tool: string, args: Comp) => Promise<string>
  minted: (eid: string) => Promise<Space>
  reported: (space: Space | undefined) => void
  attachment: Reach['attachment']
  logo: (
    space: Space,
    input: LogoInput | null,
    who: Who,
  ) => Promise<string | undefined>
  trash: (space: Space, who: Who) => Promise<void>
  restore: (space: Space, who: Who) => Promise<void>
  eraseTicket?: (space: Space, forever: boolean) => Promise<string>
  mail: (letter: Letter) => Promise<unknown>
  payments: () => Promise<Payments>
}
