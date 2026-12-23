// The door an owner of the platform checks a speech session's setup by, with
// the key yaks.app's calls use: `yak admin speech-setup` posts here. Whoever
// routes it lets only that owner through.
import { checkSetup, type Open, type Provider, SpeechError } from '@yaks/speech'
import { callWords } from './operator-voice.ts'

/** `POST` (`provider`, `model`) opens that model's stream, sends what a call
 * sends as it opens, no audio, and answers what came back (@yaks/speech
 * `checkSetup`). Its hearing is told the platform's words, as every call's
 * is. `on` is the provider by its name, placed and keyed, or null where there
 * is none.
 *
 * ```ts
 * import { speechSetup } from '@yaks/platform/speech-setup'
 * import { equal } from '@yaks/testing'
 * let req = new Request('https://yaks.app/api/speech-setup', {
 *   method: 'POST',
 *   body: new URLSearchParams({ provider: 'acme', model: 'm' }),
 * })
 * let res = await speechSetup(req, { on: () => Promise.resolve(null) })
 * equal(res.status, 400)
 * ```
 */
export let speechSetup = async (
  req: Request,
  { on, open }: {
    on: (name: string) => Promise<{ provider: Provider; key: string } | null>
    open?: Open
  },
): Promise<Response> => {
  let refused = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })
  if (req.method != 'POST') {
    return refused(405, 'method_not_allowed', 'post a provider and a model')
  }
  let form = await req.formData()
  let name = String(form.get('provider') ?? '')
  let at = await on(name)
  if (!at) {
    return refused(400, 'provider', `yaks.app has no speech key for ${name}`)
  }
  try {
    return Response.json(
      await checkSetup({
        ...at,
        model: String(form.get('model') ?? ''),
        words: callWords(),
        open,
      }),
    )
  } catch (e) {
    if (e instanceof SpeechError && e.status == 400) {
      return refused(400, 'model', e.message)
    }
    throw e
  }
}
