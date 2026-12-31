## Synchronous calls with `./api/ai/run`

A page that needs the answer in the response to its own request, rather than in
a transcript, POSTs the model's name and its input to `./api/ai/run`:

    let res = await fetch('./api/ai/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: '@cf/baai/bge-base-en-v1.5',
        input: { text: ['a stranger at the forge'] },
      }),
    })
    let { data } = await res.json()

`input` is what Workers AI takes for that model (its page at
<https://developers.cloudflare.com/workers-ai/models/>), and the response is the
model's output. These chat models are answered by OpenAI's model of matching
ability, at its price:

| model                                     | answered by     | per million tokens in | out   |
| ----------------------------------------- | --------------- | --------------------- | ----- |
| `@cf/zai-org/glm-5.3-flash`               | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/meta/llama-4-scout-17b-16e-instruct` | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/google/gemma-4-26b-a4b-it`           | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/openai/gpt-oss-120b`                 | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/zai-org/glm-5.3`                     | `gpt-6.1-terra` | $1.25                 | $5    |

Their answer is OpenAI's chat completion, with the text also in `response` and
any tool calls also in a flat `tool_calls`, so code that reads either keeps
working. `max_tokens` is the most the answer may use, and the model does no
reasoning first unless `reasoning_effort` asks for some; `temperature` and the
other sampling settings are not used. Google Cloud Vertex AI answers
`gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-3.8-flash` and
`gemini-3.5-flash-lite`. Send `input: { prompt }` or `input: { messages }` and
read the text from `response` in the result. Workers AI answers its own models,
including embeddings. Use a transcript to keep what a model said. An app's
worker calls a model the same way through a binding: `"ai": { "binding": "AI" }`
in its `wrangler.jsonc` gives it `env.AI.run(model, input)` (see
[Backend Code](/docs/code)), which calls the model as the app itself.

For Workers AI text-to-speech models such as `@cf/deepgram/aura-2-en`, send
`input: { text, speaker }`. The HTTP response contains audio bytes and
`env.AI.run` returns its readable stream. The space pays the published rate per
input character.
[Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

To keep calls from the same conversation on the same cache-capable model worker,
add a stable `session_id` beside `model` and `input`, or send the
`x-session-affinity` header (the header takes precedence). An app's worker can
use `env.AI.run(model, input, {extraHeaders: {'x-session-affinity': session}})`.
Existing calls with only `model` and `input` keep working. Affinity is a routing
hint: it does not guarantee a cache hit, and not every model supports it.
Transcripts send their session id automatically; keep instructions and tools
stable where their meaning has not changed.

The same people who may ask for a turn (see Who may call a model, below) may
call it, and it spends the same space budget. A refusal uses the error format
every endpoint uses, `{error: {code, message}}`: `400` for a model not offered
here or an input the model refuses, `429` past the budget, with a message that
says so, and `503` while the model is busy. Show the person `error.message`.
