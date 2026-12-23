// The regional serving copy's RPC and the marker on its authority reads.
import type { RegionalLease } from './regional-serving-copy.ts'

export let PAGE_ROUTE: string = 'x-yak-page-route'

export type RegionalAnswer = Pick<RegionalLease, 'revision' | 'until'> & {
  body: string
}
export type RegionalDoor = {
  regionalRead(key: string): Promise<RegionalAnswer | null>
  regionalPublish(
    lease: RegionalLease,
    key: string,
    body: string,
  ): Promise<boolean>
  regionalInvalidate(epoch: number): Promise<void>
}
