let TITLE_LENGTH = 120

let firstLine = (text: string) => text.trim().split(/\r?\n/, 1)[0]!.trim()

let firstSentence = (text: string) =>
  text.match(/^.*?[.!?。！？](?=\s|$)/u)?.[0] ?? text

let shortTitle = (text: string): string => {
  let chars = Array.from(text)
  if (chars.length <= TITLE_LENGTH) return text
  let part = chars.slice(0, TITLE_LENGTH - 1).join('')
  let word = part.replace(/\s+\S*$/u, '')
  return (word || part) + '…'
}

/** A short task title and the words that supplied it, kept in full. */
export let taskText = (
  title: string,
  body?: string,
): { title: string; body: string } => {
  let text = firstLine(title)
  let words = body?.trim() ? body : title
  let fromWords = words.trimStart().startsWith(title.trim())
  let summary = shortTitle(text)
  if (fromWords || summary != text) summary = shortTitle(firstSentence(text))
  return {
    title: summary,
    body: !fromWords && summary != title ? title + '\n\n' + words : words,
  }
}
