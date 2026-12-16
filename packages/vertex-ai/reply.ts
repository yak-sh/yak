import {
  began,
  generatedMedia,
  type Item,
  type MediaReceipt,
  type MediaStore,
  ModelError,
  type Price,
  type Reply,
  type Request,
  type Usage,
  weigh,
} from '@yaks/model'
import { IMAGE_OUTPUT_PRICE } from './catalogue.ts'
import type { Part } from './prompt.ts'

type Counts = {
  promptTokenCount?: number
  candidatesTokenCount?: number
  totalTokenCount?: number
  cachedContentTokenCount?: number
  thoughtsTokenCount?: number
  candidatesTokensDetails?: { modality: string; tokenCount: number }[]
}

export type Answer = {
  responseId?: string
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: Counts
  error?: { code?: number }
}

let usageOf = (counts?: Counts): Usage | undefined =>
  counts
    ? {
      input_tokens: counts.promptTokenCount,
      output_tokens: (counts.candidatesTokenCount ?? 0) +
        (counts.thoughtsTokenCount ?? 0),
      total_tokens: counts.totalTokenCount,
      cached_tokens: counts.cachedContentTokenCount,
      reasoning_tokens: counts.thoughtsTokenCount,
    }
    : undefined

let costing = (price: Price, counts: Counts, image: boolean) => {
  let imageTokens = image
    ? counts.candidatesTokensDetails?.find((m) => m.modality == 'IMAGE')
      ?.tokenCount ??
      counts.candidatesTokenCount ?? 0
    : 0
  return weigh(price, usageOf(counts)!) +
    imageTokens / 1e6 *
      ((price.image_output ?? IMAGE_OUTPUT_PRICE) - price.output)
}

export let imageCost = (answer: Answer, price: Price): number => {
  if (!answer.usageMetadata) {
    throw new ModelError('media_cost', 'Vertex AI did not report image usage')
  }
  return costing(price, answer.usageMetadata, true)
}

export let mediaReply = async (
  receipt: MediaReceipt,
  store: MediaStore,
): Promise<Reply> => {
  let answer = receipt.response as Answer
  let parts =
    answer.candidates?.[0]?.content?.parts?.filter((part) => !part.thought) ??
      []
  let artifacts = await Promise.all(
    parts.flatMap(({ inlineData }) =>
      inlineData?.mimeType.startsWith('image/')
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
  if (!artifacts.length) {
    throw new ModelError('media_missing', 'Vertex AI returned no image')
  }
  return {
    id: receipt.id,
    model: receipt.model,
    items: parts.flatMap(({ text }) =>
      text ? [{ kind: 'assistant', text }] : []
    ),
    usage: usageOf(answer.usageMetadata),
    cost: receipt.cost,
    costReported: false,
    artifacts,
  }
}

/** A refusal by HTTP status, with what Vertex AI said of it where it did. */
export let refusal = (status: number, said?: string): ModelError => {
  let code = ({
    400: 'bad_request',
    401: 'no_credential',
    403: 'no_credential',
    404: 'model',
  } as Record<number, string>)[status] ?? 'http_' + status
  return new ModelError(
    code,
    `Vertex AI refused the request (HTTP ${status})` +
      (said ? ': ' + said : ''),
    status == 429 || status >= 500 ? { after: 0 } : undefined,
  )
}

let finishOf = (answer: Answer) =>
  answer.candidates?.[0]?.finishReason?.replace(/^FINISH_REASON_/, '')

export let checked = (answer: Answer): void => {
  if (answer.error?.code) throw refusal(answer.error.code)
  let reason = answer.promptFeedback?.blockReason
  if (reason) {
    throw new ModelError(
      'bad_request',
      'Vertex AI blocked the request: ' + reason,
    )
  }
  let finish = finishOf(answer)
  if (
    finish &&
    !['STOP', 'MAX_TOKENS', 'UNSPECIFIED'].includes(finish)
  ) {
    throw new ModelError(
      'bad_request',
      'Vertex AI stopped the request: ' + finish,
    )
  }
}

export let textReply = async (
  req: Request,
  frames: AsyncIterable<Answer>,
  price: Price,
): Promise<Reply> => {
  let id = req.call ?? crypto.randomUUID()
  let items: Item[] = []
  let textIndex = -1
  let counts: Counts | undefined
  let finish: string | undefined
  for await (let frame of frames) {
    checked(frame)
    id = frame.responseId ?? id
    if (frame.usageMetadata) counts = { ...counts, ...frame.usageMetadata }
    let candidate = frame.candidates?.[0]
    finish = finishOf(frame) ?? finish
    for (let part of candidate?.content?.parts ?? []) {
      if (part.text || part.functionCall || part.thought) began(req)
      if (part.thought) continue
      if (part.text) {
        let last = items.at(-1)
        if (last?.kind == 'assistant') last.text += part.text
        else {
          items.push({ kind: 'assistant', text: part.text })
          textIndex++
        }
        req.onText?.({ index: textIndex, text: part.text })
      } else if (part.functionCall) {
        let call = {
          kind: 'call' as const,
          id: crypto.randomUUID(),
          name: part.functionCall.name,
          args: JSON.stringify(part.functionCall.args ?? {}),
        }
        items.push(call)
        req.onCall?.(call)
      }
    }
  }
  if (finish != 'STOP' && finish != 'MAX_TOKENS') {
    throw new ModelError(
      'transport',
      'Vertex AI ended the stream before completing the reply',
    )
  }
  return {
    id,
    model: req.model,
    items,
    usage: usageOf(counts),
    cut: finish == 'MAX_TOKENS',
    ...counts
      ? { cost: costing(price, counts, false), costReported: false }
      : {},
  }
}
