// US numbers as they are commonly pasted, including spaces inside a number.
// Commas and line breaks always start another entry.
let gap = '[ \\t\\u00a0.\\-–‑]*'
let local = `(?:\\([2-9]\\d{2}\\)|[2-9]\\d{2})${gap}[2-9]\\d{2}${gap}\\d{4}`
let phone = new RegExp(
  `(?:\\+?1${gap})?${local}(?:[ \\t]*(?:x|ext\\.?|extension|#)[ \\t]*\\d+)?(?=$|\\s)`,
  'iy',
)
// A foreign calling code can precede ten digits that look like a US number.
let foreign = new RegExp(`^\\+(?!1\\s)\\d{1,3}\\s+${local}(?=$|\\s)`)

export let OPTED_OUT = 'opted out (texted STOP)'

/** Unique E.164 numbers and the entries that could not be parsed. */
export let parseNumbers = (text) => {
  let numbers = new Set(), invalid = []
  for (let line of text.split(/[,\r\n]+/)) {
    for (let at = 0; at < line.length;) {
      if (/\s/.test(line[at])) {
        at++
        continue
      }
      phone.lastIndex = at
      let match = phone.exec(line)
      if (match) {
        let digits = match[0].split(/[a-z#]/i)[0].replace(/\D/g, '')
        numbers.add(`+1${digits.slice(-10)}`)
        at = phone.lastIndex
      } else {
        let rest = line.slice(at)
        let entry = (foreign.exec(rest) ?? /^\S+/.exec(rest))[0]
        invalid.push(entry)
        at += entry.length
      }
    }
  }
  return { numbers: [...numbers], invalid }
}

/** Match each number to someone with consent at that number. Directory
 * contact details can label a number but cannot authorize a text to it. */
export let resolveNumbers = (
  { holders, consent, stopped, people, byNumber },
  numbers,
) =>
  numbers.map((number) => {
    let person = byNumber.get(number) ?? null
    let to = (holders.get(number) ?? []).find((eid) => {
      let p = people.get(eid)
      return consent.has(eid) && (!p || !p.deceased && p.mobile == number)
    })
    let why = stopped.has(number)
      ? OPTED_OUT
      : !to
      ? 'has not agreed to texts at this number'
      : null
    return { number, person, to: why ? null : to, why }
  })
