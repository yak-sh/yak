## Image generation

Use `gpt-image` for the latest OpenAI GPT Image model. To pin a release for
detailed work or fast iteration, use a version such as `gpt-image-2.6-sunburst`
or `gpt-image-2.6-flare`. The entry's text is the prompt. `sending.input` may
set `size` (`auto` or `WIDTHxHEIGHT`, both edges multiples of 16), `quality`
(`auto`, `low`, `medium`, `high`, `xhigh`, `max`), `background`, `output_format`
(`png`, `jpeg` or `webp`), `output_compression`, `moderation` and `complexity`.
The store refuses other fields.

    await apply({
      entity: { eid: '$picture' },
      entry: { session: easel },
      content: { body: 'A yak in gouache on a cream background' },
      using: { model: 'gpt-image' },
      sending: { input: { size: '1024x1024', quality: 'low' } },
    })

The reply is an `entry` with `attachment.artifact` pointing to an `artifact`
row, as with audio, and the page shows it from `./api/blob/<artifact-id>`. A
prompt OpenAI declines receives a `refusal` entry.

Use `using: { model: 'nano-banana' }` for the latest Nano Banana model from
Google Cloud Vertex AI. It writes the same attachment and uses the same space
budget. Omit `sending.input` to use its default size.

For reference-based generation or editing, use the same
[image attachments](image-input-vision-models.md#image-input-vision-models) as a
vision transcript. GPT Image accepts up to 16 PNG, JPEG or WebP references, at
most 14 MiB each. Generated output attachments remain for display until
explicitly attached to a later request with `audience: 'model'`.

Reference requests reserve a finite cost estimate from the same space budget.
The provider's measured text, image input and output usage settles once, even if
it exceeds the estimate; later calls use the updated balance.
