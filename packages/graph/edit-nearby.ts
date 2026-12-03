let FIND = 128
let SCAN = 64 * 1024
let CONTEXT = 40

// Levenshtein distance to a substring ending at each character. Leaving
// row[0] at zero lets each position start a new match without a prefix cost.
let nearestEnd = (text: string, find: string) => {
  let row = Uint16Array.from({ length: find.length + 1 }, (_, i) => i)
  let best = Math.floor(find.length / 2) + 1
  let end = 0
  for (let i = 0; i < text.length; i++) {
    let prior = 0
    for (let j = 1; j < row.length; j++) {
      let previous = row[j]
      row[j] = Math.min(
        previous + 1,
        row[j - 1] + 1,
        prior + (text[i] == find[j - 1] ? 0 : 1),
      )
      prior = previous
    }
    let distance = row[find.length]
    if (distance >= best) continue
    best = distance
    end = i + 1
    if (!best) break
  }
  return end
}

export let nearbyText = (text: string, find: string): string => {
  if (!text) return 'Current text is empty.'
  let sample = find.slice(0, FIND)
  let end = nearestEnd(text.slice(0, SCAN), sample)
  let from = Math.max(0, end - sample.length - CONTEXT)
  let to = Math.min(text.length, end ? end + CONTEXT : FIND)
  let excerpt = (from ? '…' : '') + JSON.stringify(text.slice(from, to)) +
    (to < text.length ? '…' : '')
  return (end ? 'Nearby text: ' : 'Current text starts with: ') + excerpt
}
