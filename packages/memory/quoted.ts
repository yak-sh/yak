// The words a text quotes, as candidates to look up where they were said: a
// task or a commit made on somebody's words often repeats them, and a citation
// found from the quote ties it to the words themselves.

// Shorter than this, a quote is as likely a label or an error message.
let CHARS = 12
let WORDS = 3

// How many closing marks a quote may run past, for the quotes inside it.
let NESTED = 7

let long = (s: string) => s.length >= CHARS && s.split(/\s+/).length >= WORDS

/**
 * What `text` quotes, the longest candidate from each opening mark first:
 * between double quotes, which may hold quotes of their own, and in Markdown
 * block quotes, a paragraph each.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(quotedIn('Ada: "also, "Saved" should be green". Ok'), [
 *   'also, "Saved" should be green',
 *   'Saved" should be green',
 *   'should be green',
 * ])
 * equal(quotedIn('Ada said:\n\n> make the\n> dot green\n\nso "ok"'), [
 *   'make the dot green',
 * ])
 * ```
 */
export let quotedIn = (text: string): string[] => {
  let plain = text.replace(/[\u201c\u201d]/g, '"')
  let out: string[] = []
  let add = (s: string) => {
    let said = s.replace(/\s+/g, ' ').trim()
    if (long(said) && !out.includes(said)) out.push(said)
  }
  let blocks = plain.match(/(?:^[ \t]*>.*(?:\n|$))+/gm) ?? []
  for (let block of blocks) {
    let lines = block.replace(/^[ \t]*>[ \t]?/gm, '')
    for (let part of lines.split(/\n\s*\n/)) add(part)
  }
  let marks = [...plain.matchAll(/"/g)].map((m) => m.index)
  marks.forEach((open, i) => {
    for (let close of marks.slice(i + 1, i + 1 + NESTED).reverse()) {
      add(plain.slice(open + 1, close))
    }
  })
  return out
}
