// How long a text is on the wire: the segments a carrier sends it as, and the
// words cut to fit the ten it will join into one text. Telnyx refuses a longer
// one (40302).

/** The most segments carriers join into one text. */
export let MOST = 10

// GSM 03.38: the characters a segment holds 160 of, and those it escapes,
// each taking two places. Any other makes the whole text UCS-2.
let GSM = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
let ESCAPED = '\f^{}\\[~]|€'

/**
 * How many segments a carrier sends `text` as: 160 places in one, 153 in each
 * of several, or 70 and 67 UTF-16 units when it needs more than GSM's
 * characters. A character is never split between two.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { segments } from '@yaks/phone'
 * equal(segments('Prayer meeting at 7.'), 1)
 * equal(segments('a'.repeat(161)), 2)
 * equal(segments('['.repeat(81)), 2)
 * equal(segments('`' + 'a'.repeat(70)), 2)
 * equal(segments('🙏'.repeat(36)), 2)
 * ```
 */
export let segments = (text: string): number => {
  let chars = [...text]
  let gsm = chars.every((c) => GSM.includes(c) || ESCAPED.includes(c))
  let width = (c: string) => !gsm ? c.length : ESCAPED.includes(c) ? 2 : 1
  let [one, each] = gsm ? [160, 153] : [70, 67]
  if (chars.reduce((n, c) => n + width(c), 0) <= one) return 1
  let count = 1, used = 0
  for (let c of chars) {
    if (used + width(c) > each) count++, used = 0
    used += width(c)
  }
  return count
}

// A closing paragraph this short, such as a sign-off or a STOP notice, outlasts
// the cut.
let KEPT = 200

/**
 * `text` as at most `most` segments: whole when it fits, else its words cut at
 * a word and ended with `...` (an ellipsis character would halve the room),
 * before its short closing paragraph. `more`, such as a link to the whole,
 * follows the cut words in a paragraph of its own; a whole text goes without.
 *
 * ```ts
 * import { equal, ok } from '@yaks/testing'
 * import { fitted, segments } from '@yaks/phone'
 * equal(fitted('Hi'), 'Hi')
 * let cut = fitted('word '.repeat(400) + '\n\nReply STOP to opt out.')
 * equal(segments(cut), 10)
 * ok(cut.endsWith('word...\n\nReply STOP to opt out.'))
 * equal(fitted('Hi', 10, 'All of it: https://x.test/1'), 'Hi')
 * let linked = fitted('word '.repeat(400), 10, 'All of it: https://x.test/1')
 * equal(segments(linked), 10)
 * ok(linked.endsWith('word...\n\nAll of it: https://x.test/1'))
 * ```
 */
export let fitted = (text: string, most = MOST, more = ''): string => {
  if (segments(text) <= most) return text
  let at = text.lastIndexOf('\n\n')
  let kept = at >= 0 && text.length - at <= KEPT ? text.slice(at) : ''
  let chars = [...text.slice(0, text.length - kept.length)]
  let cut = (n: number) => chars.slice(0, n).join('')
  let end = `...${more && `\n\n${more}`}${kept}`
  let low = 0, high = chars.length
  while (low < high) {
    let mid = Math.ceil((low + high) / 2)
    if (segments(cut(mid) + end) <= most) low = mid
    else high = mid - 1
  }
  let words = cut(low), space = words.search(/\s\S*$/)
  return (space > words.length / 2 ? words.slice(0, space) : words).trimEnd() +
    end
}
