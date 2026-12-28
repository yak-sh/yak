// An app's speech doors, `./api/speech/*`: its page or worker speaks, hears and
// finds voices on the host's speech account (speech-account.ts), over a host
// that lends its keys, ledger, directory, stores and connections.
import { size } from '@yaks/fp'
import { ModelError } from '@yaks/model'
import {
  base64,
  clone,
  DEEPGRAM,
  design,
  ELEVENLABS,
  keep,
  SpeechError,
  voices,
} from '@yaks/speech'
import { VOICES } from '@yaks/speech/choices'
import { caught } from '@yaks/workerd/defects'
import type { Answer, Asked } from './api-answers.ts'
import { asking } from './app-hearing.ts'
import {
  defaultSpeech,
  isOn,
  making,
  OWN,
  SECRETS,
  type SpeechAccount,
  speechAccount,
  type SpeechEnv,
  type SpeechHost,
  speechProvider,
  type Voicing,
  voicing,
} from './speech-account.ts'

// What a recording posted past `most` bytes is told.
let posted = (most: number) =>
  `post a recording of up to ${size(most)}, or keep a longer one at ` +
  './api/blob and post {"blob": "<its url>"}'

let MAX_TEXT = 2000

// Each door under ./api/speech/: its method, and the provider it asks unless
// another is named (none: the platform's).
let DOORS = new Map<string, { method: string; provider?: string }>([
  ['/speech/speak', { method: 'POST' }],
  ['/speech/hear', { method: 'POST' }],
  ['/speech/voices', { method: 'GET' }],
  ['/speech/design', { method: 'POST', provider: ELEVENLABS.name }],
  ['/speech/voice', { method: 'POST', provider: ELEVENLABS.name }],
])

let OFF = 'speech is not switched on here'

// Why an app's ask has no provider, answered.
let refused = (json: Asked<unknown>['json'], why: string) =>
  why == OFF ? json(503, 'speech_off', why) : json(400, 'bad_request', why)

// The most of a recording posted to the door it reads whole, which a
// recording kept at ./api/blob is not (app-hearing.ts).
let MAX_AUDIO = 25 * 1024 * 1024

// The provider an app asks, named or else the one `voice` is of, else the
// platform's, with the key it asks it with: the app's own credential for it
// (`appKey`, for `person` asking), else the platform's; or why there is
// none.
let voicingFor = async <E extends SpeechEnv>(
  { appKey }: Pick<SpeechAccount<E>, 'appKey'>,
  env: E,
  app: { eid: string },
  space: string,
  person: string | null,
  name?: string,
  voice?: string,
): Promise<Voicing | string> => {
  let named = name ?? VOICES.find((v) => v.id == voice)?.provider.name ??
    (voice?.startsWith('aura-') ? DEEPGRAM.name : undefined)
  let provider = named == undefined ? defaultSpeech(env) : speechProvider(named)
  if (!provider) {
    return `no provider is called ${name}: name one of ${
      [...new Set([...SECRETS.keys(), ...OWN.values()].map((p) => p.name))]
        .join(', ')
    }`
  }
  let own =
    (named != undefined || !isOn(env, provider)) && OWN.has(provider.name)
      ? await appKey(env, app, provider, person, space)
      : undefined
  let on = await voicing(env, provider, own)
  if (on) return on
  return OWN.has(provider.name)
    ? `connect ${provider.title} at the space's connections and have this app use it, or sign in with your ${provider.title} account there for everyone in the space`
    : OFF
}
/**
 * `./api/speech/*` (and `./api/speech/listen`, app-listen.ts, beside it): an
 * app's page or worker speaks, hears and finds voices, asked by whoever may
 * ask the app's models.
 *
 * - `POST speak` turns `{"text", "voice"?, "provider"?}` into the audio,
 *   answered `audio/mpeg` (OpenAI's as `audio/wav`); posting that to
 *   ./api/blob keeps it.
 * - `POST hear` turns a recording into words: the audio posted as it is,
 *   answered `{"text", "turns", "seconds"}`, or `{"blob"}` the address of
 *   one the app keeps, heard in its store (app-hearing.ts `asking`).
 * - `GET voices?provider=` lists the voices it may speak in.
 * - `POST design` with `{"description", "text"?}` answers
 *   `{"designs": [{id, audio, type, seconds}]}`, each sample's audio base64.
 * - `POST voice` keeps a design, `{"design", "name", "description"}`, or
 *   clones one from recordings posted as a form (`name`, `description`?,
 *   `files`), answering `{"voice"}`, its id.
 *
 * A provider is the platform's (ElevenLabs) unless `provider` names another;
 * design and voice are ElevenLabs'. A provider in OWN is asked with the key
 * of the connection through it that the app uses, charged to that account,
 * else with the platform's, charged to the space; design and voice take the
 * app's own key only.
 */
export let speechDoor = <E extends SpeechEnv>(
  host: SpeechHost<E>,
): Answer<E> => {
  let account = speechAccount(host)
  let { speaking, hearing } = account
  return async (asked) => {
    let { req, path, space, app, json } = asked
    let route = DOORS.get(path)
    if (!route) return null
    if (req.method != route.method) return json(405, 'method_not_allowed')
    let denied = await host.denied(asked)
    if (denied) return denied
    let env = await host.keyed(asked.env)
    // Asked with a space's own key: what its provider refuses is its account's
    // to answer, said back rather than reported here.
    let own = false
    let named = path == '/speech/speak'
      ? undefined
      : new URL(req.url).searchParams.get('provider') ?? route.provider
    try {
      if (path == '/speech/speak') {
        let body = await req.json().catch(() => null) as
          | { text?: unknown; voice?: unknown; provider?: unknown }
          | null
        let text = typeof body?.text == 'string' ? body.text.trim() : ''
        if (!text || text.length > MAX_TEXT) {
          return json(
            400,
            'bad_request',
            `post {"text": "<up to ${MAX_TEXT} characters>"}, and a "voice" ` +
              'and "provider" if not the default',
          )
        }
        let voice = typeof body?.voice == 'string' ? body.voice : undefined
        let on = await voicingFor(
          account,
          env,
          app,
          space.eid,
          asked.who.person ?? null,
          typeof body?.provider == 'string' ? body.provider : undefined,
          voice,
        )
        if (typeof on == 'string') return refused(json, on)
        own = on.own
        let spoke = await speaking(env, space, text, {
          voice,
          provider: on.provider,
          ...on.own ? { key: on.key } : {},
          person: asked.who.person ?? undefined,
        })
        return new Response(spoke.body, {
          headers: { 'content-type': spoke.type },
        })
      }
      let on = await voicingFor(
        account,
        env,
        app,
        space.eid,
        asked.who.person ?? null,
        named,
      )
      if (typeof on == 'string') return refused(json, on)
      own = on.own
      if (path == '/speech/voices') {
        return Response.json({
          provider: on.provider.name,
          voices: (await voices(on)).filter((v) => on.own || !v.custom),
        })
      }
      if (path == '/speech/design') {
        let body = await req.json().catch(() => null) as
          | { description?: unknown; text?: unknown }
          | null
        let description = typeof body?.description == 'string'
          ? body.description.trim()
          : ''
        if (!description) {
          return json(
            400,
            'bad_request',
            'post {"description": "<how the voice sounds>"}, and the "text" ' +
              'its samples say (100 to 1000 characters) if not words it picks',
          )
        }
        let designs = await design({
          ...making(on),
          description,
          ...typeof body?.text == 'string' ? { text: body.text } : {},
        })
        return Response.json({
          designs: designs.map((d) => ({ ...d, audio: base64(d.audio) })),
        })
      }
      if (path == '/speech/voice') {
        let mine = making(on)
        let type = req.headers.get('content-type') ?? ''
        if (type.startsWith('multipart/form-data')) {
          let form = await req.formData()
          let name = String(form.get('name') ?? '').trim()
          let samples = form.getAll('files').filter((f) => f instanceof Blob)
          if (!name || !samples.length) {
            return json(
              400,
              'bad_request',
              'post a form with the voice\'s "name" and its recordings as "files"',
            )
          }
          let description = String(form.get('description') ?? '') || undefined
          return Response.json({
            voice: await clone({ ...mine, name, samples, description }),
          })
        }
        let body = await req.json().catch(() => null) as
          | { design?: unknown; name?: unknown; description?: unknown }
          | null
        let [d, name, description] = [
          body?.design,
          body?.name,
          body?.description,
        ]
        if (
          typeof d != 'string' || typeof name != 'string' ||
          typeof description != 'string' || !d || !name.trim()
        ) {
          return json(
            400,
            'bad_request',
            'post {"design", "name", "description"} to keep a design, or a ' +
              'form with "name" and "files" to clone a voice',
          )
        }
        return Response.json({
          voice: await keep({
            ...mine,
            design: d,
            name: name.trim(),
            description,
          }),
        })
      }
      if (!on.provider.hear) {
        return json(
          400,
          'bad_request',
          `${on.provider.title} hears no recordings: name another provider`,
        )
      }
      let type = req.headers.get('content-type') ?? ''
      if (type.startsWith('application/json')) {
        let body = await req.json().catch(() => null) as { blob?: unknown }
        return await asking(host, asked, body?.blob, on)
      }
      if (!type.startsWith('audio/') && !type.startsWith('video/')) {
        return json(
          400,
          'bad_request',
          'post the recording with its audio type',
        )
      }
      let most = Math.min(MAX_AUDIO, on.provider.hear.bytes)
      if (Number(req.headers.get('content-length') ?? 0) > most) {
        return json(413, 'too_large', posted(most))
      }
      let audio = new Uint8Array(await req.arrayBuffer())
      if (audio.length > most) return json(413, 'too_large', posted(most))
      if (!audio.length) return json(400, 'bad_request', 'post a recording')
      let got = await hearing(
        env,
        space,
        audio,
        type,
        undefined,
        asked.who.person ?? undefined,
        on,
      )
      return Response.json({
        text: got.text,
        turns: got.turns,
        seconds: got.seconds,
      })
    } catch (error) {
      if (error instanceof ModelError) {
        return json(
          error.code == 'limit' ? 402 : error.code == 'speech_own' ? 403 : 503,
          error.code,
          error.message,
        )
      }
      // The provider refusing what was asked of it: its reason, said back.
      if (own && error instanceof SpeechError && !error.retry) {
        return json(
          error.status == 401 ? 403 : 400,
          'speech_refused',
          error.message,
        )
      }
      caught(error, {
        request: 'POST /api' + path,
        space: space.slug,
        app: app.slug,
      })
      return json(502, 'speech_failed', 'speech did not answer; try again')
    }
  }
}
