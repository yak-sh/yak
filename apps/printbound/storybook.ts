import { guide, wrapPrompt } from '@yaks/print/illustration'
import { art, catalogued } from '@yaks/print/products'
import { InputError } from '@yaks/print/refusal'
import { sparkGuide } from '@yaks/print/spark'
import { custom, extra, money } from './offer.ts'

type Book = { product?: string; pages?: number; title?: string }

let inches = (pt: number) => +(pt / 72).toFixed(3)
let shape = (p: { width: number; height: number }) =>
  p.width > p.height ? 'landscape' : p.width < p.height ? 'portrait' : 'square'

/** What an assistant needs before it writes or draws, whether the customer pasted
 * the prompt, pointed it at llms.txt or connected PrintBound. */
export let story = ({
  product = custom.product,
  pages = custom.pages,
  title,
}: Book = {}) => {
  let spec = catalogued(product)
  if (!spec || spec.coloring || !spec.sku.includes('.FC.')) {
    throw new InputError(
      'Use hardcover for a hardcover, picture for a softcover, or a full-color product print_options answers.',
    )
  }
  if (!Number.isInteger(pages) || pages < 1 || pages > spec.maximum) {
    throw new InputError(`Give the number of pages from 1 to ${spec.maximum}.`)
  }
  let name = typeof title === 'string' && title.trim()
  let size = art(spec)
  return `Use OpenAI’s best \`gpt-image\` model at the highest quality to draw the book. If you can call yaks.app models, use the \`astra\` family to write the story.

If the person brings a story, keep their words unless they ask for changes. If they bring an idea, ask for one or two details the child would recognize, like a phrase they say or a game they play. Use what they’ve already shared. If they’d rather you take it from here, go ahead.

${sparkGuide}

Write one story that’s a pleasure to read aloud. What does the main character want? What gets in the way? Let what they try change what happens next. Give the reader a reason to turn the page and an ending that answers the beginning. A detail from home might be just what the character needs.

Plan ${pages} interior pages for ${
    /^(8|11|18)/.test(String(inches(spec.width))) ? 'an' : 'a'
  } ${inches(spec.width)}×${inches(spec.height)}-inch ${
    shape(spec)
  } picture book. Agree on the script before drawing. Before using someone’s likeness, check permission, including a parent or guardian’s for a child.

${guide}

Make one page at a time at the highest image quality, about ${size.width} × ${size.height} pixels. Give the image model the scene description as drawing directions and only the exact words to read aloud for lettering. Ask for large, clear lettering wherever it fits the illustration best. In every interior page prompt, ask for the background to fill the page to every edge. Leave the outer margin clear of faces, characters and words for trimming. Keep them at least 10% in from each edge.

Show each page for approval before moving on. Check the spelling and compare neighboring pages for both continuity and variety. If you can't draw with references here, supply the full prompts and attachment order for an image tool and ask for the finished pictures back.

If the page count or binding changes, call storybook_guide with the final page count, product and title before drawing the cover. To draw one wraparound cover, attach the swatch first, the character sheet second, the places and objects third, then any original photos. Add the scene, characters’ details, poses and expressions and a quiet motif from the story to this prompt.${
    name ? '' : ' Replace [title] with the exact book title.'
  }

${wrapPrompt(spec, pages, name || '[title]')}`
}

export let storybook = ({ product = custom.product, ...book }: Book = {}) =>
  `If the kind of book is unclear, ask first. For a book of words, help write the text. Use the \`astra\` family if you can call yaks.app models. Send the approved Markdown to prepare with product text when asked to print. PrintBound prints any book in any of 16 trims, as a paperback, hardcover, linen hardcover with a dust jacket, coil-bound book or stapled booklet, in black and white or color, on white, cream or coated paper: call print_options with the kind of book and its page count for the usual choice and its price, and for the alternatives when the customer wants something else. For a picture book, follow this guide.

${story({ product, ...book })}

When the reader asks to print, call prepare with title, product ${product}, the approved interior images in reading order and the single cover image as wrap. Leave the references out. Follow document_status until ready and show each preview with document_file. Once approved, ask how many copies they want and where to send them. Each extra copy costs much less than the first, from ${
    money(extra(product))
  }, and copies in one order share shipping, so offer extras to give to grandparents and friends. For more copies later, quote the same document again: every copy is then the extra-copy price. Call quote with that quantity and follow quote_status if pending. Show every shipping option with its total and estimated delivery. After the reader chooses, use purchase with the document and chosen quote ID and share the payment link.`
