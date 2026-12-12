import type { Seller } from '@yaks/print/runtime'
import { root } from '@yaks/store/request'
import { pricing } from './offer.ts'
import { pageImage, previewPath } from './preview-links.ts'

/** PrintBound as the seller of a print (@yaks/print/runtime): its buyer
 * returns to their receipt once paid, and to the studio if they cancel. */
export let seller = (request: Request): Seller => ({
  name: 'PrintBound',
  base: root(request),
  success: (order) => `receipt?order=${encodeURIComponent(order)}`,
  cancel: 'studio',
  pricing,
  picture: (preview, edition, page, region) =>
    pageImage(
      `${previewPath(preview)}&edition=${encodeURIComponent(edition)}`,
      page,
      480,
      region,
    ),
})
