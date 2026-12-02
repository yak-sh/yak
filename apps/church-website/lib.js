// What the pages say, worked out from the church's own rows: its name and
// address, the words of its pages, its YouTube channel, and how an event
// repeats. Pure, so church_test.ts checks it without a browser.

/** The church's name, or a stand-in until the office sets one. */
export let named = (church) => church?.name?.trim() || 'Our church'

/** The address as lines: street, then "City, Region Postal". */
export let addressLines = (c = {}) => {
  let town = [c.city, [c.region, c.postal].filter(Boolean).join(' ')]
    .filter(Boolean).join(', ')
  return [c.street, town].filter(Boolean)
}

/** A map search for the address, or nothing without one. */
export let mapLink = (c = {}) => {
  let lines = addressLines(c)
  return lines.length
    ? `https://www.google.com/maps/search/?api=1&query=${
      encodeURIComponent(lines.join(', '))
    }`
    : null
}

/** A phone number as a tel: link, its digits only. */
export let telLink = (phone = '') => {
  let digits = phone.replace(/[^\d+]/g, '')
  return digits ? `tel:${digits}` : null
}

/** Text as blocks: a blank line starts a paragraph, "## " a heading, and lines
 * starting "- " a list. */
export let blocks = (text = '') =>
  text.trim().split(/\n\s*\n/).filter((b) => b.trim()).map((b) => {
    let lines = b.trim().split('\n').map((l) => l.trim())
    if (lines[0].startsWith('## ')) {
      return { tag: 'h2', text: lines[0].slice(3).trim() }
    }
    if (lines.every((l) => l.startsWith('- '))) {
      return { tag: 'ul', items: lines.map((l) => l.slice(2).trim()) }
    }
    return { tag: 'p', text: lines.join('\n') }
  })

/** The YouTube channel id written in a channel's address or typed alone. */
export let channelId = (text = '') =>
  text.match(/\b(UC[\w-]{22})\b/)?.[1] ?? null

/** Where the channel lives on YouTube, from its address, handle or id. */
export let channelHome = (text = '') => {
  let t = text.trim()
  if (!t) return null
  let id = channelId(t)
  if (id) return `https://www.youtube.com/channel/${id}`
  let handle = t.match(/(?:youtube\.com\/)?(@[\w.-]+)/)?.[1]
  if (handle) return `https://www.youtube.com/${handle}`
  let custom = t.match(/youtube\.com\/((?:c|user)\/[\w.-]+)/)?.[1]
  return custom ? `https://www.youtube.com/${custom}` : null
}

let ORD = ['first', 'second', 'third', 'fourth', 'fifth']
let DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]
let CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

let weekday = (date) => new Date(date + 'T12:00:00Z').getUTCDay()
let nth = (date) => Math.ceil(Number(date.slice(8, 10)) / 7)

/** The ways an event on `date` can repeat, each an RFC 5545 rule and the
 * words for it. */
export let repeats = (date) => {
  let d = weekday(date), n = nth(date)
  return [
    { rule: '', words: 'Once' },
    { rule: 'FREQ=WEEKLY', words: `Every ${DAYS[d]}` },
    { rule: 'FREQ=WEEKLY;INTERVAL=2', words: `Every other ${DAYS[d]}` },
    {
      rule: `FREQ=MONTHLY;BYDAY=${n}${CODES[d]}`,
      words: `The ${ORD[n - 1]} ${DAYS[d]} of each month`,
    },
  ]
}

/** How an event's rule reads, for the office's list. */
export let repeatWords = (rule, date) =>
  repeats(date).find((r) => r.rule == (rule ?? ''))?.words ??
    (rule ? 'Repeats' : 'Once')

/** The event row the office's form makes: all day without a start time. */
export let eventRow = (
  { title, date, note = '', start = '', end = '', rule = '', place = '' },
  zone,
) => ({
  doc: { title: title.trim(), ...(note?.trim() ? { body: note.trim() } : {}) },
  event: {
    starts: start ? `${date}T${start}:00` : date,
    ...(start && end ? { ends: `${date}T${end}:00` } : {}),
    ...(rule ? { repeats: rule } : {}),
    ...(place?.trim() ? { place: place.trim() } : {}),
    ...(start ? { zone } : {}),
  },
})

/** The weekly sermon sync's schedule: Saturdays at 6 pm, church time. */
export let syncEvery = (zone) => `0 18 * * 6 ${zone || 'UTC'}`

/** Whether a banner shows today (YYYY-MM-DD in church time) or at `now`. */
export let onAir = (b, today, now = new Date()) => {
  let started = !b.starts ||
    (b.starts.length == 10 ? b.starts <= today : new Date(b.starts) <= now)
  let ended = b.ends &&
    (b.ends.length == 10 ? b.ends < today : new Date(b.ends) < now)
  return started && !ended
}

/** A sign-up's answers as label and answer, in the form's question order. */
export let answered = (registration, questions) =>
  questions
    .filter((q) => q.question.form == registration.registration.form)
    .sort((a, b) => (a.question.order ?? 0) - (b.question.order ?? 0))
    .flatMap((q) => {
      let a = registration.registration.answers?.[q.entity.eid]
      if (a == null || a === '') return []
      return [{
        label: q.question.label,
        answer: Array.isArray(a)
          ? a.join(', ')
          : a === true
          ? 'Yes'
          : String(a),
      }]
    })
