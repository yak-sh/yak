## Model families and exact versions

A **model family** is a name that selects the latest available version when an
app calls a model. Use the name in `using.model` when writing a transcript entry
or a builder with `apply` from `./api/client.js`. The same field works with the
app-scoped MCP tool `graph_apply`. Use `model` for an override in
`store_builder_build`. When overriding a builder that specifies a different
provider, pass the family’s `provider` as well.

| Model family      | Provider    | Output | For                                                         | Grade    |
| ----------------- | ----------- | ------ | ----------------------------------------------------------- | -------- |
| `astra`           | `openai`    | Text   | OpenAI's strongest model, for design and hard reasoning     | frontier |
| `sol`             | `openai`    | Text   | OpenAI's everyday model for chat, tools and code            | strong   |
| `terra`           | `openai`    | Text   | OpenAI's mid-priced model                                   | mid      |
| `luna`            | `openai`    | Text   | OpenAI's quick, cheap model                                 | small    |
| `claude-fable`    | `anthropic` | Text   | Anthropic's strongest model                                 | frontier |
| `claude-opus`     | `anthropic` | Text   | Anthropic's model for long agent work and code              | strong   |
| `claude-sonnet`   | `anthropic` | Text   | Anthropic's faster, cheaper model                           | mid      |
| `claude-haiku`    | `anthropic` | Text   | Anthropic's quick, cheap model                              | small    |
| `gemini-carbon`   | `vertex-ai` | Text   | Google's strongest model, for deep reasoning; slow to start | frontier |
| `gemini-neon`     | `vertex-ai` | Text   | Google's fast model for code and agents                     | strong   |
| `gemini-hydrogen` | `vertex-ai` | Text   | Google's mid-priced Gemini 4                                | mid      |
| `gemini`          | `vertex-ai` | Text   | Gemini Flash: quick answers at a low price                  | mid      |
| `gpt-image`       | `openai`    | Image  | OpenAI's image model                                        |          |
| `nano-banana`     | `vertex-ai` | Image  | Google's image model, up to 8K                              |          |
| `veo`             | `vertex-ai` | Video  | Google's video model, with sound, up to 4K                  |          |
| `veo-fast`        | `vertex-ai` | Video  | Veo at about a quarter of the price, for most clips         |          |
| `veo-lite`        | `vertex-ai` | Video  | Veo's cheapest clips, up to 1080p; a preview                |          |

A grade says how capable a model is, weakest first: small, mid, strong,
frontier. A stronger grade costs more of the space's budget per token. Google
names its models after elements (Carbon, Neon, Hydrogen) and speeds (Flash,
Flash-Lite); the table says what each is for. `gemini-3.5-flash-lite`, the
smallest and cheapest Gemini, is called by its exact name.

The provider is optional for these names. When a newer priced model row is added
to `yak/platform`, new turns using the same family name select that version. The
selected version's price applies to the space budget. To pin a version, specify
its exact model name, such as `gpt-6.3-astra` or `gpt-image-2.6-flare`.

Within each provider, the text families run from strongest to fastest and
cheapest: `astra`, `sol`, `terra`, `luna` from OpenAI, and `claude-fable`,
`claude-opus`, `claude-sonnet`, `claude-haiku` from Anthropic. `luna` and
`claude-haiku` suit quick, high-volume work such as sorting, tagging and short
replies.

To populate a model picker, import `modelFamilies` from `./api/client.js`. The
array contains the family names that `using.model` accepts.
