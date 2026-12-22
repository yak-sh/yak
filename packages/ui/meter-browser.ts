/**
 * Moving a `Meter` that is already on the page, for a script with no React of
 * its own, as beside a bar the server drew. It takes a bar with no `max`,
 * `mark` or words.
 *
 * @module
 */

/** Fill `bar` to `value`, from 0 to 1. */
export let fill = (bar: HTMLElement, value: number): void => {
  bar.style.setProperty('--value', `${value}`)
  bar.setAttribute('aria-valuenow', `${value}`)
  bar.setAttribute('aria-valuetext', `${Math.round(value * 100)}%`)
}
