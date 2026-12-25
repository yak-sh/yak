// Browser reports count under their sender, not the owner of the page.
import type { Filing } from '@yaks/tracker/report'

// Shipped iOS shells don't set a UA themselves. The system HTTP client
// may supply one, but the apex must also accept shell reports without it.
let apple = /\bCFNetwork\/[\d.]+\s+Darwin\/[\d.]+\b/

/** What a host lends of who sent a report. */
export type Senders = {
  /** who asked: `browser`, else the class its report is counted under */
  classed: (req: Request) => string
  /** whether it is an app's own worker reporting, under its worker grant
   * (@yaks/platform/routes `bearing`) */
  own: (req: Request) => boolean
  /** the source one of the fleet's own checks tags its visit with
   * (@yaks/browser/checking `CHECK`) */
  check: string
}

/** Classify and count valid automated breaks once per submission. The log
 * carries no report text, paths or visitor details. Classified automation
 * never enters the tracker or notifies an app's Operator. An app's own worker
 * reporting through `env.APP` is the host's `own`,
 * its worker grant opened before this door: its break is the app's server
 * failing, never a crawler's, whatever user agent its fetch carried. What a
 * page one of our own checks opened (`check`) says broke counts as
 * `check`, whatever browser it names: the run driving that browser reads its
 * errors in its own output. A server failure it met, a 5xx answer or the trail
 * for one the server filed, is still a bug.
 */
export let reportAudience = (
  req: Request,
  door: 'app' | 'platform',
  { classed, own, check }: Senders,
  count = (counts: Record<string, number>): void =>
    console.info({ message: 'Automated page reports', door, ...counts }),
): Pick<Filing, 'automated' | 'countAutomated'> => {
  let kind = classed(req), mine = own(req)
  let ua = req.headers.get('user-agent')
  let native = kind == 'bot' && door == 'platform' && (!ua || apple.test(ua))
  return {
    automated: (b) => {
      if (mine) return
      if (b?.source == check) {
        return b.filed || (b.status ?? 0) >= 500 ? undefined : 'check'
      }
      if (kind == 'browser') return
      if (native && b?.request.startsWith('shell ') && b.tags?.variant) return
      return kind
    },
    countAutomated: count,
  }
}
