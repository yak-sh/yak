// What acting on a page needs before the browser does it: the element the
// Operator named, still the one it listed. Whether to act at all is the
// Operator's, as everywhere: it does what the person asked, and asks them in
// the conversation first about a step that can't be undone and that they
// didn't ask for (./tools.ts).

import type { Control } from './touch.ts'
import type { Call } from './wire.ts'

/// aims({ id: 'c', tool: 'browser_navigate', args: { url: 'https://b.com/' } }, 'https://a.com/') -> 'https://b.com/'
/// aims({ id: 'c', tool: 'browser_click', args: {} }, 'https://a.com/') -> 'https://a.com/'
/** The address a call acts on, whose site needs the person's consent: where
 * a navigation goes, and the tab's own address for everything else. */
export let aims = (call: Call['call'], url: string): string =>
  call.tool == 'browser_navigate' ? String(call.args.url ?? '') : url

let plain = (s: string) =>
  s.replace(/\s+/g, ' ').trim().replace(/…$/, '').toLowerCase()

/// named('place  Order', { ref: 'e1', role: 'button', name: 'Place order' }) -> true
/// named('Cancel', { ref: 'e1', role: 'button', name: 'Place order' }) -> false
/** Whether the name an agent gave is the element's, as it was listed: a ref
 * from an older listing, or a page that changed, names something else. */
export let named = (given: unknown, c: Control): boolean =>
  typeof given == 'string' && plain(given) == plain(c.name)

let quote = (s: string, n = 80) => `“${s.length > n ? s.slice(0, n) + '…' : s}”`

/** What a step did, as the Operator reads it. */
export let doing = (call: Call['call'], c?: Control): string => {
  let on = c ? `the ${c.role} ${quote(c.name)}` : 'the page'
  return call.tool == 'browser_click'
    ? `Click ${on}`
    : call.tool == 'browser_type'
    ? `Type ${quote(String(call.args.text ?? ''))} into ${on}` +
      (call.args.enter === true ? ' and press Enter' : '')
    : call.tool == 'browser_navigate'
    ? `Go to ${String(call.args.url ?? '')}`
    : call.tool
}
