// Browser reports count under their sender, not the owner of the page.
import type { Filing } from '@yaks/tracker/report'
import { CHECK } from './bots.ts'
import { classed } from './visitor.ts'
import { bearing } from './routes.ts'

// Shipped iOS shells don't set a UA themselves. The system HTTP client
// may supply one, but the apex must also accept shell reports without it.
let apple = /\bCFNetwork\/[\d.]+\s+Darwin\/[\d.]+\b/

/** Classify and count valid automated breaks once per submission. The log
 * carries no report text, paths or visitor details. Classified automation
 * never enters the tracker or notifies an app's Operator. An app's own worker
 * reporting through `env.APP` bears its worker grant (routes.ts `bearing`),
 * which the kernel opened before this door: its break is the app's server
 * failing, never a crawler's, whatever user agent its fetch carried. A page
 * one of our own checks opened (bots.ts `CHECK`) broke for real too, so its
 * break is filed, though Cloudflare verifies that browser as a bot.
 */
export let reportAudience = (
  req: Request,
  door: 'app' | 'platform',
  count = (counts: Record<string, number>) =>
    console.info({ message: 'Automated page reports', door, ...counts }),
): Pick<Filing, 'automated' | 'countAutomated'> => {
  let kind = classed(req), own = bearing(req)
  let ua = req.headers.get('user-agent')
  let native = kind == 'bot' && door == 'platform' && (!ua || apple.test(ua))
  return {
    automated: (b) => {
      if (own || kind == 'browser' || b?.source == CHECK) return
      if (native && b?.request.startsWith('shell ') && b.tags?.variant) return
      return kind
    },
    countAutomated: count,
  }
}
