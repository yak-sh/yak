import type { AiBindings } from '@yaks/workers-ai/bindings'
import type { CodeEvaluate, Loader, Repls } from '@yaks/code-mode/worker-loader'
import type { ScriptBill } from './script-spend.ts'
import type { PosterJobs, Stream } from '@yaks/blob/stream-posters'
import type { Media } from '@yaks/blob/blob-posters'
import type { ServingCopies } from '@yaks/directory/directory-copy'
// The kernel's bindings (wrangler.toml), typed structurally — the slice each
// binding is asked for, mirroring @cloudflare/workers-types — so `deno check`
// reads the Worker without the package and nothing under src/ learns a
// Cloudflare name.
//
// Each part of the kernel is a module exporting a plain `fetch(req, env)`
// (identity.ts, mcp.ts, directory.ts, apps.ts), and the router (kernel.ts)
// composes them by calling those handlers. The optional service bindings
// below are the seam for moving a part into its own Worker: declare the
// binding in wrangler.toml and the router calls it instead of the module,
// with no other change. A part never reaches another except through its
// handler, and none keeps state another reads.
import type { AppAccountRelay } from '@yaks/cloudflare/app-account'
import type { Bucket, Multipart } from '@yaks/blob'
import type { D1Like } from '@yaks/d1'
import type { Calling, Dispatch, Fetcher } from '@yaks/store/door'
import type { Namespace } from '@yaks/durable-object/door'
import type { AdSettings } from '@yaks/visits/ads'
import type { Meta } from '@yaks/store/meta'
import type { Purgers, Purges } from '@yaks/workerd/purge'
import type { PreviewEnv } from '@yaks/release/app-preview'
import type { Outlasts } from '@yaks/connector/outlasted-call'
import type { Lexicons } from '@yaks/store/lexicons'
import type { Limiter } from '@yaks/workerd/rate'
import type { Stored } from '@yaks/workerd/cache'
import type { Sandboxes } from '@yaks/sandbox/cloudflare'
import type { Inference } from '@yaks/model'
import type { Clock } from '@yaks/fp'
import type { Strip } from '@yaks/esbuild'
import type { Compile } from '@yaks/esbuild/file'

// The door's own word, said again here: every part of this kernel names its
// bindings out of env.ts, and where a request may be handed is the door's to
// define (door.ts) so that a Store object can hold one without holding this.
export type { Fetcher }

// One inbound message, as Email Routing hands it to `email()` (facets/kernel-worker.ts).
// The slice we read: who the envelope said it was from and for, the letter's
// own headers and bytes (@yaks/cloudflare-mail parses the MIME), and the one way to refuse
// it — a refusal bounces to the sender, where a drop is silence.
//
// `setReject` is awaited: across the runtime's own RPC boundary it answers a
// promise, and a rejection that is not awaited can land after the message is
// already accepted.
export type Inbound = {
  from: string
  to: string
  headers: { get(name: string): string | null }
  raw: ReadableStream
  setReject(reason: string): void | Promise<void>
}

// The slice of Cloudflare's Images binding we use: bytes in, one format out,
// and a picture's size.
// It refuses a format it can't read with an ImagesError whose code is 9520.
export type ImageInput = {
  transform(o: {
    width: number
    height: number
    fit: 'contain' | 'pad' | 'scale-down'
    background?: string
    // Pixels cut from the picture before it is resized.
    trim?: { left: number; top: number; width: number; height: number }
  }): ImageInput
  output(o: { format: string; quality?: number; anim?: boolean }): Promise<{
    response(): Response
  }>
}
export type Images = {
  input(stream: ReadableStream<Uint8Array>): ImageInput
  info?(stream: ReadableStream<Uint8Array>): Promise<
    { width: number; height: number } | { format: 'image/svg+xml' }
  >
}

/** What a test hands a kernel as its environment: any of Env's bindings, and
 * the secrets a config names, which are read by name (config.ts
 * `phoneConfig`). */
export type Vars = Partial<Env> & Record<string, unknown>

// The ad networks' settings (@yaks/visits/ads) are the package's to name.
export type Env = AdSettings & AiBindings & {
  commerceRestricted?: true
  // Connected account used for test-mode donations alongside live payments.
  STRIPE_SANDBOX_ACCOUNT?: string
  LOADER?: Loader
  CODE_MODE?: CodeEvaluate<ScriptBill>
  // Platform defects and triggered Store traces, through independent intake.
  ERRORS?: { send(rows: import('@yaks/graph').Bundle[]): Promise<void> }
  ENVIRONMENT?: string
  TRACKER?: Fetcher
  TRACKER_SECRET?: string
  // Explicitly disable recording, primarily for isolated cost comparisons.
  STORE_TRACING?: string
  MODEL_FETCH?: typeof fetch
  // ChatGPT's temporary file download, supplied by a probe in tests.
  CHAT_FILE_FETCH?: typeof fetch
  // How a sign-in another provider vouches for reaches its token endpoint
  // (@yaks/identity/oidc); a probe stands in for the provider here.
  SIGNIN_FETCH?: typeof fetch
  CONNECTION_FETCH?: typeof fetch
  // New asks use this independently deployed executor only once it is live.
  MODEL?: {
    submit(job: Inference): Promise<void>
    version(): Promise<{ executor: string; id?: string }>
  }
  MODEL_RECEIPTS?: Bucket
  // Map tiles and their label fonts (@yaks/maps/door): read only,
  // filled by packages/maps/refresh.ts. Unbound, `/maps/` answers 503.
  MAPS?: Bucket
  APEX?: string
  // When yaks.app began giving trials of the Plus plan (@yaks/billing/trial-sweep, D-476),
  // an ISO time; unset, it gives none and every space keeps the terms it had.
  TRIALS?: string
  // '1' records each permanent erasure for a restored backup to leave out
  // (@yaks/directory/erasure-outbox); unset, none is recorded.
  BACKUP_ERASURES?: string
  // '1' makes the nightly backup (backup.ts). It needs each of these, and
  // `STORE_BACKUP` on the stores' hosts.
  BACKUP?: string
  STORE_BACKUP?: string
  // 'on' holds a restored platform (@yaks/directory/object-backup
  // `restoreHold`): it answers only the restore door, to RESTORE_KEY.
  RESTORE?: string
  RESTORE_KEY?: string
  // The destination as JSON (@yaks/backup/s3 `S3`). Its key is the platform
  // app's connection bound as BACKUP_B2.
  BACKUP_TO?: string
  // Progress, in a private bucket the backup never copies.
  BACKUP_STATE?: Bucket
  // The witness repository and branch as JSON (@yaks/backup/github `GitHub`).
  // Its key is the platform app's connection bound as BACKUP_GITHUB.
  BACKUP_WITNESS?: string
  // Local loopback probes may supply x-yak-host; never set on a deploy.
  LOCAL_DEV?: string
  // The time the kernel keeps and its waits (@yaks/fp `Clock`); unset, the
  // runtime's. Only a test sets it, so it moves its own kernel's time instead
  // of the runtime's, which every test in the process shares.
  CLOCK?: Clock
  // In-process build fixtures can exercise the same queue at a shorter pace.
  BUILD_START_INTERVAL_MS?: number
  // How long gathered news waits for the rest of its burst, where not
  // @yaks/operator/operator-event's GATHER.
  OPERATOR_GATHER_MS?: number
  STORE: Namespace
  UPLOAD_PERMISSIONS?: Namespace
  // The directory's store answered in-process, set only by the object that IS
  // the directory for the jobs it runs (graph.ts, meta.ts `meta`). Absent, the
  // directory is reached through its stub like every other store.
  META?: Meta
  // The person's own MCP stream (@yaks/mcp/stream): one object per signed-in
  // person, holding what an open connector is listening to.
  WIRE: Namespace
  // The person's page graph sockets (reach-door.ts `pageGraph`): one object
  // per signed-in person and deploy, holding their tabs' sockets.
  PAGE_GRAPH: Namespace
  // A space's Operator (build.ts): one object per space, holding its store
  // and running its work, with the space's pages listening on sockets.
  BUILDER: Namespace
  // Cloudflare's per-deploy version id (wrangler.toml [version_metadata]):
  // `id` changes on every `wrangler deploy`, so the stream compares it to know
  // the platform moved (@yaks/mcp/stream, T-33013). Optional — the binding is absent
  // under `wrangler dev` and the workerd probes, so nothing may depend on it.
  CF_VERSION_METADATA?: { id: string; tag?: string; timestamp?: string }
  ASSETS: Fetcher
  BLOBS: Bucket & Multipart
  // The session-signing secret; unset, no session verifies (token.ts). It
  // also keys the sign-in code digests (signin.ts).
  SESSION_SECRET?: string
  // The OAuth provider's own store — clients, grants, tokens. Its shape is
  // the library's (identity.ts); nothing in the kernel reads it, so `unknown`
  // keeps a Cloudflare type name out of here.
  OAUTH_KV: unknown
  // Where a connection's credential is kept (vault.ts): the D1 database of
  // the vault (wrangler.toml `[[d1_databases]]`), and the key every value in
  // it is encrypted under — 32 bytes in base64, a secret. Either unset, a
  // key cannot be saved and the connections page says so.
  VAULT?: D1Like
  VAULT_KEY?: string
  // yaks.app's VAPID key, the JWK of a P-256 private key that signs every
  // browser notification (@yaks/operator/operator-alerting `vapidOf`, @yaks/push). Unset,
  // the Operator page offers no browser notifications.
  PUSH_VAPID_KEY?: string
  // Whether we claim Client ID Metadata Documents (identity.ts `cimd`). On
  // unless it says `off`; read per request, so dropping the claim is one
  // `wrangler secret put` and no deploy of new code.
  CIMD?: string
  // The mail seam (mail-host.ts `transport`). MAIL_DEV=1 prints each letter on
  // the log instead of sending it — local runs only. Unset credentials for
  // the selected sender: `mailable` says no and the sign-in door answers 503
  // in one sentence.
  MAIL_DEV?: string
  // Staging keeps every outbound letter in the owner's inbox.
  MAIL_SINK?: string
  // Provider selection changes only after the configured addresses pass pilots.
  MAIL_VIA?: string
  // What the mail providers config.ts names (`posts`) read, each by its name
  // there: Resend's two sending keys, its webhook's signing secret and API
  // root, and Cloudflare Email Sending's token and API root (its account is
  // CF_ACCOUNT). A probe
  // aims an API root somewhere else, and calls through MAIL_FETCH.
  // The in-process Resend domain test provider uses RESEND_FIXTURE_TOKEN.
  // The live provider's full-access credential is held by the box duty.
  RESEND_WEBHOOK_SECRET?: string
  RESEND_TOKEN?: string
  RESEND_PLATFORM_TOKEN?: string
  RESEND_FIXTURE_TOKEN?: string
  RESEND_BOX_BRIDGE_SECRET?: string
  // 'on' where the box sets Resend's mail domains up (mail-domains.ts), said
  // apart from the secret, which only the Worker that answers the box holds.
  RESEND_BOX?: string
  BOX_SENT_URL?: string
  RESEND_API?: string
  MAIL_FETCH?: (url: string, init: RequestInit) => Promise<Response>
  MAIL_TOKEN?: string
  MAIL_API?: string
  // The same Email Sending, reached the other way: a binding rather than the
  // REST API (wrangler.toml `[[send_email]]`, T-33684). No token rides with
  // it — the deploy is the authorization — so it is what an app's own address
  // sends on by default (mail-host.ts, T-33686). The Worker never calls it; it
  // lends it to the provider config.ts names. Absent under `wrangler dev`
  // without `remote = true` and in the workerd probes, where no `binding`
  // sender is lent.
  MAIL?: object
  // Account Analytics Read serves every analytics read (@yaks/cloudflare/analytics): the
  // meter (@yaks/billing/usage), the kill sweep (@yaks/directory/kills) and page visits
  // (@yaks/visits/page-views).
  // CF_ACCOUNT is public and configured in wrangler.toml. ANALYTICS_API aims
  // all of them somewhere other than Cloudflare, for a probe.
  CF_ANALYTICS_TOKEN?: string
  CF_ALARM_LOGS_TOKEN?: string
  CF_ACCOUNT?: string
  CF_BILLING_DAY?: string
  ANALYTICS_API?: string
  // REST APIs name these resources explicitly; bindings alone cannot keep
  // app uploads and analytics reads on this deployment.
  WORKER_NAME?: string
  STORE_RELEASE_OWNER?: string
  DISPATCH_NAMESPACE?: string
  VIEWS_DATASET?: string
  // Who visited an app (@yaks/visits/page-views, T-34496): the Analytics Engine dataset one
  // data point per page view is written to. The SQL API reads it with the
  // account and analytics token above. The binding is absent under the
  // workerd probes and the in-memory harness, where a view is counted nowhere
  // and nothing says so; the token unset, the space page says analytics are
  // not switched on rather than failing.
  VIEWS?: import('@yaks/cloudflare/analytics-engine').Dataset
  // The per-source ceilings on the doors a stranger can knock on
  // (@yaks/workerd/rate, wrangler.toml `[[ratelimits]]`): sign-in code
  // requests, OAuth client registration, anonymous connector calls, anonymous
  // feedback, and anonymous requests for an app's data (its `/api/` doors), and
  // a visitor's knocks on an app's voice door (@yaks/serving/app-rtc), and a stranger's first
  // write at a published app, which makes them a store (@yaks/visits/visits).
  // Absent in the in-process harness, where nothing is limited.
  SIGNIN_RATE?: Limiter
  REGISTER_RATE?: Limiter
  TOOL_RATE?: Limiter
  FEEDBACK_RATE?: Limiter
  API_RATE?: Limiter
  RTC_RATE?: Limiter
  BIRTH_RATE?: Limiter
  // An app's own code (dispatch.ts): the Workers for Platforms namespace its
  // worker.js is uploaded into, and the token the upload speaks to the
  // Workers API with — the account tag above is the same one. The namespace
  // has no local implementation — it is remote-only — so under `wrangler dev`
  // the binding is undefined and every app serves its files. The token is the
  // owner's (T-32781); without it an app with a worker deploys its files and
  // is told so. The same token uploads the gateway of each space's tunnel
  // (tunnel.ts), which binds a VPC Service, so it also holds the Connectivity
  // Directory Bind role.
  DISPATCH?: Dispatch
  APP_RUNNER?: import('@yaks/host/app-runner').AppRunner<Calling>
  APP_DISPATCH?: Fetcher & AppAccountRelay & {
    liveCommits?: () => Promise<string[]>
  }
  CF_WORKERS_TOKEN?: string
  // The account API is directed to the probe's Cloudflare stand-in in tests.
  WORKERS_API?: string
  // The platform's source repository, for a probe's stand-in; the public one
  // (@yaks/platform/names `REPO`) otherwise.
  SOURCE_REPO?: string
  // What makes and removes a space's tunnel and its Workers VPC Service
  // (tunnel.ts): Cloudflare Tunnel Write and the Connectivity Directory Admin
  // role on this account. Without it a space can still be linked to a
  // machine the owner already has a tunnel for (`adopt`); nothing new is made.
  CF_TUNNEL_TOKEN?: string
  // The deploy hook that builds `main` again after a push's build failed
  // (@yaks/cloudflare/build-events): a URL whose path is its own credential, scoped to this
  // Worker's production branch and able to do nothing but start a build.
  // Production's alone, like the queue that uses it.
  BUILD_HOOK?: string
  // User-scoped Workers CI Read token for the failed-build queue consumer.
  // It reads the build log before reporting a safe summary to the tracker.
  BUILD_LOG_TOKEN?: string
  // A person's own domain (domains.ts, T-33038): the yaks.app zone the
  // Cloudflare for SaaS custom hostnames are created on — not a secret, it
  // rides wrangler.toml's `[vars]` beside the account tag — and a token that
  // may edit that zone's SSL and certificates, which is the owner's to set.
  // Unset, the domain tools refuse saying which is missing; nothing is ever
  // half-attached.
  CF_ZONE?: string
  CF_HOSTNAMES_TOKEN?: string
  // A token that may edit that zone's DNS (Zone → DNS → Edit), which the
  // records a space's subdomain takes mail by are written with (mail-domains.ts
  // `spaceMail`). Unset, no subdomain takes mail and nothing says it failed.
  CF_DNS_TOKEN?: string
  // A token for the domains people buy (@yaks/domains, domain-work.ts):
  // Cloudflare Registrar on CF_ACCOUNT, and Zone → Zone and Zone → DNS edit
  // on every zone of the account, since each bought name is a zone of its
  // own there. Unset, domain_search and buying a domain refuse saying so,
  // and a paid order waits for it.
  CF_REGISTRAR_TOKEN?: string
  // Tenant API access for customer nameserver connections, never registrar
  // or platform DNS access. The unit is the unit_tag, not the tenant ID.
  CF_TENANT_UNIT?: string
  CF_TENANT_TOKEN?: string
  // Where a newly connected domain's DNS goes (@yaks/directory/domains-host):
  // `bunny`, or the tenant accounts above when unset. Bunny takes its key (a
  // connection of the `yak` space), our two nameserver names, and the
  // addresses of the redirect host, which fetches its list with REDIRECT_KEY.
  DOMAIN_DNS?: string
  BUNNY_DNS_KEY?: string
  // Signs the links that have a customer's DNS provider add our records
  // (@yaks/domains/connect).
  DOMAIN_CONNECT_KEY?: string
  BUNNY_API?: string
  DNS_NAMESERVERS?: string
  DNS_CONTACT?: string
  REDIRECT_ADDRESSES?: string
  REDIRECT_KEY?: string
  // And the base URL those calls go to, which a probe aims somewhere other
  // than Cloudflare — the same seam MAIL_API is, and for the same reason:
  // attaching a domain is a conversation, and the test that holds it must be
  // able to have it.
  HOSTNAMES_API?: string
  // DNS-over-HTTPS JSON endpoint for hostname ownership TXT lookups.
  DNS_API?: string
  // The list of registries a switched domain is checked with, IANA's when unset.
  RDAP_LIST?: string
  // Asks whether a connected domain's site answers over HTTPS
  // (domain-zone.ts `answers`), when a probe stands in for the internet.
  SITE_FETCH?: typeof fetch
  // The paid tier (billing.ts, T-33125) and selling (sell.ts) are the payment
  // provider config.ts `payments` names: its key, prices and webhook secrets
  // are the secrets and `[vars]` its entry reads from this environment by
  // name, so none is named here.
  //
  // Texts and calls (phones.ts): the phone provider the platform sends from,
  // by the name its plugin lends it under, and the number it sends from. Each
  // provider's credentials are the secrets its entry in config.ts
  // `phoneConfig` names, read from this environment by name. `retiring` are
  // numbers it sent from before, which still hear replies and STOP and answer
  // them, and send nothing new.
  PHONE_SENDER?: { via: string; number?: string; retiring?: string[] }
  // Speech (@yaks/serving/speech-account, T-140123): each provider's key is yaks.app's own,
  // read by name, DEEPGRAM_API_KEY for Deepgram, OPENAI_VOICE_KEY for OpenAI
  // (its "yaks.app voice" project, held to $10 a month while it is a pilot,
  // T-140668) and ELEVENLABS_API_KEY for ElevenLabs: a connection of the
  // platform's by that name (@yaks/connections/platform-keys), else a Worker secret of it
  // while it moves over; a provider with neither is off. SPEECH_FLOOR, a `[vars]`
  // line, is the credit left on an account that says its balance (Deepgram's)
  // below which speech is refused while it is a pilot. SPEECH_API aims every
  // provider elsewhere, for a test.
  DEEPGRAM_API_KEY?: string
  OPENAI_VOICE_KEY?: string
  ELEVENLABS_API_KEY?: string
  // The signing secret of the webhook a provider whose own line carries
  // calls rings when one comes in (@yaks/serving/speech-account LINES,
  // @yaks/operator/operator-carried).
  OPENAI_CALLS_SECRET?: string
  // `true` once a call from outside the trunk that forges its SIP headers is
  // refused (T-9003). Until then a call on the line vouches nobody from its
  // headers (@yaks/serving/speech-account LINES,
  // @yaks/operator/operator-carried).
  OPENAI_CALLS_ATTESTS?: string
  // The relay that holds a chat platform's voice rooms (@yaks/discord-voice,
  // @yaks/operator/operator-voice-rooms): its `https://` address and the
  // bearer its joins carry,
  // both secrets its deploy puts (packages/discord-voice/deploy.sh). Unset,
  // the Operator joins no voice room.
  VOICE_RELAY?: string
  VOICE_RELAY_KEY?: string
  SPEECH_FLOOR?: string
  SPEECH_API?: string
  // `on` signs up a stranger who texts the platform's number
  // (@yaks/operator/operator-text-arrivals `signedUp`); anything else leaves their text unread.
  // Off until the toll-free verification covers it (T-138775). Read per text,
  // so it is one `wrangler secret put` and no deploy, as CIMD is.
  TEXT_SIGNUP?: string
  GOOGLE_VERTEX_SERVICE_ACCOUNT?: string
  OPENAI_API_KEY?: string
  // The key scoped to OpenAI text models, for Operator conversations
  // (config.ts `operatorProviders`): with it the Operator may run on OpenAI.
  // OPENAI_API_KEY remains the image service's credential.
  OPENAI_OPERATOR_API_KEY?: string
  // The "yaks.app models" project's key, limited to the OpenAI models that
  // answer the chat names apps ask ./api/ai/run for (config.ts `answering`).
  OPENAI_MODELS_KEY?: string
  OPENAI_API?: string
  // Claude for the Operator and builders (@yaks/serving/app-providers): the platform's
  // Anthropic key, for product use only. Which model the Operator runs on is
  // a row in the directory (@yaks/operator/operator-model), not a secret.
  ANTHROPIC_API_KEY?: string
  // The workbench (sandbox.ts, T-34264): the Cloudflare Container a person's
  // sandbox runs in, bound as yak-sandbox's Durable Object namespace
  // (sandbox/wrangler.toml). Absent in a test run and the
  // workerd probes, where the sandbox tools say so rather than half-running,
  // and unanswered under `wrangler dev`, where yak-sandbox is not running.
  WORKBENCH?: Sandboxes
  // yak-sandbox's `Coder`: the same object over the coder image, for a linked
  // machine whose space asks for it.
  CODER?: Sandboxes
  // yak-browser, which renders a draft for app_preview in Cloudflare's
  // browser (@yaks/browser/render), including under local dev. Absent in a test run and
  // the workerd probes.
  BROWSER?: Fetcher
  // yak-browser's `Session`: Cloudflare's browser as it is, lent to a script
  // as its `env.BROWSER`, which the script drives with puppeteer.
  BROWSER_SESSION?: Fetcher
  BROWSER_MACHINES?: {
    getByName(name: string): import('@yaks/browser/machine').Relay
  }
  MANAGED_BROWSER?: {
    getByName(
      id: string,
    ): import('@yaks/browser/managed-host').BrowserObject
  }
  MANAGED_BROWSER_RENDER?: import('@yaks/browser/cloudflare').Binding
  // The single static token OpenAI's apps directory fetches to verify the
  // domain (apex.ts serves it at /.well-known/openai-apps-challenge). A
  // secret so the open-source repo carries no token; unset, that path 404s.
  OPENAI_APPS_CHALLENGE?: string
  // A part split into its own Worker, when it has been; absent, in-process.
  IDENTITY?: Fetcher
  MCP?: Fetcher
  BILLING?: Fetcher
  // Independent public-only read fallback, never a source of signed-in standing.
  SERVING_COPY?: ServingCopies
  /** Comma-separated rollout spaces. Unset admits every eligible space. */
  REGIONAL_ROUTE_SPACES?: string
  /** Comma-separated space IDs using experimental Operator reply threads. */
  OPERATOR_THREAD_SPACES?: string
  /** Comma-separated space IDs trialing Fast, app kind prompts and Read warming. */
  OPERATOR_LATENCY_TRIAL_SPACES?: string
  // The spaces, by slug and comma between, whose apps release each script as
  // a module of its own and packages from /__m/ (D-499), beside the
  // compiler's container, until it serves every app.
  HASHED_MODULES_SPACES?: string
  DIRECTORY?: Fetcher
  APPS?: Fetcher
  // Release warming and older objects' reads reach the named Files
  // entrypoint. A probe can also supply a fetcher for the files door.
  FILES?: Fetcher
  // The same named cache, opened in the invocation that needs the bytes.
  FILE_CACHE?: () => Promise<Stored>
  // The colo's marks of the use receipts the platform store took
  // (@yaks/directory/used), shared by every isolate of a Worker there. An
  // object has none.
  USE_CACHE?: () => Promise<Stored>
  // The colo's last answers to app reads anybody may make, standing in for a
  // store the runtime stopped running (@yaks/store/door `keptKey`). An
  // object has none.
  KEPT_ANSWERS?: () => Promise<Stored>
  // The colo's notes of which space's Operator a person's Dashboard reaches
  // (build-door.ts `foreseen`), shared by every isolate of a Worker there and
  // outliving a deploy. An object has none.
  OPERATOR_CACHE?: () => Promise<Stored>
  RELEASE_VIEWS?: ReadonlyMap<
    string,
    import('@yaks/platform/release-index').ServingIndex
  >
  // The cached public pages behind the uncached gateway (site.ts): the apex's
  // home and gallery, and every public page an app serves. Its `purge` takes
  // pages out of its cache (@yaks/workerd/purge); the in-process stand-in has
  // none, and no cache either.
  SITE?: Fetcher & Partial<Purges>
  PUBLIC_SITE?: Fetcher & Purges
  PUBLIC_FILES?: Fetcher
  // The one object every purge of Site's cache goes through (facets/kernel-worker.ts
  // `Purger`), keeping the account's purge budget. Bound where Site's cache
  // is on; a test run binds none, so nothing is purged.
  PURGER?: Purgers
  // How much of the account's purge budget this deployment's Purger spends;
  // all of it where unset (wrangler.toml).
  PURGE_SHARE?: number
  // The objects a call that outlasts its caller runs in
  // (@yaks/connector/outlasted-call, facets/kernel-worker.ts `Outlast`). A
  // test run binds none, so every call runs in its request.
  OUTLAST?: Outlasts<
    ReturnType<NonNullable<PreviewEnv['OUTLAST']>['get']>
  >
  // The object holding every app store's lexicon, which a search asks before
  // waking stores (@yaks/store/lexicons, facets/kernel-worker.ts `Lexicon`). A test run binds none
  // unless it asks, and then every store is asked.
  LEXICON?: Lexicons
  // The objects listening on chat platforms' sockets, one per bot (chat.ts,
  // facets/kernel-worker.ts `Chats`). A test run binds none, so nothing
  // listens.
  CHATS?: import('@yaks/chat/bots').Chats
  // One object per REPL, running its cells as its facet (@yaks/code-mode/repl-object,
  // facets/kernel-worker.ts `Repl`). A test run binds none, so code_mode
  // refuses a REPL.
  REPLS?: {
    idFromName(name: string): unknown
    get(id: unknown): ReturnType<Repls<ScriptBill>>
  }
  // yak-esbuild, whose container compiles an app's TypeScript and npm imports
  // at deploy, and which strips TypeScript to JavaScript for the module walk
  // and code mode, so sucrase is in its upload and not this one (@yaks/esbuild/app-compiler
  // `stripping`). Its `warm` wakes the compiler ahead of a compile its
  // caller knows is coming. Absent in a test run and the workerd probes.
  ESBUILD?: Fetcher & {
    strip: Strip
    compiled: Compile
    warm(): Promise<void>
  }
  // Cloudflare Images (wrangler.toml `[images]`), which converts a picture
  // the vision model can't read to one it can (@yaks/workers-ai/documents).
  // Absent in a test run and the workerd probes.
  IMAGES?: Images
  MEDIA?: Media
  POSTERS?: PosterJobs
  STREAM?: Stream
  // yak-raster, which draws an app's icon.svg as its icon.png (@yaks/model/raster).
  // Absent in a test run and the workerd probes.
  RASTER?: Fetcher
  ONNX?: Fetcher
  // yak-letters (letters/), rung for the letters of the directory and of each
  // app's store. Absent, a store sends its own (graph.ts `configOf`).
  LETTERS?: Fetcher
  // yak-git (git/), rung for the directory's Git work. Absent, the directory
  // does it itself.
  GIT_RINGS?: Fetcher
  // yak-build (build/), rung for the directory's build work. Absent, the
  // directory rewraps app workers itself and keeps no toolkit compiled: the
  // compiler's catalog does not fit beside its requests.
  BUILD?: Fetcher
  // yak-upkeep (upkeep/), rung for what the directory's schedules owe its
  // spaces' plans and numbers. Absent, the directory does it itself.
  UPKEEP?: Fetcher
  // yak-account (account/), rung for what the directory owes its spaces'
  // domains. Absent, the directory does it itself.
  ACCOUNT?: Fetcher
  // yak-steps (steps/), rung for what each app's store owes
  // (@yaks/platform/app-steps). Absent, a store runs its own.
  STEPS?: Fetcher
  // yak-model (model/), rung for what a space's Operator owes that nobody
  // waits on (packages/operator/space-steps.ts `quiet`), and for its conversations'
  // steps too in the spaces OPERATOR_STEPS_SPACES names by eid, split by
  // commas. Absent, an Operator runs its own.
  SPACE_STEPS?: Fetcher
  OPERATOR_STEPS_SPACES?: string
  // Voice (@yaks/serving/app-rtc): the platform's one Cloudflare Realtime SFU app, its id and
  // its secret, and one TURN key and its token. All four are secrets, kept in
  // 1Password beside each other. REALTIME_API is a probe's door to somewhere
  // other than rtc.live.cloudflare.com. Unset, every app's ./api/rtc/ answers
  // that voice is not switched on here.
  REALTIME_APP?: string
  REALTIME_TOKEN?: string
  TURN_KEY?: string
  TURN_TOKEN?: string
  REALTIME_API?: string
}

export let hasStore = (
  env: Partial<Env>,
): env is Partial<Env> & Pick<Env, 'STORE'> => !!env.STORE

export let hasScriptBrowser = (
  env: Env,
): env is Env & Required<Pick<Env, 'BROWSER_SESSION' | 'SESSION_SECRET'>> =>
  !!(env.BROWSER_SESSION && env.SESSION_SECRET)

// One part's handler shape: a request and its env, nothing else.
export type Handler = (req: Request, env: Env) => Promise<Response>

// The part as a Fetcher: the service binding when it exists, else the module
// called in-process with this env.
export let bound = (binding: Fetcher | undefined, handle: Handler, env: Env) =>
  binding ?? { fetch: (req: Request) => handle(req, env) }
