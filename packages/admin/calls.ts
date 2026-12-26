// How every Operator's calls are answered, as the admin desk's Calls page
// reads and sets it: the base persona's `speech{model, backend, speaker}` in
// the directory, over a host that lends that directory, its speech keys and
// who its owner is.
import type { Actor, Bundle } from '@yaks/graph'
import { BASE } from '@yaks/model/app-models'
import { bases } from '@yaks/operator/operator-persona'
import { ADMIN } from '@yaks/platform/routes'
import { speechFrom } from '@yaks/speech'
import { calls, type On, type Picked } from '@yaks/speech/choices'
import type { Meta } from '@yaks/store/meta'

/** What was picked for every Operator's calls; none is the host's choice. */
export type PlatformCalls = Required<
  Pick<Picked, 'voice_model' | 'voice_backend' | 'voice_speaker'>
>

/** What a host lends the door. */
export type CallsHost = {
  /** the directory's store */
  meta: Meta
  /** which speech providers are on */
  on: () => Promise<On>
  /** who asks, where they own the platform, else the refusal */
  owner: (req: Request) => Promise<
    | Response
    | { who: { person?: string | null; actor?: string; via?: string } }
  >
  /** write to the directory as `actor` */
  stamp: (
    mutation: { entities: Bundle[] },
    opts: { actor: Actor },
  ) => Promise<unknown>
}

/** How every Operator's calls are answered now: the base persona's
 * `speech{model, backend, speaker}` in the directory
 * (@yaks/operator/operator-persona), none being the quickest on here and the
 * Operator itself. */
export let platformCalls = async (dir: Meta): Promise<PlatformCalls> => {
  let said = speechFrom((await bases(dir).get([BASE]))[0])
  return {
    voice_model: said.model ?? null,
    voice_backend: said.backend ?? null,
    voice_speaker: said.speaker ?? null,
  }
}

let refused = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/** `GET /api/operator-calls` reads how every Operator's calls are answered,
 * and `POST` (`voice_model`, `voice_backend`, `voice_speaker`) sets it on the
 * base persona, as `by` the admin who posted: only for an owner of the
 * platform. The admin desk's Calls page posts here, and is sent back there. */
export let callsDoor = async (
  req: Request,
  host: CallsHost,
): Promise<Response> => {
  let at = await host.owner(req)
  if (at instanceof Response) return at
  let now = await platformCalls(host.meta)
  if (req.method == 'GET') return Response.json(now)
  if (req.method != 'POST') {
    return refused(405, 'method_not_allowed', 'get the calls, or post them')
  }
  let body = await req.formData()
  let { setup, ways, backends, speakers } = calls(await host.on(), now)
  let model = String(body.get('voice_model') ?? setup.model)
  let backend = String(body.get('voice_backend') ?? setup.backend)
  let speaker = String(body.get('voice_speaker') ?? setup.speaker) || null
  if (!ways.some((w) => w.model == model)) {
    return refused(400, 'voice_model', `${model} is not a way listed here`)
  }
  if (!backends.some((b) => b.id == backend)) {
    return refused(400, 'voice_backend', `${backend} is not one listed here`)
  }
  if (speaker && !speakers.some((s) => s.model == speaker)) {
    return refused(400, 'voice_speaker', `${speaker} is not one listed here`)
  }
  await host.stamp({
    entities: [{
      entity: { eid: BASE },
      speech: { model, backend, speaker },
    }],
  }, { actor: { by: at.who.actor ?? at.who.person!, via: at.who.via } })
  if (req.headers.get('accept')?.includes('text/html')) {
    return new Response(null, {
      status: 303,
      headers: { location: `${ADMIN}/calls` },
    })
  }
  return Response.json({
    voice_model: model,
    voice_backend: backend,
    voice_speaker: speaker,
  })
}
