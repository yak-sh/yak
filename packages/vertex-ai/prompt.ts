import { toBase64 } from '@yaks/fp'
import {
  type Item,
  message,
  ModelError,
  type Request,
  UNANCHORED,
} from '@yaks/model'
import { imageTokens } from './quote.ts'
import { mediaLimits } from './catalogue.ts'

type Inline = { mimeType: string; data: string }

export type Part = {
  text?: string
  thought?: boolean
  thoughtSignature?: string
  inlineData?: Inline
  functionCall?: { name: string; args?: Record<string, unknown> }
  functionResponse?: { name: string; response: { output: string } }
}

type Content = { role: 'user' | 'model'; parts: Part[] }

let inline = (item: Extract<Item, { kind: 'image' | 'document' }>): Part => {
  if (
    item.bytes.length > (mediaLimits[item.mediaType] ?? 0) || !item.bytes.length
  ) {
    throw new ModelError(
      'input',
      'Vertex AI accepts bounded PNG, JPEG, WebP and PDF inputs',
    )
  }
  return {
    inlineData: { mimeType: item.mediaType, data: toBase64(item.bytes) },
  }
}

let argsOf = (text: string): Record<string, unknown> => {
  try {
    let value = JSON.parse(text)
    if (value && typeof value == 'object' && !Array.isArray(value)) return value
  } catch {
    // A transcript can contain an incomplete tool call after interruption.
  }
  throw new ModelError('input', 'Gemini tool arguments must be a JSON object')
}

// The transcript stores neutral call items; Google documents this marker for
// calling with reconstructed history that has no original thought signature.
const RECONSTRUCTED_CALL = 'c2tpcF90aG91Z2h0X3NpZ25hdHVyZV92YWxpZGF0b3I='

let contentsOf = (items: Item[], instructions: string[]) => {
  let contents: Content[] = []
  let calls = new Map<string, string>()
  let append = (role: Content['role'], ...parts: Part[]) => {
    let previous = contents.at(-1)
    if (previous?.role == role) previous.parts.push(...parts)
    else contents.push({ role, parts })
  }
  for (let item of items.map((value) => message(value))) {
    switch (item.kind) {
      case 'instruction':
        instructions.push(item.text)
        break
      case 'user':
      case 'assistant':
        append(item.kind == 'user' ? 'user' : 'model', { text: item.text })
        break
      case 'image':
      case 'document':
        append(
          'user',
          ...item.label ? [{ text: item.label }, inline(item)] : [inline(item)],
        )
        break
      case 'call':
        calls.set(item.id, item.name)
        append('model', {
          functionCall: { name: item.name, args: argsOf(item.args) },
          thoughtSignature: RECONSTRUCTED_CALL,
        })
        break
      case 'result': {
        let name = calls.get(item.id)
        if (!name) {
          throw new ModelError(
            'input',
            'Gemini tool result has no matching call',
          )
        }
        append('user', {
          functionResponse: { name, response: { output: item.output } },
        })
        break
      }
    }
  }
  return contents
}

let imageOptions = (input: Record<string, unknown>) => {
  let { size, output_format, background, quality, ...extra } = input
  if (Object.keys(extra).length) {
    throw new ModelError(
      'input',
      'Unsupported Vertex AI image option: ' + Object.keys(extra).join(', '),
    )
  }
  if (
    size != null && size != 'auto' &&
    !/^(?:[1248]K|\d+x\d+)$/.test(String(size))
  ) {
    throw new ModelError(
      'input',
      'A Nano Banana 3 size is auto, 1K, 2K, 4K, 8K or WIDTHxHEIGHT',
    )
  }
  if (
    output_format != null && output_format != 'png' && output_format != 'jpeg'
  ) {
    throw new ModelError('input', 'Nano Banana 3 outputs PNG or JPEG')
  }
  if (
    background != null &&
    !['auto', 'opaque', 'transparent'].includes(String(background))
  ) {
    throw new ModelError(
      'input',
      'A Nano Banana 3 background is auto, opaque or transparent',
    )
  }
  if (background == 'transparent' && output_format == 'jpeg') {
    throw new ModelError('input', 'Transparent images require PNG')
  }
  let levels: Record<string, string> = {
    low: 'MINIMAL',
    medium: 'MEDIUM',
    high: 'HIGH',
    xhigh: 'HIGH',
    max: 'HIGH',
  }
  let thinkingLevel = quality == null || quality == 'auto'
    ? undefined
    : levels[String(quality)]
  if (quality != null && quality != 'auto' && !thinkingLevel) {
    throw new ModelError('input', 'Unsupported Nano Banana 3 quality')
  }
  return {
    imageConfig: {
      imageSize: size == 'auto' ? undefined : size,
      background: background == 'auto'
        ? undefined
        : String(background ?? '').toUpperCase() || undefined,
      imageOutputOptions: output_format
        ? { mimeType: 'image/' + output_format }
        : undefined,
    },
    thinkingConfig: thinkingLevel ? { thinkingLevel } : undefined,
  }
}

export let prompt = (req: Request, image: boolean) => {
  if (req.anchor) {
    throw new ModelError(
      UNANCHORED,
      'Vertex AI requires the conversation history',
    )
  }
  if (req.questions) {
    throw new ModelError(
      'questions',
      'Vertex AI does not answer typed questions',
    )
  }
  if (
    req.modalities?.includes('audio') ||
    (!image && req.modalities?.includes('image'))
  ) {
    throw new ModelError(
      'input',
      'The Vertex AI model does not produce the requested modality',
    )
  }
  let instructions = req.instructions ? [req.instructions] : []
  let contents = contentsOf(
    [...req.items, ...req.turnContext ?? []],
    instructions,
  )
  let tools = req.tools.map(({ name, description, parameters }) => ({
    name,
    description,
    parametersJsonSchema: parameters,
  }))
  let effort = req.effort?.toLowerCase()
  let thinkingLevel = effort &&
    ({
      minimal: 'LOW',
      low: 'LOW',
      medium: 'MEDIUM',
      high: 'HIGH',
      xhigh: 'HIGH',
      max: 'HIGH',
    })[effort]
  if (!image && Object.keys(req.input ?? {}).length) {
    throw new ModelError(
      'input',
      'Vertex AI text models accept conversation items and tools',
    )
  }
  return {
    contents,
    systemInstruction: instructions.length
      ? { parts: instructions.map((text) => ({ text })) }
      : undefined,
    tools: !image && tools.length
      ? [{ functionDeclarations: tools }]
      : undefined,
    generationConfig: {
      maxOutputTokens: image ? imageTokens(req) : req.tokens,
      ...image
        ? {
          responseModalities: req.modalities?.includes('text')
            ? ['TEXT', 'IMAGE']
            : ['IMAGE'],
          ...imageOptions(req.input ?? {}),
        }
        : { thinkingConfig: thinkingLevel ? { thinkingLevel } : undefined },
    },
  }
}
