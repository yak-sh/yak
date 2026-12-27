// A managed browser (@yaks/browser/managed) holds its most cost for each stretch
// it runs, in the same ledger as a model call, and settles what it used.
import { BrowserActionError } from '@yaks/browser'
import {
  BROWSER_INCREMENT,
  BROWSER_RECEIPT_WAIT,
  managedBrowserDollars,
} from '@yaks/browser/managed'
import type { Lease } from '@yaks/browser/managed-wire'
import { identityEid } from '@yaks/graph'
import { ModelError } from '@yaks/model'
import type { Space } from '@yaks/platform/directory-types'
import { type Ledger, reservation, reserved, settled } from './model-spend.ts'

let incrementId = (run: string, number: number | undefined) =>
  number == null ? run : identityEid('browser_spend', [run, String(number)])

/** Hold the most a run's next stretch can cost, once however often asked. */
export let reserveBrowser = async (
  ledger: Ledger,
  space: Space,
  lease: Lease,
  { increment, until, now }: { increment: number; until: number; now: number },
): Promise<void> => {
  let dollars = managedBrowserDollars(
    BROWSER_INCREMENT,
    BROWSER_INCREMENT,
    350,
  )
  let id = incrementId(lease.id, increment)
  try {
    await reserved(ledger, space, () => ({ dollars }), id, {
      source: 'browser',
      person: lease.person,
      now: new Date(now),
      until: new Date(until + BROWSER_RECEIPT_WAIT),
      likely: dollars,
    })
  } catch (error) {
    if (error instanceof ModelError) {
      if (
        ['limit', 'submitted'].includes(error.code) &&
        await reservation(ledger, id)
      ) return
      if (error.code == 'limit') {
        throw new BrowserActionError(
          `Browser budget reached. ${error.message}`,
        )
      }
    }
    throw error
  }
}

/** Settle a stretch, or a run held whole, at what it cost. */
export let settleBrowser = (
  ledger: Ledger,
  run: string,
  increment: number | undefined,
  dollars: number,
): Promise<boolean> => settled(ledger, incrementId(run, increment), dollars)
