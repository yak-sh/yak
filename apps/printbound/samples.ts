import { custom } from './offer.ts'

export let example = 'img/page-dance.webp'

export let samples =
  `Show two facing sample pages from their story. Give the reader a reason to turn the page. For samples and revisions, use this plain three-line format for each page, numbered within the ${custom.pages}-page book. Keep the labels “Page” and “Picture” in English.

Page 2
The exact words to read aloud
Picture: What the reader will see in this moment`

type Part = { text: string } | { page: number; words: string; picture: string }

// Keep conversation around the pages, including a partial page as it arrives.
export let samplePages = (body: string) => {
  let parts: Part[] = [], start = 0
  let prose = (text: string) => {
    if (text.trim()) parts.push({ text: text.trim() })
  }
  let page = /^\**Page (\d+)\** *[\r\n]+(.+)[\r\n]+\**Picture\**:\** (.+)$/gim
  for (let match of body.matchAll(page)) {
    let [block, number, words, picture] = match
    if (
      +number < 1 || +number > custom.pages || !words.trim() || !picture.trim()
    ) continue
    prose(body.slice(start, match.index))
    parts.push({ page: +number, words: words.trim(), picture: picture.trim() })
    start = match.index + block.length
  }
  prose(body.slice(start))
  return parts
}
