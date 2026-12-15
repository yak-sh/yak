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
