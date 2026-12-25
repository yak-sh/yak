// Browser reports count under their sender, not the owner of the page.
import type { Filing } from '@yaks/tracker/report'
import { CHECK } from '@yaks/browser/checking'
import { bearing } from './routes.ts'

// Shipped iOS shells don't set a UA themselves. The system HTTP client
// may supply one, but the apex must also accept shell reports without it.
let apple = /\bCFNetwork\/[\d.]+\s+Darwin\/[\d.]+\b/

/** Classify (`classed`, lent by the host: who asked) and count valid automated breaks once per submission. The log
 * carries no report text, paths or visitor details. Classified automation
 * never enters the tracker or notifies an app's Operator. An app's own worker
 * reporting through `env.APP` bears its worker grant (routes.ts `bearing`),
 * which the kernel opened before this door: its break is the app's server
 * failing, never a crawler's, whatever user agent its fetch carried. What a
 * page one of our own checks opened (@yaks/browser/checking `CHECK`) says broke counts as
 * `check`, whatever browser it names: the run driving that browser reads its
 * errors in its own output. A server failure it met, a 5xx answer or the trail
 * for one the server filed, is still a bug.
 */
export let reportAudience = (
  req: Request,
  door: 'app' | 'platform',
  classed: (req: Request) => string,
  count = (counts: Record<string, number>): void =>
    console.info({ message: 'Automated page reports', door, ...counts }),
): Pick<Filing, 'automated' | 'countAutomated'> => {
  let kind = classed(req), own = bearing(req)
  let ua = req.headers.get('user-agent')
  let native = kind == 'bot' && door == 'platform' && (!ua || apple.test(ua))
  return {
    automated: (b) => {
      if (own) return
      if (b?.source == CHECK) {
        return b.filed || (b.status ?? 0) >= 500 ? undefined : 'check'
      }
      if (kind == 'browser') return
      if (native && b?.request.startsWith('shell ') && b.tags?.variant) return
      return kind
    },
    countAutomated: count,
  }
}
