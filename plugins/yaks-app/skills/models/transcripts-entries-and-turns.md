## Transcripts, entries and turns

A transcript is any entity with a `session` component. Each line of it is an
`entry`. An entry that names a model with `using` asks for a turn, and `sending`
on the same entry sets what the model is sent:

    import { apply, subscribe } from './api/client.js'

    let smith = crypto.randomUUID()
    await apply([
      { entity: { eid: smith }, doc: { title: 'The smith' }, session: {} },
      {
        entity: { eid: '$said' },
        entry: { session: smith },
        content: { body: 'A stranger walks up to the forge.' },
        using: { model: 'luna' },
        sending: {
          instructions: 'You are the village smith: gruff, kind, brief.',
        },
      },
    ])

`using` selects the model and holds only `provider`, `model` and `effort`.
`using.model` accepts a
[model family](model-families-and-exact-versions.md#model-families-and-exact-versions)
or an exact model name. For an exact model, `using.provider` can select Workers
AI (`workers-ai`), OpenAI (`openai`), Anthropic (`anthropic`), Google Cloud
Vertex AI (`vertex-ai`), ElevenLabs sound effects (`elevenlabs`), or the app's
connected OpenRouter account (`openrouter`). Without `using.provider`, the store
uses the model's sole known provider. An untried `@cf/` model or `typesafe/jev`
resolves to `workers-ai`. An unknown or ambiguous selection receives a `refusal`
entry and the transcript becomes `failed`.

`sending` holds what the model is sent, and `sending.instructions` is what a
conversational model is told before the transcript. The store refuses
`instructions` or `window` written inside `using`, as it refuses any property
the vocabulary does not declare.

`using` and `sending` stay in force for the rest of the transcript: each turn
uses the newest `using` and the newest `sending` that any entry carries. After
the first entry with `using`, every new entry with `content` asks for another
turn with the model and instructions in force, so a later entry carries `using`
or `sending` only to change them.

Three more properties limit what a turn costs. `sending.window` is how many of
the transcript's newest lines the model reads, extended back to the line that
began the turn the window would otherwise cut into; without it every turn reads
the whole transcript, so each new line makes a long conversation more expensive.
`using.effort` sets how much reasoning the model does before it answers:
DeepSeek V4.1 Flash accepts `none`, `low`, `high` or `max`, and every reasoning
token is billed as output. `sending.tokens` is the most a reply may write,
reasoning included; a platform model writes at most 4,096 tokens without it,
which a long answer (a builder's over many rows) needs more than.

    using: {
      provider: 'workers-ai',
      model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
      effort: 'low',
    },
    sending: {
      instructions: 'You are the village smith: gruff, kind, brief.',
      window: 16,
    },

The store writes its response as more entries in the same transcript:

- an `ask` — the moment the model was asked, with what the call used (`usage`)
- the reply — `content { body }` with `output { source }` naming the ask

A page receives the reply through a subscription, like any other change:

    subscribe(`.entry.session=${smith}&?content&?refusal`, (rows) => {
      for (let row of rows) {
        if (row.content) console.log(row.content.body)
      }
    })

No polling is needed: the write that asks returns at once, and the reply arrives
through the subscription shortly after. Each turn sends the model the
transcript's lines: the entries written to it, the model's replies, and any
command calls and their results, but not the `ask` entries, errors, or typed
questions and answers. It sends all of them, or only the newest lines
`sending.window` counts. `session.status` gives the transcript's state:
`pending` while a turn is owed, `settled` once the model has answered, `failed`
when it could not be asked.
