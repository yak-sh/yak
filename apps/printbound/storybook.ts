import { guide } from '@yaks/print/illustration'

/** What an assistant needs before it draws, whether the customer pasted
 * the prompt, pointed it at llms.txt or connected PrintBound. */
export let story =
  `Plan about 32 pages for a 9×7-inch landscape picture book. Agree on an outline with one moment and one or two short sentences per page. Before using someone's likeness, check permission, including a parent or guardian's for a child.

${guide}

Make one page at a time at the highest image quality, about 2784 × 2176 pixels. In every image prompt, ask for the background to fill the page to every edge. Leave the outer margin clear of faces, characters and words for trimming. Keep them at least 10% in from each edge. Have the image model draw the exact words into the illustration in large, clear lettering wherever they fit the scene best.

Show each page for approval before moving on. Check the spelling and compare neighboring pages for both continuity and variety. If you can't draw with references here, supply the full prompts and attachment order for an image tool and ask for the finished pictures back.

Make the covers at the same size. Use the same two references on the front. Draw only the title into the art, well inside the edges so the art can wrap around the spine. For the back, use only the swatch for a quiet pattern of motifs from the story, without characters or text.`

export let storybook =
  `If the kind of book is unclear, ask first. For a book of words, help write the text and send the approved Markdown to prepare with product text when asked to print. For a picture book, follow this guide.

${story}

When the reader asks to print, call prepare with title, product hardcover, the approved interior images in reading order, front and back. Leave the references out. Follow document_status until ready and show each preview with document_file. Once approved, ask for shipping details, call quote and follow quote_status if pending. Show every shipping option with its total and estimated delivery. After the reader chooses, use purchase with the document and chosen quote ID and share the payment link.`
