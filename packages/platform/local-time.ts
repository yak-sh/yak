/** The browser's configured time zone, sent with an Operator message. */
export let BROWSER_ZONE: string = 'x-yak-time-zone'

/** Accept a named zone the runtime can use, including aliases and UTC. */
export let timeZone = (value: unknown): string | undefined => {
  if (
    typeof value != 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{0,79}$/.test(value)
  ) {
    return
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return value
  } catch (e) {
    if (!(e instanceof RangeError)) throw e
  }
}

/** How the Operator talks about instants sent to it by tools and the system. */
export let timePolicy: string =
  'Use the person’s local time for their own times, including when something happened or when they asked to be reminded. For an event or place, use the time zone at that location. When that zone differs from the person’s, put its time-zone name or abbreviation beside the time, even if you already named the city. For example, “In Paris, it starts at 3:15 p.m. Central European Time.” Use any zone they explicitly ask for. Convert raw UTC timestamps before mentioning them, using the offset for the date in question. If you need a local zone and do not know it, ask. The person’s local clock is private to them.'

/** The clock at the start of this turn, with the date and current offset. */
export let clockItem = (
  zone: string | undefined,
  now: number = Date.now(),
): string => {
  if (!zone) {
    return `The person’s local time zone is unknown. The current instant for reference is ${
      new Date(now).toISOString()
    }.`
  }
  let at = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'longOffset',
  }).format(now)
  return `The person’s current local time is ${at} (${zone}).`
}
