---
name: models
description: "AI Models (yaks.app). Calling AI models (LLMs) from an app with no API key: a page writes a transcript entry naming a model, the app's store calls the model, and the reply is written as rows in the same transcript for any subscribed page to receive. Model family names select the latest available version. Instructions, typed questions answered as rows (a choice, a yes-or-no, a score), image generation with GPT Image and Nano Banana, video generation with Veo, music with Lyria, sound effects with ElevenLabs, audio from a connected model, builders over stored rows, a single synchronous call through ./api/ai/run or a worker's AI binding, speech spoken and heard through ./api/speech (a recording posted or kept at ./api/blob and heard whole, or a microphone heard live over a WebSocket, each with its speakers' turns), image input from an uploaded image, document extraction workflows, the commands a model may call, who may call a model, and model prices and how platform and connected models are paid for."
---

# AI Models

The guide's map is at <https://yaks.app/docs.md>. This page covers how an app
calls an AI model: the rows that ask, the rows written back, and what calls
cost.

An app needs no API key in its code and no server of its own to use a model. It
writes a row that asks; the app's store calls the model and writes the answer
back as rows. A connected model uses the app's integration, and its key stays in
the space's vault. A page subscribed to the transcript receives the answer when
it is written.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Models and media by task](models-and-media-by-task.md)
- [Model families and exact versions](model-families-and-exact-versions.md)
- [Transcripts, entries and turns](transcripts-entries-and-turns.md)
- [Typed questions and structured answers](typed-questions-and-structured-answers.md)
- [Image generation](image-generation.md)
- [Video generation](video-generation.md)
- [Music and sound effects](music-and-sound-effects.md)
- [Audio generation with a connected model](audio-generation-with-a-connected-model.md)
- [Builders: model output for each stored row](builders-model-output-for-each-stored-row.md)
- [Synchronous calls with ./api/ai/run](synchronous-calls-with-apiairun.md)
- [Speech with ./api/speech](speech-with-apispeech.md): ElevenLabs voices:
  "provider": "elevenlabs"; OpenRouter transcription: ?provider=openrouter;
  Hearing a long recording: {"blob"}
- [Speech with ./api/speech (part 2)](speech-with-apispeech-part-2.md): Hearing
  as it is spoken: ./api/speech/listen
- [Image input (vision models)](image-input-vision-models.md): Inline images in
  synchronous calls
- [Commands a model may call](commands-a-model-may-call.md)
- [Who may call a model](who-may-call-a-model.md)
- [Models and pricing](models-and-pricing.md): Which text models the Free plan
  pays for; Your own API key
