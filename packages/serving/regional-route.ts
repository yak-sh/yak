import {
  PAGE_ROUTE,
  type RegionalAnswer,
  type RegionalDoor,
} from '@yaks/durable-object/regional-door'
import { type Clock, system, within } from '@yaks/fp'
import {
  fenceRegionalCopies,
  REGIONAL_LEASE_MS,
  regionalAnswerFits,
  regionalLeaseCurrent,
} from '@yaks/durable-object/regional-serving-copy'

/** Private headers between the gateway, Site and the directory. */
export let EDGE_REGION = 'x-yak-edge-region'
export { PAGE_ROUTE }

export type Region = 'weur' | 'apac' | 'oc'
export let regionOf = (value: unknown): Region | undefined =>
  value === 'weur' || value === 'apac' || value === 'oc' ? value : undefined

export let edgeRegion = (request: Request): Region | undefined => {
  let { cf } = request as Request & { cf?: { continent?: string } }
  let continent = cf?.continent
  return continent === 'EU'
    ? 'weur'
    : continent === 'AS'
    ? 'apac'
    : continent === 'OC'
    ? 'oc'
    : undefined
}

/** Restrict a deployment's grants and reads to named spaces when configured. */
export let regionalSpace = (
  spaces: string | undefined,
  space: string,
): boolean =>
  spaces === undefined || spaces.split(',').some((s) => s.trim() === space)

export type {
  RegionalAnswer,
  RegionalDoor,
} from '@yaks/durable-object/regional-door'

/** Give the nearby copy a short head start. A missed deadline sends the
 * caller on to the authority and leaves the copy's lease alone. */
export let regionalLook = async (
  read: () => Promise<RegionalAnswer | null>,
  clock: Clock = system,
): Promise<{
  reachable: boolean
  answer: RegionalAnswer | null
}> => {
  let heard = await within(read().then((answer) => ({ answer })), 50, clock)
  let answer = heard?.answer
  return {
    reachable: heard !== null,
    answer: answer && regionalLeaseCurrent(answer.until, clock.now())
      ? answer
      : null,
  }
}

export type RegionalJournal = {
  epoch: number
  until: Partial<Record<Region, number>>
}

type InvalidationTimeout = {
  epoch: number
  calledAt: number | undefined
  until: number
}

type AuthorityOptions = {
  read(): RegionalJournal | undefined
  /** Durably record the journal before any grant leaves the authority. */
  write(journal: RegionalJournal): void
  committed(): number
  door(region: Region): RegionalDoor
  clock?: Clock
  failed?(error: unknown, region: Region, timeout?: InvalidationTimeout): void
}

/** The sole issuer. Holds cover every write of a regional route's source. */
export class RegionalAuthority {
  #holds = new Set<symbol>()
  #fencing?: Promise<void>

  constructor(private readonly options: AuthorityOptions) {}

  hold(): () => undefined {
    let turn = Symbol()
    this.#holds.add(turn)
    return (): undefined => void this.#holds.delete(turn)
  }

  async publish(
    region: Region,
    revision: number,
    key: string,
    body: string,
  ): Promise<boolean> {
    if (
      this.#holds.size || revision !== this.options.committed() ||
      !regionalAnswerFits(key, body)
    ) return false
    let { now } = this.options.clock ?? system
    let was = this.options.read() ?? { epoch: 0, until: {} }
    let until = was.until[region] ?? 0
    // Fills within the same window share a deadline. They cannot continually
    // push the start of an outage's drain forward.
    if (!regionalLeaseCurrent(until, now())) {
      until = now() + REGIONAL_LEASE_MS
      this.options.write({
        epoch: was.epoch,
        until: { ...was.until, [region]: until },
      })
    }
    return await this.options.door(region).regionalPublish(
      { epoch: was.epoch, revision, until },
      key,
      body,
    )
  }

  /** Revoke every lease granted so far. A fence asked while another runs
   * joins it: every write that asks holds the authority first (`hold`), so
   * nothing was granted since the running fence read its journal. */
  fence(): Promise<void> {
    return this.#fencing ??= this.#fence().finally(() => {
      this.#fencing = undefined
    })
  }

  async #fence() {
    let was = this.options.read()
    if (!was || !Object.keys(was.until).length) return
    let epoch = was.epoch + 1
    // Keep the deadlines until every grant is revoked or expires. A restart
    // between these writes must drain the same outstanding grants.
    this.options.write({ epoch, until: was.until })
    let regions = Object.keys(was.until) as Region[]
    let failures = new Set<Region>()
    let calledAt = new Map<Region, number>()
    let clock = this.options.clock ?? system
    let copies = regions.map((region) => ({
      until: was.until[region]!,
      invalidate: async () => {
        calledAt.set(region, clock.now())
        try {
          await this.options.door(region).regionalInvalidate(epoch)
        } catch (e) {
          failures.add(region)
          this.options.failed?.(e, region)
          throw e
        }
      },
    }))
    let revoked = await fenceRegionalCopies(copies, clock)
    revoked.forEach((ok, index) => {
      if (!ok && !failures.has(regions[index])) {
        this.options.failed?.(
          new Error(
            'Regional route lease expired before invalidation was confirmed',
          ),
          regions[index],
          {
            epoch,
            calledAt: calledAt.get(regions[index]),
            until: copies[index].until,
          },
        )
      }
    })
    this.options.write({ epoch, until: {} })
  }
}
