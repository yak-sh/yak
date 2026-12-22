// A first line longer than this is titled by its first sentence; see taskText.
let TITLE_LENGTH = 120

let firstLine = (text: string) => text.trim().split(/\r?\n/, 1)[0]!.trim()

let firstSentence = (text: string) =>
  text.match(/^.*?[.!?。！？](?=\s|$)/u)?.[0] ?? text

/**
 * A short task title and the words that supplied it, kept in full. Nothing is
 * cut: a first line longer than TITLE_LENGTH is titled by its first sentence,
 * and the whole of it is kept, in the title or the body.
 */
export let taskText = (
  title: string,
  body?: string,
): { title: string; body: string } => {
  let text = firstLine(title)
  let words = body?.trim() ? body : title
  let fromWords = words.trimStart().startsWith(title.trim())
  let long = Array.from(text).length > TITLE_LENGTH
  let summary = fromWords || long ? firstSentence(text) : text
  return {
    title: summary,
    body: !fromWords && summary != title ? title + '\n\n' + words : words,
  }
}
