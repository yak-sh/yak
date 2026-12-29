/** Report a caught failure through the tracker installed in the page that
 * encountered it. A page without a tracker still gets the diagnostic. */
export let caught = (
  error: unknown,
  place: string,
  tags?: Record<string, string>,
  page: object = globalThis,
): void => {
  let report = Reflect.get(page, Symbol.for('yaks.report-caught'))
  if (!report) return console.error(place, error)
  try {
    report(error, place, tags)
  } catch (failure) {
    console.error('Reporting a page failure', place, failure)
  }
}

/** Add what the person just did to the trail of the page's tracker
 * (@yaks/tracker/page), which rides with a report and with what they next
 * say to the Operator. Names what was changed, never a value. Nothing on a
 * page without a tracker. */
export let did = (
  category: string,
  message: string,
  page: object = globalThis,
): void => {
  try {
    Reflect.get(page, Symbol.for('yaks.report-crumb'))?.(category, message)
  } catch { /* a trail that throws is worse than one that misses */ }
}
