// The connector's space tools. The host lends identity, admission and I/O;
// the tool decides what to change and what a person needs to hear back.
import type { Comp } from '@yaks/graph'
import type { Runs } from '@yaks/graph/tools'
import type { Payments } from '@yaks/host/payments'
import type { Who } from './caller.ts'
import type { Letter } from './directory-letter.ts'
import type { Directory } from './directory.ts'
import type { Space } from './directory-types.ts'
import type { Host } from './host.ts'
import type { Selling } from './sell.ts'
import type { LogoInput } from './space-logo.ts'
import { runs as settings } from './space-settings-tools.ts'
import { runs as selling } from './space-selling-tools.ts'
import { runs as trash } from './space-trash-tools.ts'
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

/** The implementations for yak/spaces. */
export let runs = (
  _host: unknown,
  { reach }: { reach: { spaces: SpaceReach } },
): Runs => ({
  ...settings(reach.spaces),
  ...trash(reach.spaces),
  ...selling(reach.spaces),
})
