// A recording the app keeps at ./api/blob, heard whole at any length its
// provider takes (@yaks/speech `hear.bytes`). ./api/speech/hear asks with the
// file's address, and the app's store hears it as an effect, the way it reads
// a document (@yaks/documents): each turn lands as a `heard_turn` row, then
// `heard` on the upload's entity, or `failed` with why. A page watching that
// entity sees it done; asking again for a file heard answers what was heard
// and charges nothing.
//
// The bytes go to the provider as the bucket streams them, through the store
// and never held whole. A provider that fetches a URL itself (Deepgram's
// `url`) would need a door that serves an app's bytes to whoever holds a
// link; a stream needs none, and costs the store only the wait.
import { line } from '@yaks/query'
import { type Comp, token } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { heard } from '@yaks/speech'
import type { Listen } from '@yaks/speech/hearing'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import { shaOf } from '@yaks/blob/upload-address'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { size } from '@yaks/fp'
import { unaffordable } from '@yaks/billing/standing'
import { fixed } from '@yaks/blob'
import { vouched } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Asked } from './api-answers.ts'
import { blobKey } from './app-uploads.ts'
import {
  paused,
  speechAccount,
  type SpeechEnv,
  type SpeechHost,
  speechProvider,
  type Voicing,
  voicing,
} from './speech-account.ts'

/// guessed(16_000 * 60) -> 60
/** The seconds a recording of `bytes` is held as before it is heard: as long
 * as it would be at 128 kbit/s, a meeting's MP3 or a phone's M4A. What it
 * holds past that is charged once heard all the same (@yaks/billing/model-spend
 * `onHold`). */
export let guessed = (bytes: number): number => bytes / 16_000

/**
 * `./api/speech/hear` posted `{"blob": address}`: the upload's entity, which
 * is asked to be heard unless it was already heard (200) or is being heard
 * (202). Refused with words that say why: an address the app keeps no file
 * at, a file past what the provider hears, a budget that can't cover it.
 */
export let asking = async <E extends SpeechEnv>(
  host: SpeechHost<E>,
  asked: Asked<E>,
  address: unknown,
  on: Voicing,
): Promise<Response> => {
  let { space, app, json } = asked
  let env = await host.keyed(asked.env)
  let sha = shaOf(address)
  if (!sha) {
    return json(
      400,
      'bad_request',
      'post {"blob": "<the url ./api/blob answered for the recording>"}',
    )
  }
  let store = host.store(env, space, app)
  let graph = metaOf(store, KERNEL)
  let uses = await metaOf(store, vouched(asked.who)).query(
    line`.attachment.blob=${sha} ?heard ?hearing ?failed`,
  )
  // The same recording under several names is heard once.
  let row = uses.find((use) => use.heard) ??
    uses.find((use) => use.hearing) ?? uses[0]
  if (!row) {
    return json(404, 'no_such_file', 'the app keeps no file at that address')
  }
  let recording = row.entity.eid
  if (row.heard) return Response.json({ recording, ...row.heard as Comp })
  let under = { recording }
  if (row.hearing && !row.failed) return Response.json(under, { status: 202 })
  let head = await env.BLOBS.head(blobKey(space, app, sha))
  if (!head) {
    return json(404, 'no_such_file', 'the app keeps no file at that address')
  }
  let { hear } = on.provider
  if (!hear) {
    return json(
      400,
      'bad_request',
      `${on.provider.title} hears no recordings: name another provider`,
    )
  }
  if (head.size > hear.bytes) {
    return json(
      413,
      'too_large',
      `Speech hears a recording of up to ${size(hear.bytes)}; this one is ` +
        `${size(head.size)}.`,
    )
  }
  if (!on.own) {
    let why = await paused(env, on.provider)
    if (why) return json(503, 'speech_off', why)
    let paying = await host.directory(env).withBudget(space)
    let short = unaffordable(paying, 'models', heard(hear, guessed(head.size)))
    if (short) return json(402, 'limit', short)
  }
  try {
    await graph.apply([{
      entity: { eid: recording },
      hearing: {
        at: new Date().toISOString(),
        provider: on.provider.name,
        own: on.own,
        person: asked.who.person ?? null,
        tried: null,
      },
      failed: null,
      $was: {
        hearing: { at: token((row.hearing as Comp | undefined)?.at ?? null) },
      },
    }], KERNEL)
  } catch (e) {
    // Asked by another at once: theirs is being heard.
    if (!(e instanceof Stale)) throw e
  }
  return Response.json(under, { status: 202 })
}

/** What @yaks/speech's `speech_hear` listens through: this app's uploads and
 * its space's speech provider, charged to the space. */
export let listening = <E extends SpeechEnv>(
  host: SpeechHost<E>,
  at: { env: E; app: string; context?: { space: Space; app: App } },
): Listen =>
async ({ sha, type, request }) => {
  let { appKey, hearing } = speechAccount(host)
  let env = await host.keyed(at.env)
  let found = at.context ?? await host.directory(env).appAt(at.app)
  if (!found) throw new Error('Hearing has no account')
  let provider = typeof request.provider == 'string'
    ? speechProvider(request.provider)
    : undefined
  let person = typeof request.person == 'string' ? request.person : undefined
  let own = request.own && provider
    ? await appKey(env, found.app, provider, person, found.space.eid)
    : undefined
  if (request.own && !own) {
    return { refused: 'The speech connection is unavailable.' }
  }
  let on = await voicing(env, provider, own)
  if (!on) return { refused: 'Speech is unavailable on yaks.app.' }
  let key = blobPrefix(found.space, found.app) + sha
  let [head, file] = await Promise.all([
    env.BLOBS.head(key),
    env.BLOBS.get(key),
  ])
  if (!head || !file) return { refused: 'The recording is no longer kept.' }
  if (!on.provider.hear) {
    return { refused: `${on.provider.title} hears no recordings.` }
  }
  let { bytes, speakers } = on.provider.hear
  if (head.size > bytes) {
    return { refused: `Speech hears a recording of up to ${size(bytes)}.` }
  }
  let got = await hearing(
    env,
    found.space,
    // A provider sent the recording as it stands is told its length.
    fixed(file.body, head.size).body,
    type,
    guessed(head.size),
    person,
    on,
  )
  return { ...got, speakers }
}
