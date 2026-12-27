/**
 * @yaks/chart: a chart of days as a PNG, for a letter. A mail client draws no
 * SVG and fetches what it shows, so the image is drawn from its address alone.
 *
 * @module
 */
export {
  address,
  COLOURS,
  day,
  type Plot,
  read,
  type Role,
  said,
  type Series,
} from './address.ts'
export { draw, image, serve } from './plot.ts'
