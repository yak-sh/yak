/**
 * A space's Operator settings page in the browser (D-475 step 4). The page is
 * drawn from the person's rows (./operator-settings-view.ts), and here it is
 * drawn again from the tab's page graph as they move: a name the Operator
 * gave itself, alerts chosen in another tab, texts agreed to or stopped. Its
 * Save bar writes through the graph (./operator-settings.ts): the name and
 * voice as the Operator's `operatorSettings`, the alerts as `alerting` (first
 * allowing this browser's notifications, `allowPush`, when they are chosen),
 * and a number agreed to as `agreeTexts`, whose door says when it texted a
 * code to confirm. Stop texts writes `stopTexts`. Play speaks a voice's
 * sample at the pace picked, and a voice the chosen way cannot speak is
 * greyed.
 *
 * The view is `[data-view="operator-settings"]`, saying what it draws for in
 * `data-operator-view` (`OperatorView`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import { type Client, WriteRefused } from '@yaks/client'
import { mint } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { showError } from '@yaks/ui/ErrorNotice'
import { subscriptionEid } from '@yaks/push'
import {
  type Device,
  device,
  pushHelp,
  subscribe,
  subscriptionJSON,
  Unallowed,
} from '@yaks/push/browser'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { ACCOUNT, accountOf, accountWords } from '@yaks/dashboard/account-rows'
import { actionFailure, tell } from '@yaks/dashboard/page-feedback'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { SAVE_THROUGH, type SavingForm } from '@yaks/dashboard/page-parts'
import {
  alertingEid,
  alertingOf,
  operatorSettings,
  operatorSettingsWords,
  type Settings,
  settingsEid,
  settingsOf,
  textingOf,
} from './operator-settings.ts'
import { ALERTING, TEXTING } from '@yaks/platform/names'
import {
  type OperatorRows,
  operatorSettingsView,
  type OperatorView,
  pickedVoice,
} from './operator-settings-view.ts'

/** The Operator settings view. */
export let VIEW = '[data-view="operator-settings"]'

// The rows the page carried for its first paint stay as they are, and so does
// a fold the person opened.
let KEPT = {
  leave: (n: Node) => (n as Element).localName == 'script',
  keeps: (e: Element, name: string) =>
    e.localName == 'details' && name == 'open',
}

/** The rows `root` is drawn from, once each is in. */
export type Held = {
  settings: Bundle[]
  alerting: Bundle[]
  texting: Bundle[]
  account: Bundle[]
}

let rowsOf = (held: Held): OperatorRows | undefined => {
  let settings = settingsOf(held.settings)
  let alerting = alertingOf(held.alerting)
  let account = accountOf(held.account)
  if (!alerting || !account) return undefined
  return {
    settings,
    alerting,
    texting: textingOf(held.texting),
    email: account.email || null,
  }
}

/** Draw `root` again as the directory preferences and persona settings arrive. */
export let drawSettings = (
  root: HTMLElement,
  view: OperatorView,
  held: Held,
): void => {
  let rows = rowsOf(held)
  if (!rows) return
  let next = root.cloneNode(false) as HTMLElement
  next.append(fragment(root.ownerDocument, operatorSettingsView(view, rows)))
  morph(root, next, KEPT)
}

// What a settings form holding `body` changes of the Operator's settings.
let settingsFrom = (body: FormData): Settings =>
  Object.fromEntries(
    ['name', 'voice', 'voice_speed']
      .filter((k) => body.has(k))
      .map((k) => [k, String(body.get(k))]),
  )

/** Keep the Operator settings view `root` drawn from `graph`, and write
 * through it. The answer lets go of it all. */
export let bindSettings = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  allow: (
    key: string,
    replace: (endpoint: string) => boolean,
  ) => Promise<unknown> = (key, replace) =>
    subscribe(key, { worker: '/worker.js', replace }).then(subscriptionJSON),
  inspect = device,
): () => void => {
  let view = JSON.parse(root.dataset.operatorView!) as OperatorView
  // The browser's own languages, where it names them, over its request's.
  let read = root.ownerDocument.defaultView?.navigator.languages
  if (read?.length) view = { ...view, languages: [...read] }
  let space = view.space.eid
  let watches = {
    settings: graph.watch(operatorSettings(space)),
    alerting: graph.watch(ALERTING),
    texting: graph.watch(TEXTING),
    account: graph.watch(ACCOUNT),
  }
  let write = async (bundles: Bundle[], unreached: string) => {
    try {
      await graph.mutate(bundles)
    } catch (error) {
      throw new CallError('arguments', actionFailure(error, unreached))
    }
    return undefined
  }
  let lost =
    'Operator settings could not be saved. The form still has your changes. Try again.'
  let kept = () => alertingOf(watches.alerting.value)
  let connected = (endpoint: string) =>
    kept()?.subscriptions?.includes(subscriptionEid(endpoint))
  let saveAlerts = async (channel: string) => {
    let allowed: Bundle[] = []
    if (channel == 'push' && view.key) {
      try {
        let subscription = await allow(
          view.key,
          (endpoint) => connected(endpoint) == false,
        )
        allowed.push({ entity: { eid: mint() }, allowPush: { subscription } })
      } catch (error) {
        if (error instanceof Unallowed) {
          throw new CallError('arguments', error.message)
        }
        throw error
      }
    }
    return write([...allowed, {
      entity: { eid: alertingEid(view.person) },
      alerting: { channel },
    }], lost)
  }
  // The settings a form changes, on the row the page is drawn from.
  let setting = (body: FormData): Bundle => ({
    entity: { eid: settingsEid(space) },
    operatorSettings: { space, ...settingsFrom(body) },
  })
  let saves: Record<string, (body: FormData) => Promise<string | undefined>> = {
    name: (body) => write([setting(body)], lost),
    voice: (body) => write([setting(body)], lost),
    alerts: (body) => saveAlerts(String(body.get('channel') ?? '')),
    texts: async (body) => {
      try {
        await graph.mutate([{
          entity: { eid: mint() },
          agreeTexts: {
            space,
            number: String(body.get('number') ?? ''),
            agreed: body.get('agreed') == 'yes',
            code: String(body.get('code') ?? '').trim(),
          },
        }])
      } catch (error) {
        // A code was texted: the field for it is drawn.
        if (error instanceof WriteRefused && error.refusal.ask == 'code') {
          view = { ...view, coded: true }
          draw()
        }
        throw new CallError('arguments', actionFailure(error, lost))
      }
      view = { ...view, coded: false }
      draw()
      return undefined
    },
  }
  let here: Device | undefined
  let working = false, stopped = false, problem = '', reading = 0
  let drawPush = () => {
    let box = root.querySelector<HTMLElement>('[data-push-device]')
    if (!box || !here) return
    let status = box.querySelector<HTMLElement>('[data-push-status]')!
    let button = box.querySelector<HTMLButtonElement>('[data-push-connect]')!
    let ready = here.state == 'ready'
    let on = here.state == 'ready' && !!here.endpoint &&
      connected(here.endpoint)
    status.textContent = here.state != 'ready'
      ? pushHelp(here.state)
      : working
      ? 'Connecting this device…'
      : on
      ? 'Browser notifications are connected on this device.'
      : 'Browser notifications are off on this device.'
    button.hidden = !ready
    button.disabled = working
    button.textContent = on && kept()?.channel == 'push'
      ? 'Reconnect notifications'
      : 'Turn on notifications'
    // Said only of the way chosen, saved or not yet.
    box.hidden = !root.querySelector<HTMLInputElement>(
      '#alerts [name=channel][value=push]',
    )?.checked
    showError(box, problem)
  }
  let readPush = async () => {
    if (!view.key || root.ownerDocument.visibilityState == 'hidden') return
    let read = ++reading
    try {
      let found = await inspect()
      if (stopped || read != reading) return
      here = found
    } catch (error) {
      if (stopped || read != reading) return
      problem = actionFailure(
        error,
        'Could not check notifications on this device.',
      )
      here = { state: 'ready' }
    }
    drawPush()
  }
  let connect = async () => {
    if (working) return
    working = true
    problem = ''
    drawPush()
    try {
      await saveAlerts('push')
    } catch (error) {
      if (stopped) return
      problem = error instanceof CallError ? error.message : actionFailure(
        error,
        'Could not turn on notifications on this device. Try again.',
      )
    }
    working = false
    await readPush()
  }
  let draw = () => {
    let settings = settingsOf(watches.settings.value)
    let offer = settings?.offer ?? view.offer
    // Where the voice picked is listed stays put while the page is open, so
    // picking another moves nothing under the pointer.
    if (settings && offer && !view.listed) {
      view = { ...view, listed: pickedVoice(offer, settings, view.languages) }
    }
    drawSettings(root, view, {
      settings: watches.settings.value,
      alerting: watches.alerting.value,
      texting: watches.texting.value,
      account: watches.account.value,
    })
    for (let form of root.querySelectorAll<SavingForm>('form[data-save]')) {
      let save = saves[form.dataset.save!]
      if (save) form[SAVE_THROUGH] = save
    }
    drawPush()
  }
  let all = Object.values(watches)
  let refresh = () => {
    draw()
    showError(
      root.querySelector('[data-operator-status]'),
      all.some((w) => w.refused)
        ? 'Operator settings could not refresh. Reload the page to try again.'
        : '',
    )
  }
  let off = all.map((w) => w.subscribe(refresh))
  let playing: HTMLAudioElement | undefined
  let click = async (e: Event) => {
    let target = e.target as Element
    if (target.closest('[data-push-connect]')) return await connect()
    let play = target.closest<HTMLButtonElement>('[data-sample]')
    if (play) return await sample(play)
    let stop = target.closest<HTMLButtonElement>('[data-stop-texts]')
    if (stop) return await stopTexts(stop)
    let reveal = target.closest<HTMLElement>('[data-reveal]')
    if (reveal) revealed(reveal)
  }
  let sample = async (play: HTMLButtonElement) => {
    let form = play.closest('form')
    tell(form, '')
    play.disabled = true
    try {
      let pace = root.querySelector<HTMLInputElement>(
        '#voice [name=voice_speed]:checked',
      )?.value
      let response = await fetch(
        play.dataset.sample + (pace ? '&pace=' + pace : ''),
      )
      if (!response.ok) {
        throw new Error(`Voice sample request failed (${response.status})`)
      }
      playing ??= new Audio()
      URL.revokeObjectURL(playing.src)
      playing.src = URL.createObjectURL(await response.blob())
      await playing.play()
    } catch (error) {
      tell(
        form,
        actionFailure(error, 'The voice sample could not play. Try again.'),
        true,
      )
    }
    play.disabled = false
  }
  let stopTexts = async (stop: HTMLButtonElement) => {
    let form = stop.closest<HTMLElement>('form') ?? root
    tell(form, '')
    stop.disabled = true
    try {
      await graph.mutate([{ entity: { eid: mint() }, stopTexts: {} }])
    } catch (error) {
      tell(
        form,
        actionFailure(error, 'Text alerts could not be stopped. Try again.'),
        true,
      )
    }
    stop.disabled = false
  }
  let revealed = (reveal: HTMLElement) => {
    let shown = reveal.getAttribute('aria-controls')!.split(' ').map((id) =>
      root.ownerDocument.getElementById(id)!
    )
    for (let s of shown) s.hidden = false
    reveal.hidden = true
    reveal.setAttribute('aria-expanded', 'true')
    shown[0].querySelector('input')?.focus()
  }
  // A draft of a new number brought back shows the fields it was typed in.
  let restored = (e: Event) => {
    if ((e.target as Element).id != 'texts') return
    let number = root.querySelector<HTMLInputElement>('#texts-number')
    let agreed = root.querySelector<HTMLInputElement>('#texts [name=agreed]')
    let reveal = root.querySelector<HTMLElement>('#texts [data-reveal]')
    if (reveal && !reveal.hidden && (number?.value || agreed?.checked)) {
      revealed(reveal)
    }
  }
  // A voice or a speed is saved as it is picked, as the page's other choices
  // are: its form's submit is the Save bar's save.
  let pick = (e: Event) => {
    drawPush()
    let form = (e.target as Element).closest('form#voice')
    form?.dispatchEvent(
      new form.ownerDocument.defaultView!.Event('submit', {
        bubbles: true,
        cancelable: true,
      }),
    )
  }
  root.addEventListener('click', click)
  root.addEventListener('change', pick)
  root.addEventListener('save-restored', restored)
  root.ownerDocument.addEventListener('visibilitychange', readPush)
  root.ownerDocument.defaultView?.addEventListener('focus', readPush)
  refresh()
  void readPush()
  return () => {
    stopped = true
    root.removeEventListener('click', click)
    root.removeEventListener('change', pick)
    root.removeEventListener('save-restored', restored)
    root.ownerDocument.removeEventListener('visibilitychange', readPush)
    root.ownerDocument.defaultView?.removeEventListener('focus', readPush)
    playing?.pause()
    for (let stop of off) stop()
    for (let w of all) w.close()
  }
}

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.dataset.operatorView!) as OperatorView
      let stop = bindSettings(
        root,
        pageGraph([accountWords, operatorSettingsWords], person),
      )
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
