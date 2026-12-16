# @yaks/vertex-ai

The `vertex-ai` provider serves Gemini over the Google Cloud Vertex AI global
endpoint. It streams text, supports tool calls through the model interface, and
writes Nano Banana 3 images and Veo 3.1 videos to the host's artifact store. The
host records a model and its provider's offering after it answers a request.

Add the package to the local harness's plugin list with a vault reference.

```json
{
  "use": "@yaks/vertex-ai",
  "with": {
    "key": { "secret": "GOOGLE_VERTEX_SERVICE_ACCOUNT" }
  }
}
```

Store a dedicated Google Cloud service account JSON key under that name. The
service account needs `aiplatform.endpoints.predict` in its billing-enabled
project, with the Vertex AI API enabled. Requests use the project in the JSON
key and exchange a signed assertion for a short-lived OAuth token. The provider
has no dependency on the interactive `gcloud` login.

`yak model list --provider vertex-ai` lists the catalogue, each text model with
its grade: `gemini-4-carbon` (frontier, deep reasoning), `gemini-4-neon`
(strong, code and agents), `gemini-4-hydrogen` and `gemini-3.8-flash` (mid), and
`gemini-3.5-flash-lite` (small). `gemini-nano-banana-3` makes images. The image
request can include reference images and accepts `size`, `quality`, `background`
and `output_format` in its input. Image formats are PNG and JPEG.

`veo-3.1-generate-001`, `veo-3.1-fast-generate-001` and the preview
`veo-3.1-lite-generate-001` make MP4 videos. A request's words since the last
reply are the prompt, and one PNG or JPEG among them is the first frame. Its
input accepts `duration` (4, 6 or 8 seconds), `resolution`, `audio` and
`aspect_ratio`. The provider starts a long-running prediction and asks after it
every 10 seconds until the video is ready. Veo bills each second at a rate set
by the resolution and the sound, so the request's quote is its cost.

A host that keeps private media receipts can recover an image or a video without
purchasing it again.

Usage is metered at Google Cloud's
[global Standard PayGo rates](https://cloud.google.com/model-garden/pricing),
and video at
[Veo's rates](https://cloud.google.com/vertex-ai/generative-ai/pricing#veo). A
host may reserve and settle the call against its own budget. Credits applied by
Google Cloud depend on the project's billing account.
