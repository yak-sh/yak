## Video generation

Use `using: { model: 'veo-fast' }` for the latest Veo Fast model from Google
Cloud Vertex AI, `veo` for its best quality, or `veo-lite` for its cheapest
clips. The entry's text is the prompt, and an image attached to the same entry
with `audience: 'model'` is the video's first frame (one PNG or JPEG, up to 14
MiB). `sending.input` may set `duration` (`4`, `6` or `8` seconds; 8 when
unset), `resolution` (`720p`, the default, or `1080p`; `4k` on `veo` and
`veo-fast`), `audio` (`false` for a silent clip, which costs less) and
`aspect_ratio` (`16:9`, the default, or `9:16`). The store refuses other fields.

    await apply({
      entity: { eid: '$clip' },
      entry: { session: reel },
      content: { body: 'A yak walks through falling snow at dusk' },
      using: { model: 'veo-fast' },
      sending: { input: { duration: 4 } },
    })

A 4-second `veo-lite` clip takes about 20 seconds, and a longer or finer one
longer. The reply is an `entry` with `attachment.artifact` pointing to an
`artifact` row of type `video/mp4`, as with images, and the page plays it from
`./api/blob/<artifact-id>`. A prompt Google declines, or a video its safety
filters hold back, receives a `refusal` entry. Veo bills each second it makes,
so the call holds and is charged exactly that, as the table in
[Models and pricing](models-and-pricing.md#models-and-pricing) prices it.
