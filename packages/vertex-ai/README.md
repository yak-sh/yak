# @yaks/vertex-ai

The `vertex-ai` provider serves Gemini over the Google Cloud Vertex AI global
endpoint. It streams text, supports tool calls through the model interface, and
writes Nano Banana 3 images to the host's artifact store. The host records a
model and its provider's offering after it answers a request.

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
and `output_format` in its input. Image formats are PNG and JPEG. A host that
keeps private media receipts can recover an image without purchasing it again.

Usage is metered at Google Cloud's
[global Standard PayGo rates](https://cloud.google.com/model-garden/pricing). A
host may reserve and settle the call against its own budget. Credits applied by
Google Cloud depend on the project's billing account.
