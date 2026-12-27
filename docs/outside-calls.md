# Outside Service Calls

This inventory lists where the code in `packages/` and `workers/` sends a
request to a service we do not run. At commit
[`965854a0b9`](https://github.com/yak-sh/yak/tree/965854a0b9030d8f41257c0b56de42dc326a712f)
there are **149 doors in 108 files**, in 22 caller families.

A **door** is one source expression that hands a request to an outside service:
a `fetch`, a binding method, a socket, an SDK call or a subprocess.

## Counting criteria

- A door is counted where its client sends the request. The functions that call
  that client are its callers, not more doors.
- Two send expressions in one file are two doors, even when they reach the same
  service.
- A function that only passes on a request another client made is a relay, and
  is not counted.
- An SDK that takes our `fetch` is counted at that `fetch`. An SDK that sends
  for itself is counted where we call or configure it.
- A subprocess is counted where it is started, if any of its commands reach an
  outside service. One runner can also run local commands.
- Tests, fixtures, benchmarks, probes, documentation examples and code that runs
  in a visitor's browser are not counted.

The list came from searching for send expressions, injected senders, bindings,
sockets, SDK imports and subprocesses, then reading the source around the
candidates. It is a source reading: no service was called. A call written in a
form those searches do not match could be missing.

## Families

| Family                              |   Doors | Transport         | Migration task |
| ----------------------------------- | ------: | ----------------- | -------------- |
| Cloudflare account API              |       7 | HTTP              | T-11162        |
| Cloudflare command-line tools       |       7 | subprocess        | T-11162        |
| Compiler package registry           |       2 | HTTP              | T-11162        |
| DNS and domain checks               |       3 | HTTP, resolver    | T-11162        |
| Cloudflare Workers AI               |      11 | binding, HTTP     | T-11241        |
| Cloudflare Browser Run              |       2 | binding           | T-11242        |
| Cloudflare Images, Media and Stream |      13 | binding, HTTP     | T-11242        |
| Cloudflare Realtime                 |       1 | HTTP              | T-11242        |
| Model providers                     |      22 | HTTP, socket      | T-11243        |
| Voice providers                     |       6 | HTTP, socket      | T-11163        |
| Phone providers                     |       4 | HTTP              | T-11163        |
| Email and push                      |       8 | HTTP, binding     | T-11163        |
| Payments and print                  |       5 | HTTP              | T-11245        |
| Chat platforms                      |      17 | HTTP, socket, SDK | T-11246        |
| Advertising, social and maps        |       4 | HTTP              | T-11163        |
| OAuth and connections               |      10 | HTTP, SDK         | T-11166        |
| MCP servers                         |       2 | HTTP, SDK         | T-11166        |
| App and script calls                |       2 | HTTP              | T-11166        |
| Addresses a person or app names     |       7 | HTTP, subprocess  | T-11166        |
| Git remotes                         |       3 | HTTP, subprocess  | T-11183        |
| Model command-line tools            |       3 | subprocess        | T-11184        |
| Secrets, packages and model files   |      10 | HTTP, subprocess  | T-11185        |
| **Total**                           | **149** |                   |                |

| Migration task | Doors |
| -------------- | ----: |
| T-11162        |    19 |
| T-11163        |    22 |
| T-11242        |    16 |
| T-11246        |    17 |
| T-11241        |    11 |
| T-11243        |    22 |
| T-11245        |     5 |
| T-11166        |    21 |
| T-11183        |     3 |
| T-11184        |     3 |
| T-11185        |    10 |

## Doors

Line numbers link to the pinned commit. "Repeats today" is what the door's own
client or named caller does after a failure. "None" means no repeat was found
there; an effect that calls the client can still run again. It does not mean
that a repeat is safe: each migration declares that per operation.

`call` marks a door moved onto [@yaks/outside](../packages/outside/README.md).

### Cloudflare account API

T-11162. Doors: 7.

| File                                  | Lines                                                                                                                       | Calls                                                                                                                                 | Repeats today                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `packages/cloudflare/api.ts`          | [143](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/api.ts#L143)          | `resent`, under the scripts, zones, hostnames, D1, R2, Queues, registrar, analytics, telemetry, builds, tenant and source-map clients | `call`                         |
| `packages/cloudflare/app-account.ts`  | [77](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/app-account.ts#L77)    | the app account relay's own request                                                                                                   | `call`, on the calling side    |
| `packages/tunnel/cloudflare.ts`       | [62](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/tunnel/cloudflare.ts#L62)         | tunnels, VPC services and gateway scripts                                                                                             | `call`, through `resent`       |
| `packages/cloudflare/image.ts`        | [56](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/image.ts#L56)          | container registry manifest check                                                                                                     | `call`, through `resent`       |
| `packages/cloudflare/build-events.ts` | [198](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/build-events.ts#L198) | Workers Builds deploy hook                                                                                                            | `call`, sent once              |
| `packages/admin/service.ts`           | [459](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/admin/service.ts#L459)           | Workers Builds deploy hook, from the deploy catch-up                                                                                  | `call`, sent once; reschedules |
| `packages/durable-object/relocate.ts` | [169](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/durable-object/relocate.ts#L169) | the location `cf.json` names                                                                                                          | `call`                         |

### Cloudflare command-line tools

T-11162. Doors: 7.

| File                              | Lines                                                                                                                   | Calls                                                   | Repeats today                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------- |
| `packages/cloudflare/deploy.ts`   | [369](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/deploy.ts#L369)   | Wrangler deploys, uploads and secrets                   | `call`, for a replayable command |
| `packages/cloudflare/wrangler.ts` | [56](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/wrangler.ts#L56)   | Wrangler for the tracker and model Workers              | `call`, in release.ts            |
| `packages/cloudflare/deployed.ts` | [83](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/deployed.ts#L83)   | `wrangler auth token`                                   | none; see Exceptions             |
| `packages/cloudflare/siblings.ts` | [152](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/siblings.ts#L152) | Wrangler reads of sibling Workers                       | none; see Exceptions             |
| `packages/cloudflare/image.ts`    | [30](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/image.ts#L30)      | `docker push`, registry login and `wrangler containers` | `call`, except registry login    |
| `packages/admin/subprocess.ts`    | [41](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/admin/subprocess.ts#L41)      | Wrangler, `git` against origin and `gh api`             | `call` for Wrangler              |
| `packages/tunnel/service.ts`      | [69](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/tunnel/service.ts#L69)        | `cloudflared`                                           | restarts with a growing pause    |

### Compiler package registry

T-11162. Doors: 2.

| File                                     | Lines                                                                                                                        | Calls                                                | Repeats today                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------- |
| `packages/esbuild/resolve.ts`            | [47](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/esbuild/resolve.ts#L47)            | npm metadata and tarballs, for resolve.ts and npm.ts | `call` on a host; none in the container |
| `packages/esbuild/host/package-files.ts` | [58](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/esbuild/host/package-files.ts#L58) | a package's tarball                                  | `call`                                  |

### DNS and domain checks

T-11162. Doors: 3.

| File                                | Lines                                                                                                              | Calls                                      | Repeats today            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | ------------------------ |
| `packages/domains/doh.ts`           | [109](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/domains/doh.ts#L109)    | DNS over HTTPS, for domains and mail       | `call`                   |
| `packages/admin/service.ts`         | [242](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/admin/service.ts#L242)  | system resolver, for the Git remote's host | `call`, with `ls-remote` |
| `packages/directory/domain-zone.ts` | [302](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/workers/yak/domain-zone.ts#L302) | one look at a customer's address           | `call`, sent once        |

### Cloudflare Workers AI

T-11241. Doors: 11.

| File                               | Lines                                                                                                                                                                                                                                                                                                                                                         | Calls                      | Repeats today            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------ |
| `packages/workers-ai/mod.ts`       | [473](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/mod.ts#L473), [476](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/mod.ts#L476), [713](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/mod.ts#L713)    | model runs                 | `call`, sent once        |
| `packages/workers-ai/provider.ts`  | [298](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/provider.ts#L298)                                                                                                                                                                                                                                       | metered runs for apps      | `call`, sent once        |
| `packages/workers-ai/embedder.ts`  | [89](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/embedder.ts#L89)                                                                                                                                                                                                                                         | embeddings                 | `call`; splits the batch |
| `packages/workers-ai/documents.ts` | [51](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/documents.ts#L51)                                                                                                                                                                                                                                        | `toMarkdown`               | `call`, sent once        |
| `packages/workers-ai/list.ts`      | [117](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/list.ts#L117), [238](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/list.ts#L238), [257](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/list.ts#L257) | model pages and catalogue  | `call`                   |
| `packages/workers-ai/image.ts`     | [15](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/image.ts#L15)                                                                                                                                                                                                                                            | published prices           | `call`                   |
| `packages/workers-ai/audio.ts`     | [170](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/audio.ts#L170)                                                                                                                                                                                                                                          | a generated file's address | `call`, sent once        |

### Cloudflare Browser Run

T-11242. Doors: 2.

| File                             | Lines                                                                                                                | Calls                                         | Repeats today                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------- |
| `packages/browser/cloudflare.ts` | [22](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/browser/cloudflare.ts#L22) | managed and rendered pages, through Puppeteer | `call`; the visit connects again |
| `workers/yak/browser/index.ts`   | [19](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/workers/yak/browser/index.ts#L19)   | scripts' own browsers, through Puppeteer      | `call`, sent once                |

### Cloudflare Images, Media and Stream

T-11242. Doors: 13.

| File                                  | Lines                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Calls                                           | Repeats today                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------- |
| `packages/blob/transform.ts`          | [45](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/transform.ts#L45)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | resizing                                        | `call`; a stream is sent once            |
| `packages/blob/space-logo.ts`         | [200](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/space-logo.ts#L200)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | logo conversion                                 | `call`                                   |
| `packages/blob/blob-images.ts`        | [298](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/blob-images.ts#L298)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | image transform by `cf.image`                   | `call`                                   |
| `packages/selling/reference-files.ts` | [106](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/selling/reference-files.ts#L106)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | reference pictures                              | `call`                                   |
| `packages/serving/installed-icons.ts` | [126](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/serving/installed-icons.ts#L126), [135](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/serving/installed-icons.ts#L135)                                                                                                                                                                                                                                                                                                                                                                    | icon size and conversion                        | `call`                                   |
| `packages/workers-ai/documents.ts`    | [29](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/workers-ai/documents.ts#L29)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | picture for a document                          | `call`                                   |
| `packages/blob/blob-posters.ts`       | [65](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/blob-posters.ts#L65)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Media frame                                     | `call`, sent once; Workflow step retries |
| `packages/blob/stream-posters.ts`     | [157](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/stream-posters.ts#L157), [206](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/stream-posters.ts#L206), [227](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/stream-posters.ts#L227), [228](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/stream-posters.ts#L228), [257](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/stream-posters.ts#L257) | Stream upload, status, token, frame and removal | `call`, sent once; Workflow step retries |

### Cloudflare Realtime

T-11242. Doors: 1.

| File                   | Lines                                                                                                        | Calls               | Repeats today                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------- | ----------------------------------------- |
| `packages/rtc/door.ts` | [209](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/rtc/door.ts#L209) | sessions and tracks | `call`; only a session read is sent again |

### Model providers

T-11243. Doors: 22.

| File                              | Lines                                                                                                                                                                                                                                                                                                                                                            | Calls                                   | Repeats today                                                           |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------- |
| `packages/anthropic/wire.ts`      | [202](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/anthropic/wire.ts#L202)                                                                                                                                                                                                                                               | messages, batches and models            | `call`; a message or batch is sent once                                 |
| `packages/openai/transport.ts`    | [788](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/transport.ts#L788), [944](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/transport.ts#L944), [986](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/transport.ts#L986) | responses, warm-up and stored responses | `call`; a generation only before output, never under a submission claim |
| `packages/openai/socket.ts`       | [112](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/socket.ts#L112)                                                                                                                                                                                                                                                | responses over WebSocket                | `call`, one upgrade; falls back to HTTP                                 |
| `packages/openai/batches.ts`      | [118](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/batches.ts#L118)                                                                                                                                                                                                                                               | batches and files                       | `call`; uploads and batches are sent once                               |
| `packages/openai/generations.ts`  | [341](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/generations.ts#L341)                                                                                                                                                                                                                                           | images                                  | `call`, after a refusal only                                            |
| `packages/openai/native.ts`       | [184](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/native.ts#L184)                                                                                                                                                                                                                                                | chat completions for apps               | `call`, sent once                                                       |
| `packages/openai/completions.ts`  | [32](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/completions.ts#L32)                                                                                                                                                                                                                                             | a configured model server               | `call`, sent once                                                       |
| `packages/openai/list.ts`         | [35](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/list.ts#L35)                                                                                                                                                                                                                                                    | model listing                           | `call`                                                                  |
| `packages/openai/info.ts`         | [30](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/info.ts#L30)                                                                                                                                                                                                                                                    | model pages                             | `call`                                                                  |
| `packages/openai/organization.ts` | [27](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/organization.ts#L27)                                                                                                                                                                                                                                            | organization usage                      | `call`                                                                  |
| `packages/openai/project-keys.ts` | [17](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openai/project-keys.ts#L17)                                                                                                                                                                                                                                            | service accounts                        | `call`, sent once                                                       |
| `packages/openrouter/chat.ts`     | [145](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openrouter/chat.ts#L145)                                                                                                                                                                                                                                              | chat                                    | `call`, sent once                                                       |
| `packages/openrouter/speech.ts`   | [99](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openrouter/speech.ts#L99)                                                                                                                                                                                                                                              | speech                                  | `call`, sent once                                                       |
| `packages/openrouter/list.ts`     | [70](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openrouter/list.ts#L70), [90](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openrouter/list.ts#L90)                                                                                                                             | model listings                          | `call`                                                                  |
| `packages/openrouter/cost.ts`     | [43](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/openrouter/cost.ts#L43)                                                                                                                                                                                                                                                | a generation's cost                     | `call`, sent once; polls until known                                    |
| `packages/vertex-ai/auth.ts`      | [91](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/vertex-ai/auth.ts#L91)                                                                                                                                                                                                                                                 | token exchange                          | `call`                                                                  |
| `packages/vertex-ai/mod.ts`       | [78](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/vertex-ai/mod.ts#L78)                                                                                                                                                                                                                                                  | generation                              | `call`, sent once; polls a video                                        |
| `packages/embedding/remote.ts`    | [392](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/embedding/remote.ts#L392)                                                                                                                                                                                                                                             | a configured embedding server           | `call`; halves a refused text                                           |
| `packages/session/usage.ts`       | [510](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/session/usage.ts#L510)                                                                                                                                                                                                                                                | Claude and Codex plan limits            | `call`; a paid probe is sent once                                       |

### Voice providers

T-11163; the sockets, T-11255. Doors: 6.

| File                               | Lines                                                                                                                                                                                                                            | Calls                                | Repeats today                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------- |
| `packages/speech/mod.ts`           | [701](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/speech/mod.ts#L701), [1036](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/speech/mod.ts#L1036) | speech requests; default live socket | `call`; one repeat for a GET, none for the socket |
| `packages/speech/sounds.ts`        | [130](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/speech/sounds.ts#L130)                                                                                                                | ElevenLabs sound effects             | `call`, sent once                                 |
| `packages/speech/service.ts`       | [94](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/speech/service.ts#L94)                                                                                                                 | OpenAI live socket for box calls     | `call`, in `packages/speech/mod.ts` `stream`      |
| `workers/yak/speech.ts`            | [1059](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/workers/yak/speech.ts#L1059)                                                                                                                  | live sockets on Workers              | `call`, in `packages/speech/mod.ts` `stream`      |
| `packages/admin/admin-spending.ts` | [45](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/admin/admin-spending.ts#L45)                                                                                                           | ElevenLabs credits                   | `call`                                            |

### Phone providers

T-11163. Doors: 4.

| File                            | Lines                                                                                                                 | Calls                        | Repeats today                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------- |
| `packages/voipms/request.ts`    | [98](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/voipms/request.ts#L98)      | every voip.ms method         | `call`; one repeat for `REPEATABLE` |
| `packages/telnyx/mod.ts`        | [83](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/telnyx/mod.ts#L83)          | every Telnyx call            | `call`; one repeat for a GET        |
| `packages/pinnacle/mod.ts`      | [31](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/pinnacle/mod.ts#L31)        | every Pinnacle call          | `call`, sent once                   |
| `workers/yak/operator-texts.ts` | [193](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/workers/yak/operator-texts.ts#L193) | a received picture's address | `call`                              |

### Email and push

T-11163. Doors: 8.

| File                                  | Lines                                                                                                                                                                                                                                  | Calls                         | Repeats today                                            |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| `packages/cloudflare-mail/sender.ts`  | [152](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare-mail/sender.ts#L152)                                                                                                             | Email Sending API             | `call`, sent once                                        |
| `packages/cloudflare-mail/binding.ts` | [36](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare-mail/binding.ts#L36)                                                                                                              | Email binding                 | `call`, sent once                                        |
| `packages/resend/sender.ts`           | [62](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/resend/sender.ts#L62)                                                                                                                        | sending                       | `call`, sent once; the delivery repeats it under its key |
| `packages/resend/domains.ts`          | [113](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/resend/domains.ts#L113)                                                                                                                     | domains and keys              | `call`; a POST is sent once                              |
| `packages/resend/receive.ts`          | [139](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/resend/receive.ts#L139), [186](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/resend/receive.ts#L186) | received mail and attachments | `call`                                                   |
| `packages/push/mod.ts`                | [281](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/push/mod.ts#L281)                                                                                                                           | browsers' push services       | `call`, sent once; the alert reschedules                 |
| `packages/push/device.ts`             | [147](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/push/device.ts#L147)                                                                                                                        | Expo pushes and receipts      | `call`; a push is sent once                              |

### Payments and print

T-11245. Doors: 5.

| File                       | Lines                                                                                                                                                                                                                          | Calls                         | Repeats today                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- | --------------------------------------- |
| `packages/stripe/mod.ts`   | [142](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/stripe/mod.ts#L142)                                                                                                                 | every Stripe call             | `call`                                  |
| `packages/print/lulu.ts`   | [294](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/print/lulu.ts#L294), [355](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/print/lulu.ts#L355) | Lulu sign-in and API          | `call`; a job or cancellation goes once |
| `packages/print/render.ts` | [28](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/print/render.ts#L28)                                                                                                                 | artwork at an outside address | `call`                                  |
| `packages/print/feed.ts`   | [81](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/print/feed.ts#L81)                                                                                                                   | iNaturalist observations      | `call`, once                            |

### Chat platforms

T-11246. Doors: 17.

| File                              | Lines                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Calls                                   | Repeats today                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------- |
| `packages/discord/mod.ts`         | [503](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L503), [519](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L519), [541](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L541), [577](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L577), [589](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L589), [613](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L613), [635](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L635), [660](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L660), [689](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L689), [724](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L724), [748](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L748), [770](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L770), [787](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord/mod.ts#L787) | one send per Discord operation          | `call`, through packages/chat/client.ts; a press is held once     |
| `packages/slack/mod.ts`           | [76](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/slack/mod.ts#L76)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | every Slack method                      | `call`, through packages/chat/client.ts; a message is posted once |
| `packages/chat/listen.ts`         | [38](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/chat/listen.ts#L38)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | gateway sockets                         | `call` once for each socket; the listener reconnects              |
| `packages/discord-voice/relay.ts` | [236](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/discord-voice/relay.ts#L236)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Discord voice, through @discordjs/voice | follows moves; the relay runs apart, with no observer to tell     |
| `workers/yak/chat.ts`             | [374](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/workers/yak/chat.ts#L374)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | an Operator's read of a platform's API  | `call`, through packages/chat/client.ts                           |

### Advertising, social and maps

T-11163. Doors: 4.

| File                             | Lines                                                                                                                                                                                                                                    | Calls                               | Repeats today                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------- |
| `packages/visits/conversions.ts` | [58](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/visits/conversions.ts#L58)                                                                                                                     | ad networks' conversions            | `call`, repeated where the network deduplicates |
| `packages/visits/facebook.ts`    | [139](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/visits/facebook.ts#L139), [228](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/visits/facebook.ts#L228) | calls as a Facebook page; its media | `call`                                          |
| `packages/maps/lookup.ts`        | [140](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/maps/lookup.ts#L140)                                                                                                                          | geocoders                           | `call`                                          |

### OAuth and connections

T-11166. Doors: 10.

| File                                         | Lines                                                                                                                                                                                                                                                                                                                                                                                       | Calls                                                                        | Repeats today                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `packages/oauth/client.ts`                   | [196](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/oauth/client.ts#L196), [279](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/oauth/client.ts#L279)                                                                                                                                                          | token exchange, refresh and API calls                                        | `call`, sent once; an API token is asked again after a renewal |
| `packages/connections/connections.ts`        | [1474](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/connections/connections.ts#L1474), [1676](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/connections/connections.ts#L1676), [2628](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/connections/connections.ts#L2628) | user information, sign-in page check and calls with a connection             | `call`, sent once; again after a renewal on 401                |
| `packages/connections/brokers.ts`            | [257](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/connections/brokers.ts#L257), [283](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/connections/brokers.ts#L283)                                                                                                                                            | Nango's guide and API                                                        | `call`; a read twice, a grant and every write once             |
| `packages/connections/connection-catalog.ts` | [289](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/connections/connection-catalog.ts#L289)                                                                                                                                                                                                                                                          | catalog logos                                                                | `call`; tries each address                                     |
| `packages/connections/integration-icons.ts`  | [48](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/connections/integration-icons.ts#L48)                                                                                                                                                                                                                                                             | sites' icons                                                                 | `call`, sent once                                              |
| `packages/cloudflare/oauth-provider.ts`      | [51](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/oauth-provider.ts#L51)                                                                                                                                                                                                                                                                 | client metadata documents, fetched inside @cloudflare/workers-oauth-provider | none; see Exceptions                                           |

### MCP servers

T-11166. Doors: 2.

| File                           | Lines                                                                                                              | Calls                                           | Repeats today     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ----------------- |
| `packages/mcp-client/mod.ts`   | [265](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/mcp-client/mod.ts#L265) | tool calls, through the MCP SDK                 | `call`, sent once |
| `packages/mcp-client/oauth.ts` | [99](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/mcp-client/oauth.ts#L99) | discovery and registration, through the MCP SDK | `call`, sent once |

### App and script calls

T-11166. Doors: 2.

| File                               | Lines                                                                                                                    | Calls                                             | Repeats today                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- | ----------------------------------------------- |
| `packages/egress/egress.ts`        | [399](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/egress/egress.ts#L399)        | every app, script and machine call through egress | `call`, sent once; again after a renewal on 401 |
| `packages/serving/machine-link.ts` | [130](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/serving/machine-link.ts#L130) | container calls that carry no credential          | `call`, sent once                               |

### Addresses a person or app names

T-11166. Doors: 7.

| File                                    | Lines                                                                                                                                                                                                                                                    | Calls                        | Repeats today     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------- |
| `packages/release/app-files-tool.ts`    | [416](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/release/app-files-tool.ts#L416)                                                                                                                               | a file to add to an app      | `call`, sent once |
| `packages/documents/library-tools.ts`   | [149](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/documents/library-tools.ts#L149), [185](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/documents/library-tools.ts#L185) | `robots.txt` and documents   | `call`, sent once |
| `packages/blob/chat.ts`                 | [73](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/chat.ts#L73)                                                                                                                                              | ChatGPT attachments          | `call`, sent once |
| `packages/blob/space-logo.ts`           | [155](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/blob/space-logo.ts#L155)                                                                                                                                      | a space's logo               | `call`, sent once |
| `packages/page/host.ts`                 | [65](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/page/host.ts#L65)                                                                                                                                              | the configured page archiver | `call`, sent once |
| `packages/browser/machine-connector.ts` | [41](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/browser/machine-connector.ts#L41)                                                                                                                              | a browser extension build    | `call`, sent once |

### Git remotes

T-11183. Doors: 3.

| File                           | Lines                                                                                                              | Calls                             | Repeats today                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------- | -------------------------------------------------------------------- |
| `packages/git/ancestry.ts`     | [22](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/git/ancestry.ts#L22)     | upload-pack over HTTP             | `call`, sent once                                                    |
| `packages/git/land.ts`         | [110](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/git/land.ts#L110)       | `git` fetch, push and `ls-remote` | `call`, sent once; a lost push reply may be checked with `ls-remote` |
| `packages/cloudflare/guard.ts` | [45](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cloudflare/guard.ts#L45) | `git fetch` in Workers Builds     | `call`, sent once                                                    |

The admin deploy watch runs its startup resolver and `ls-remote` in one observed
attempt. It checks again on its existing watch interval; it does not retry
inside an attempt.

### Model command-line tools

T-11184. Doors: 3.

All three doors use `@yaks/outside` without replay. For Claude Code and the
agent runner, the operation observes process startup, not the later model reply
or agent exit. For the other model CLIs it observes the collected process
result. The callers still interpret CLI output and own session recovery. An
ambiguous CLI exit does not by itself establish an upstream outage.

| File                            | Lines                                                                                                               | Calls                            | Repeats today |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------- |
| `packages/claude/mod.ts`        | [549](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/claude/mod.ts#L549)      | Claude Code, as a model          | none          |
| `packages/model-cli/process.ts` | [33](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/model-cli/process.ts#L33) | other model CLIs                 | none          |
| `packages/spawn/runner.ts`      | [193](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/spawn/runner.ts#L193)    | Claude Code and Codex, as agents | none          |

### Secrets, packages and model files

T-11185. Doors: 10.

| File                           | Lines                                                                                                                                                                                                                                                                                                                                          | Calls                                      | Repeats today                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------ |
| `packages/secrets/op.ts`       | [48](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/secrets/op.ts#L48), [73](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/secrets/op.ts#L73)                                                                                                                     | 1Password's `op`                           | `call`                               |
| `packages/cli/dependencies.ts` | [107](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cli/dependencies.ts#L107), [150](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cli/dependencies.ts#L150)                                                                                                     | `pnpm install`                             | `call`                               |
| `packages/cli/install.ts`      | [155](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/cli/install.ts#L155)                                                                                                                                                                                                                                | `deno install` from jsr                    | `call`                               |
| `packages/onnx/native.ts`      | [34](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/onnx/native.ts#L34)                                                                                                                                                                                                                                  | ONNX model files                           | `call`                               |
| `packages/model2vec/mod.ts`    | [115](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/model2vec/mod.ts#L115)                                                                                                                                                                                                                              | Hugging Face model files                   | `call`                               |
| `packages/maps/refresh.ts`     | [59](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/maps/refresh.ts#L59), [68](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/maps/refresh.ts#L68), [86](https://github.com/yak-sh/yak/blob/965854a0b9030d8f41257c0b56de42dc326a712f/packages/maps/refresh.ts#L86) | map builds, `rclone` to R2 and `git clone` | `call`; rclone keeps its own retries |

The shared boundary retries transient 1Password reads, model downloads and map
build HEAD requests at most once. Model download attempts include reading the
body; failed or incomplete bodies are not cached. 1Password writes, package
installs, map uploads and the map font checkout each run once at this boundary.
The `connection_given` effect does not repeat an interrupted or failed run that
may have written to a keeper. Rclone retains its own resumable transfer retries.
The sparse font checkout can fetch objects in addition to the initial clone.

## Exceptions

Of the 149 doors, 144 go through `@yaks/outside`. These five do not:

- `packages/cloudflare/oauth-provider.ts`: Cloudflare's OAuth library fetches a
  client's metadata document with the global `fetch` and takes no other. It asks
  once, at an address the client chose, so its failures would not be counted as
  an outage in any case.
- `packages/discord-voice/relay.ts`: `@discordjs/voice` opens the connection,
  and the relay runs on its own machine with no `@yaks` package and no observer.
- `packages/tunnel/service.ts`: `cloudflared` is a process kept running, not a
  call. The service restarts it.
- `packages/cloudflare/deployed.ts`: `wrangler auth token` reads the local
  credential, refreshing it at most once. A failure ends the deploy that asked.
- `packages/cloudflare/siblings.ts`: Wrangler bundles a sibling with
  `--dry-run`. Its reads of the account go through `resent`.

Some doors that do go through it have a part that does not: the registry login
in `packages/cloudflare/image.ts` and the `gh api` read in
`packages/admin/subprocess.ts` run once, and the compiler container's registry
reads have no observer in the container.

These repeats are not the boundary's, and stay where they are:

- A delivery (mail, a text, a push, a chat message) is rescheduled by the effect
  that owes it, which first reconciles what may have left.
- A push that met a 5xx is offered again though the service may have taken it.
  An alert carries its entity as its tag, so a repeat replaces the first
  notification where the device supports that. The one push with no tag is
  Safari's silent summary of dismissed alerts, which `packages/push/worker.js`
  closes when it shows another.
- Calls between our own Durable Objects are repeated by
  `packages/durable-object/resets.ts`.

A counted failure keeps the HTTP status and the service's own request id where
it gave them, and nothing of the request. So an outage of DNS does not name the
domain that was looked up.

## Not counted

### Relays

These pass on another client's request, so counting them would count it twice.

- HTTP pools and stall watching: `packages/process/http.ts:106`,
  `packages/harness/http.ts:49` and `packages/model/stall.ts:185`. The harness
  pool repeats a broken connection once, so its callers' migration must account
  for that attempt.
- Default senders for a client: `packages/serving/outbound.ts:176,247,254`,
  `packages/egress/egress.ts:431`, `packages/connections/connections.ts:1549`,
  `packages/connections/mcp.ts:234`, `workers/yak/models.ts:125` and
  `workers/yak/providers.ts:40`.
- Clients that send through a connection: `packages/canva/mod.ts:134`,
  `packages/mail/gmail.ts:127`, `packages/connections/google.ts:33` and
  `packages/visits/facebook.ts:91,204`.
- Puppeteer calls in `packages/browser/cloudflare.ts` and
  `packages/code-mode/source.ts`, which send through the counted browser
  binding.

### Internal traffic

- Requests between our Workers, Durable Objects, containers and stores, and a
  page's requests to its own server.
- Cloudflare storage and runtime bindings: R2, KV, D1, Queues, Workflows,
  Analytics Engine, rate limits, cache purges, Worker Loader and dispatch
  namespaces.
- Our own hosts: yaks.app, the tracker and its uptime probes, the workspace
  download, the machine link, the Resend job queue, the mail edge
  (`packages/mail/pull.ts:131`) and the voice relay (`workers/yak/chat.ts:1507`,
  `packages/discord-voice/relay.ts:192`).
- Computers their owner registered, over SSH or the Proxmox API:
  `packages/machine/connectors.ts:19,141`.
- Local subprocesses, such as Git reading its own repository.

### Outside the searched directories

`apps/`, `bin/`, `native/` and `raycast/` are not in the count. Hosted app code
sends through the counted egress door. `bin/backup` runs `rclone` against R2
with its own error handling, and setup and publishing scripts in `bin/` also
reach outside services.

`packages/monitor/service.ts:42` runs a command the host configures, so its
destination is not in the source. `packages/trial/recall-run.ts:125` downloads
an evaluation dataset and is not a production path.

## Updating the inventory

When a caller moves onto the shared boundary, update its row in the same change.
Each door has one line link, so this prints the count:

```sh
grep -o '#L[0-9][0-9]*)' docs/outside-calls.md | wc -l
```
