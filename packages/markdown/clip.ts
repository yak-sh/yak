/**
 * A line of Markdown kept to about `most` characters as it reads, cut at the
 * last word that fits, its markup whole: a link is kept or left out entire,
 * and emphasis open at the cut is closed, so the clipped line still renders
 * (`MarkdownInline`) as the start of the whole one.
 * @module
 */

const LINK = /^!?\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/
const CODE = /^`[^`]*`/
const MARK = /^(\*\*|__|~~|\*|_)/

// Whether `_` at `i` stands at a word's edge, as emphasis does; inside a
// word (snake_case) it is a letter.
let edge = (s: string, i: number, n: number) =>
  !/\w/.test(s[i - 1] ?? '') || !/\w/.test(s[i + n] ?? '')

/**
 * ```ts
 * import { clip } from '@yaks/markdown/clip'
 * import { equal } from '@yaks/testing'
 * equal(clip('[Church History](https://x.app/ch/) is live now.', 30), '[Church History](https://x.app/ch/) is live now.')
 * equal(clip('[Church History](https://x.app/ch/) is live at last.', 24), '[Church History](https://x.app/ch/) is live…')
 * equal(clip('It is **very much done** now', 12), 'It is **very**…')
 * equal(clip('See [the long page](https://x.app/) here', 10), 'See…')
 * equal(clip('a snake_case_name and more', 18), 'a snake_case_name…')
 * ```
 */
export let clip = (source: string, most: number): string => {
  let open: string[] = []
  let seen = 0
  let cut: { at: number; open: string[] } | undefined
  let i = 0
  while (i < source.length) {
    let rest = source.slice(i)
    let link = rest.match(LINK) ?? rest.match(CODE)
    let mark = !link && rest.match(MARK)?.[0]
    let size = link ? (link[1] ?? link[0].slice(1, -1)).length : 1
    if (mark && (mark[0] != '_' || edge(source, i, mark.length))) {
      open.at(-1) == mark ? open.pop() : open.push(mark)
      i += mark.length
      continue
    }
    if (rest[0] == ' ') cut = { at: i, open: [...open] }
    if (seen + size > most) {
      let at = cut ?? { at: i, open }
      return source.slice(0, at.at).trimEnd() +
        [...at.open].reverse().join('') + '…'
    }
    seen += size
    i += link ? link[0].length : 1
  }
  return source
}
