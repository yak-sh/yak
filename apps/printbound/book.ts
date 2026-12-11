// The script of a book's preview and checkout pages (book.html): a page of
// the book pressed opens full size over the page, to zoom and step through,
// and the phone's bar shows the total of the shipping chosen.
import { lightboxes } from '@yaks/ux/lightbox-browser'

lightboxes(document)

document.addEventListener('change', (event) => {
  let chosen = (event.target as HTMLInputElement).dataset?.total
  let shown = document.querySelector('[data-bar-total]')
  if (chosen && shown) shown.textContent = chosen
})
