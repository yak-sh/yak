import {
  affordable,
  charged,
  type Item,
  type Model,
  ModelError,
  type Native,
  type Request,
  requestBound,
  type Spending,
} from '@yaks/model'

let item = (value: unknown): Item => {
  let { role, content } = Object(value)
  if (typeof content != 'string') {
    throw new ModelError('input', 'Vertex AI direct messages need text content')
  }
  switch (role) {
    case 'system':
    case 'developer':
      return { kind: 'instruction', text: content }
    case 'user':
      return { kind: 'user', text: content }
    case 'assistant':
      return { kind: 'assistant', text: content }
    default:
      throw new ModelError('input', 'Unsupported Vertex AI direct message role')
  }
}

let asked = (model: string, input: unknown): Request => {
  let body = Object(input)
  let tokens = body.max_tokens ?? body.max_completion_tokens ?? 4096
  if (!Number.isSafeInteger(tokens) || tokens <= 0) {
    throw new ModelError(
      'input',
      'Vertex AI max_tokens must be a positive integer',
    )
  }
  let items: Item[] = Array.isArray(body.messages)
    ? body.messages.map(item)
    : typeof body.prompt == 'string'
    ? [{ kind: 'user', text: body.prompt }]
    : []
  if (!items.length) {
    throw new ModelError('input', 'Send a prompt or messages to Vertex AI')
  }
  return {
    model,
    items,
    tokens,
    effort: typeof body.reasoning_effort == 'string'
      ? body.reasoning_effort
      : undefined,
    tools: [],
  }
}

/** The metered text door to `model`, serving the text models `names`. */
export let direct = (
  model: Model,
  names: string[],
  spending: Spending,
): Native => ({
  serves: (name) => names.includes(name),
  run: async (name, input) => {
    let info = names.includes(name) ? await model.info?.(name) : undefined
    if (!info?.price || !info.context) {
      throw new ModelError(
        'model',
        'Vertex AI has no direct text model ' + name,
      )
    }
    let req = asked(name, input)
    let { price, context } = info
    let hold = await spending.hold((remaining) =>
      affordable(
        price,
        requestBound(req, context),
        remaining,
        Math.min(info.output ?? Infinity, req.tokens!),
      )
    )
    let reply
    try {
      reply = await model({ ...req, tokens: hold.value.tokens })
    } catch (error) {
      await hold.settle(0, false)
      if (error instanceof ModelError && error.code == 'limit') {
        spending.report?.(error, name)
      }
      throw error
    }
    let done = charged(reply, price, hold.value.dollars)
    await hold.settle(done.dollars, done.reported)
    await spending.answered?.(name, info)
    let response = reply.items.flatMap((item) =>
      item.kind == 'assistant' ? [item.text] : []
    ).join('\n')
    return { response, usage: reply.usage, model: reply.model }
  },
})
