## Music and sound effects

`lyria-3-pro-preview` on Google Cloud Vertex AI makes a full song, and
`lyria-3-clip-preview` a 30-second one. The entry's text is the prompt, a PNG or
JPEG on it sets the mood, and `sending.input` takes nothing.

    await apply({
      entity: { eid: '$song' },
      entry: { session: band },
      content: { body: 'A slow harp waltz, instrumental, with a warm ending' },
      using: { provider: 'vertex-ai', model: 'lyria-3-pro-preview' },
    })

`eleven_text_to_sound_v3` on ElevenLabs makes one sound effect of up to 30
seconds from the entry's text. Its `sending.input` takes `duration` (0.5 to 30
seconds; the model chooses when unset), `loop` (`true` for a clip that repeats
without a seam) and `prompt_influence` (0 to 1).

    await apply({
      entity: { eid: '$sound' },
      entry: { session: smith },
      content: { body: 'A forge hammer ringing on an anvil' },
      using: { provider: 'elevenlabs', model: 'eleven_text_to_sound_v3' },
      sending: { input: { duration: 2 } },
    })

Each reply is an `entry` with `attachment.artifact` pointing to an `artifact`
row of type `audio/mpeg`, played from `./api/blob/<artifact-id>`. Both spend the
space's budget, as
[Models and pricing](models-and-pricing.md#models-and-pricing) prices them.
