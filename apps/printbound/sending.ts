/** A finished book sent to PrintBound by hand: the send-your-book page's
 * form (site/send.ts), sent through the platform's form door. Each chosen
 * file goes first, in parts, and the door is then given the
 * answers, each named by its question, with the uploads' addresses; the door
 * keeps the sign-up and writes the letters (@yaks/forms). Nothing after
 * that is automatic: we check the file by hand and reply.
 *
 * @module
 */
import { sent as bar } from '@yaks/ui/drop-browser'

/** What sending reaches beyond the page. */
export type Ports = {
  fetch: typeof fetch
  /** @yaks/forms/file `upload`: a file to the form's question */
  upload: (
    at: string,
    question: string,
    file: File,
    sending: { progress: (share: number) => void },
  ) => Promise<{ eid: string } | string>
  now: () => number
}

// What a press of Send says while it works, and when it can't.
let percent = (share: number) => `${Math.round(share * 100)}%`
let UNREACHED =
  'We couldn’t reach PrintBound just now. Your files are still on this page; press Send my book again in a minute.'

/** Wire the form to send, and answer the send itself (what a press runs). */
export let sending = (form: HTMLFormElement, ports: Ports) => {
  let at = form.getAttribute('action')!, shown = ports.now()
  let key = crypto.randomUUID()
  let status = form.querySelector<HTMLElement>('[data-status]')!
  let controls = [
    ...form.querySelectorAll<HTMLInputElement>('[name]:not([name=yak-trap])'),
  ]
  let trap = form.querySelector<HTMLInputElement>('[name=yak-trap]')
  // A file already sent is not sent again when Send is pressed again.
  let sent = new Map<File, string>()
  let tell = (words: string, failed = false) => {
    status.textContent = words
    status.className = failed ? 'Notice Notice-negative' : 'Notice'
  }
  let hold = (held: boolean) => {
    for (let control of controls) control.disabled = held
    for (
      let button of form.querySelectorAll<HTMLButtonElement>('button')
    ) button.disabled = held
  }

  let answer = async (control: HTMLInputElement) => {
    if (control.type != 'file') return control.value.trim() || undefined
    let file = control.files?.[0]
    if (!file) return
    let kept = sent.get(file)
    if (kept) return kept
    tell(`Sending ${file.name}…`)
    let result = await ports.upload(at, control.name, file, {
      progress: (share) => {
        bar(control, share)
        tell(`Sending ${file.name}: ${percent(share)}`)
      },
    }).finally(() => bar(control, null))
    if (typeof result == 'string') throw new Refused(result)
    sent.set(file, result.eid)
    return result.eid
  }

  let send = async (event?: Event) => {
    event?.preventDefault()
    if (status.dataset.busy) return
    status.dataset.busy = '1'
    hold(true)
    try {
      let answers: Record<string, string> = {}
      for (let control of controls) {
        let value = await answer(control)
        if (value) answers[control.name] = value
      }
      tell('Sending your details…')
      let r = await ports.fetch(at, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify({
          answers,
          signs: { trap: trap?.value ?? '', took: ports.now() - shown },
        }),
      })
      if (!r.ok) throw new Refused((await r.text()).trim() || UNREACHED)
      let thanks = form.ownerDocument.createElement('p')
      thanks.className = 'Notice'
      thanks.setAttribute('role', 'status')
      thanks.textContent = form.dataset.thanks ?? ''
      form.replaceWith(thanks)
    } catch (error) {
      tell(error instanceof Refused ? error.message : UNREACHED, true)
    } finally {
      hold(false)
      delete status.dataset.busy
    }
  }
  form.addEventListener('submit', send)
  return send
}

class Refused extends Error {}
