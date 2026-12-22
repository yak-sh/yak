import {
  type Item,
  message,
  ModelError,
  type Request,
  UNANCHORED,
} from '@yaks/model'
import { MAX_IMAGE } from './catalogue.ts'

type Image = Extract<Item, { kind: 'image' }>

/** What this turn asks of a media model called `name`: the instructions and
 * the words since the model's last answer, and the images among them. */
export let turnOf = (
  req: Request,
  name: string,
): { words: string; images: Image[] } => {
  if (req.anchor) {
    throw new ModelError(UNANCHORED, 'Vertex AI requires the conversation')
  }
  if (req.questions) {
    throw new ModelError('questions', `${name} does not answer typed questions`)
  }
  let items = req.items.map((item) => message(item))
  let turn = items.slice(
    items.findLastIndex((item) =>
      item.kind == 'assistant' || item.kind == 'call' || item.kind == 'result'
    ) + 1,
  )
  let said = turn.flatMap((item) => item.kind == 'user' ? [item.text] : [])
  if (!said.length) {
    throw new ModelError('input', `A ${name} request needs a prompt`)
  }
  if (turn.some((item) => item.kind == 'document')) {
    throw new ModelError(
      'input',
      `${name} starts from an image, not a document`,
    )
  }
  let images = turn.flatMap((item) => item.kind == 'image' ? [item] : [])
  if (
    images.some((image) =>
      !['image/png', 'image/jpeg'].includes(image.mediaType) ||
      !image.bytes.length || image.bytes.length > MAX_IMAGE
    )
  ) {
    throw new ModelError(
      'input',
      `${name} starts from a PNG or JPEG of 14 MiB`,
    )
  }
  let words = [
    req.instructions,
    ...items.flatMap((item) => item.kind == 'instruction' ? [item.text] : []),
    ...said,
  ].filter(Boolean).join('\n\n')
  return { words, images }
}
