## Models and media by task

The latest Astra is the Operator’s strongest model for app design and uses more
of the space’s model budget than its usual hosted model. The Operator weighs
that budget and decides when to use the `astra` model family. A space owner can
set Astra as the standing choice for design or clear that setting to let the
Operator decide per request.

An agent connected to yaks.app can write and read an app's model requests and
replies using `graph_apply` and `graph_query` scoped to that app. The same app
permissions and space allowance apply whether the write comes from the agent, a
page, or a worker.

Claude's connector directory does not accept connectors that make images, video
or audio with AI models. Called through the address that directory lists,
`https://yaks.app/mcp/claude`, `operator_chat` refuses to start such a model,
and the builder tools are not offered. The person can make the media on
yaks.app, in the app or by asking their Operator there. A custom connector at
`https://yaks.app/mcp`, in Claude or any other client, has no such limit.

| Task                                 | App or agent entry point                                                                                                                                                                                                                                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask a text model                     | Write a [transcript entry](transcripts-entries-and-turns.md#transcripts-entries-and-turns), or make a [synchronous call](synchronous-calls-with-apiairun.md#synchronous-calls-with-apiairun).                                                                                                                                         |
| Read a scan or photo                 | Send an [uploaded image](image-input-vision-models.md#image-input-vision-models) to a vision model. [Document Processing Workflows](https://yaks.app/docs/code#document-processing-workflows) turns its answer into app rows for review.                                                                                              |
| Search by meaning                    | Use [`.near`](https://yaks.app/docs/querying#similarity-search-near) with an entity's embedding to find similar rows, or [document search](https://yaks.app/docs/files#searching-documents) with query text. For raw embedding vectors, use a [synchronous call](synchronous-calls-with-apiairun.md#synchronous-calls-with-apiairun). |
| Transcribe a recording or microphone | [ElevenLabs](speech-with-apispeech.md#speech-with-apispeech) through `./api/speech/hear` for recordings or `./api/speech/listen` for microphones, using the space budget, or a connected [OpenRouter](speech-with-apispeech.md#openrouter-transcription-provideropenrouter) account for recordings.                                   |
| Generate spoken audio                | [ElevenLabs](speech-with-apispeech.md#elevenlabs-voices-provider-elevenlabs) through `./api/speech/speak` or the Operator’s `speech_new`. Uses the space budget or the connected account when selected.                                                                                                                               |
| Generate an image                    | [GPT Image or Nano Banana](image-generation.md#image-generation) writes an attachment the app can display.                                                                                                                                                                                                                            |
| Generate a video                     | [Veo](video-generation.md#video-generation) writes an MP4 attachment, with sound, the app can play.                                                                                                                                                                                                                                   |
| Generate music or a sound effect     | [Lyria or ElevenLabs](music-and-sound-effects.md#music-and-sound-effects) writes an audio attachment the app can play.                                                                                                                                                                                                                |
| Upload a file                        | [`upload` or `POST ./api/blob`](https://yaks.app/docs/files#http-endpoints-for-uploads-apiblob). An agent with a local file can use a [space grant](https://yaks.app/docs/steps#the-two-tools).                                                                                                                                       |
| Use an outside service               | [Connections and egress](https://yaks.app/docs/code#api-keys-and-connections) let pages, workers and agent scripts call a connected service.                                                                                                                                                                                          |
| Run a workflow                       | [Workflow rules and recorded calls](https://yaks.app/docs/code#workflow-rules-and-calls) run in the store. The person's own agent can also [answer a builder step](https://yaks.app/docs/steps) using its own tools and subscription.                                                                                                 |
