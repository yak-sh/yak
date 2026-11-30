/** A record's dates, transcribed as written. */
export type DateText = { from?: string; to?: string }

export let yearOf = (date: string | undefined, today: number) => {
  if (!date) return undefined
  if (/^present$/i.test(date.trim())) return today
  if (/^(before|after|by)\b/i.test(date.trim())) return undefined
  let year = date.match(/\b[1-9]\d{3}\b/)?.[0]
  return year ? Number(year) : undefined
}

export let span = (
  from: string | undefined,
  to: string | undefined,
  today: number,
): [number, number] | undefined => {
  let start = yearOf(from, today)
  let end = yearOf(to, today) ??
    yearOf(
      from?.match(/\b\d{4}\s*(?:[-–—]|to|and)\s*(\d{4})\b/i)?.[1],
      today,
    ) ??
    start
  return start != null && end != null && end >= start ? [start, end] : undefined
}

export type Layered = { layers?: string[] }
export type Dated = Layered & DateText
export type Grouped<Entry extends Dated = Dated> = Layered & {
  entries: Entry[]
}

export let shownIn = <Group extends Grouped>(
  groups: Group[],
  year: number | null,
  layer: string,
  today: number,
): Group[] => {
  if (year == null && !layer) return groups
  return groups.flatMap((group) => {
    let onLayer = !layer || group.layers?.includes(layer)
    let entries = group.entries.filter((entry) => {
      if (layer && !entry.layers?.includes(layer)) return false
      if (year == null) return true
      let years = span(entry.from, entry.to, today)
      return years && year >= years[0] && year <= years[1]
    })
    return entries.length || (year == null && onLayer)
      ? [{ ...group, entries }]
      : []
  })
}

export let limits = (
  groups: Grouped[],
  overlays: { date?: string }[],
  today: number,
): [number, number] | undefined => {
  let years = groups.flatMap(({ entries }) =>
    entries.flatMap(({ from, to }) => span(from, to, today) ?? [])
  ).concat(overlays.flatMap(({ date }) => yearOf(date, today) ?? []))
  return years.length
    ? [
      years.reduce((a, b) => Math.min(a, b)),
      years.reduce((a, b) => Math.max(a, b)),
    ]
    : undefined
}
