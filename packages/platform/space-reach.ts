// The host capabilities lent to the space tools.
import type { Comp } from '@yaks/graph'
import type { Payments } from '@yaks/host/payments'
import type { Who } from './caller.ts'
import type { Letter } from './directory-letter.ts'
import type { Directory } from './directory-client.ts'
import type { Space } from './directory-types.ts'
import type { Host } from './host.ts'
import type { Selling } from './sell.ts'
import type { LogoInput } from './space-logo.ts'
import type { Reach } from './tool-reach.ts'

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
  selling: () => Selling
}
