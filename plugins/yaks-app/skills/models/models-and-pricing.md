## Models and pricing

For models listed by OpenRouter, the model catalogue refreshes API list prices
daily, including the higher rate above a long-context threshold. If the listing
is unavailable, the last known rates remain in use. Past request costs are not
recalculated.

These platform models spend the space's monthly yaks.app budget:

| model                                                      | for             | per million tokens in | out   |
| ---------------------------------------------------------- | --------------- | --------------------- | ----- |
| `@cf/deepseek-ai/deepseek-v4.1-flash-1017`                 | chat, and tools | $0.30                 | $1.20 |
| `@cf/meta/llama-4-scout-17b-16e-instruct`                  | pictures        | $0.27                 | $0.85 |
| `typesafe/jev`                                             | typed questions | $0.042                | free  |
| `@cf/baai/bge-base-en-v1.5`                                | embeddings      | $0.067                | —     |
| `gpt-image-2.6-sunburst`, `-flare`, and their 2.5 releases | images          | $5 text, $8 image     | $30   |
| `gemini-4-carbon`                                          | deep reasoning  | $4                    | $20   |
| `gemini-4-neon`                                            | code and agents | $3                    | $15   |
| `gemini-4-hydrogen`                                        | chat, and tools | $1.50                 | $7.50 |
| `gemini-3.8-flash` (until January 1, 2027)                 | chat, and tools | $0.75                 | $3.75 |
| `gemini-3.5-flash-lite`                                    | chat, and tools | $0.30                 | $2.50 |
| `gemini-nano-banana-3`                                     | images          | $1.50                 | $30   |

Veo is priced per second of video, by its resolution and whether it has sound:

| model                       | 720p, sound | 720p, silent | 1080p, sound | 1080p, silent | 4K, sound | 4K, silent |
| --------------------------- | ----------- | ------------ | ------------ | ------------- | --------- | ---------- |
| `veo-3.1-generate-001`      | $0.40       | $0.20        | $0.40        | $0.20         | $0.60     | $0.40      |
| `veo-3.1-fast-generate-001` | $0.10       | $0.08        | $0.12        | $0.10         | $0.30     | $0.25      |
| `veo-3.1-lite-generate-001` | $0.05       | $0.03        | $0.08        | $0.05         | —         | —          |

An 8-second `veo-fast` clip at 720p with sound costs $0.80.

A `lyria-3-pro-preview` song costs $0.08 and a `lyria-3-clip-preview` clip
$0.04. An `eleven_text_to_sound_v3` sound costs $0.12 per minute of audio; a
call that names no `duration` holds the price of 30 seconds and is charged for
the length it gets.

A GPT Image call holds twice what OpenAI's calculator says its image costs (the
largest size and `max` quality when unset) and is charged what OpenAI reports it
used: a 1024x1024 `low` image is about $0.025.

Every call on yaks.app's key is charged at its model's price against that
budget, which belongs to the space the app is in. What one space spends never
counts against another. The Operator and app voice calls spend it too.
`app_list` shows what each space spent.

`bytedance-seed/seed-audio-1-0` uses the app's connected OpenRouter account.
OpenRouter bills that account for generated audio at its published rate; it does
not spend the space's yaks.app budget.

### Which text models the Free plan pays for

On the Free plan, a transcript's turn on yaks.app's key asks a text model listed
at up to $5 per million output tokens, such as the `luna` and `claude-haiku`
families. A dearer one, such as `sol`, `claude-sonnet` or `astra`, is refused
with `refusal { code: 'limit' }`. The Plus plan and the Pro plan ask any model,
within their budget.

### Your own API key

Connect an API key to the app and its members' transcript turns go on that key
instead: the provider bills that account, the space's budget is neither checked
nor spent, and the Free plan's model limit doesn't apply. Call
`store_connection_need` for the app with one of these integrations, and paste
the key on the space's connections page:

| `using.provider` | integration  |
| ---------------- | ------------ |
| `openai`         | `openai-api` |
| `anthropic`      | `anthropic`  |
| `openrouter`     | `openrouter` |

A visitor's turn still counts against the visitors' share of the space's budget:
to OpenAI or Anthropic it goes on yaks.app's key, and to OpenRouter on yours.
`./api/ai/run` and speech are unchanged by these connections.

A call that starts under the budget finishes even if it goes over. The next one
is refused: the transcript gets a `refusal { code: 'limit' }` entry whose
`content.body` says which limit it reached, and the transcript stays `failed`
until a new entry asks again, on the 1st of the month or once the space's budget
is raised. A `refusal` row is the platform's, so a listing leaves it out unless
the filter names `refusal` or asks for transcript `entry` rows. Subscribe with
`&?refusal` to show the message.

A model's rate limit is shared by every app on the platform. A turn that hits it
is retried; after three failures in a row the transcript stays `failed` until a
new entry asks.

Builder definition edits do not regenerate existing outputs.
`store_builder_build` without redo flags builds only new bindings or changed
inputs. `outdated: true` redoes selected bindings made under an older
definition; `rebuild: true` redoes every selected binding, including unchanged
ones. Both accept `only` and `limit`. Try an alternate template or model as a
shadow first. `.build.outdated=true` finds older definitions;
`.built.current=true` keeps selecting the chosen take until its binding
disappears or another take is chosen. A successful redo adds takes, newest
chosen by default; `store_builder_choose` chooses a retained earlier output
without spending. List all takes with `.built.build=<build>&*`; `.chosen` shows
the one in use.
