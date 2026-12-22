// Lyria makes music through `generateContent`: one answer holds the whole
// song, with its lyrics or description as text beside the audio. Lyria bills
// each song it makes, so a request's cost is known before it is made.
import { toBase64 } from '@yaks/fp'
import {
  type Affordable,
  generatedMedia,
  type MediaReceipt,
  type MediaStore,
  ModelError,
  type Reply,
  type Request,
} from '@yaks/model'
import { lyriaRates } from './catalogue.ts'
import { type Answer, checked } from './reply.ts'
import { turnOf } from './turn.ts'

/** Whether a model makes music with Lyria. */
export let composing = (model: string): boolean =>
  Object.hasOwn(lyriaRates, model)

/** The exact cost of a Lyria request, held before it is made. */
export let songQuote = (
  req: Request,
  remaining: number,
): Affordable | null => {
  let dollars = lyriaRates[req.model]
  return dollars <= remaining ? { dollars, tokens: 0 } : null
}

/** The `generateContent` body: this turn's words, and the images they are set
 * to. */
export let songBody = (req: Request) => {
  if (req.modalities?.some((m) => m != 'audio' && m != 'text')) {
    throw new ModelError('input', 'Lyria writes music only')
  }
  let extra = Object.keys(req.input ?? {})
  if (extra.length) {
    throw new ModelError(
      'input',
      'Unsupported Lyria option: ' + extra.join(', '),
    )
  }
  let { words, images } = turnOf(req, 'Lyria')
  return {
    contents: [{
      role: 'user',
      parts: [
        { text: words },
        ...images.map((image) => ({
          inlineData: {
            mimeType: image.mediaType,
            data: toBase64(image.bytes),
          },
        })),
      ],
    }],
    generationConfig: { responseModalities: ['AUDIO', 'TEXT'] },
  }
}

let partsOf = (answer: Answer) =>
  answer.candidates?.[0]?.content?.parts?.filter((part) => !part.thought) ?? []

/** Refuses an answer that holds no music. */
export let checkedSong = (answer: Answer): void => {
  checked(answer)
  if (
    partsOf(answer).some((p) => p.inlineData?.mimeType.startsWith('audio/'))
  ) return
  throw new ModelError('media_missing', 'Vertex AI returned no music')
}

/** The reply an answer's receipt delivers: its words, and its music, stored. */
export let songReply = async (
  receipt: MediaReceipt,
  store: MediaStore,
): Promise<Reply> => {
  let parts = partsOf(receipt.response as Answer)
  let artifacts = await Promise.all(
    parts.flatMap(({ inlineData }) =>
      inlineData?.mimeType.startsWith('audio/')
        ? [
          generatedMedia(
            inlineData.data,
            inlineData.mimeType,
            receipt.call,
            store,
          ),
        ]
        : []
    ),
  )
  return {
    id: receipt.id,
    model: receipt.model,
    items: parts.flatMap(({ text }) =>
      text ? [{ kind: 'assistant' as const, text }] : []
    ),
    cost: receipt.cost,
    costReported: false,
    artifacts,
  }
}
