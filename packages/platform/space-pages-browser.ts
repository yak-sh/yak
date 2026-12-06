/**
 * A space's Settings, Domains and Trash pages in the browser (D-475 step 5).
 * Each is drawn from the space's rows (./space-pages-view.ts), and here it
 * is drawn again from the tab's page graph as they move: a name or a logo
 * changed in another tab, a domain attached by the Operator, an app put in
 * the trash. Its writes go through the graph (./space-pages.ts): Settings'
 * Save bar writes `spaceSettings`, Remove logo writes it with `logo: null`
 * (a chosen logo's bytes are posted to the page in place, and arrive back
 * through the graph like any other change),
 * Restore writes `restoreBinned`, and a domain's Save, Make included domain
 * and Offer transfer write `pointDomain`, `chooseDomain` and `offerDomain`,
 * each saying what it came to where it was pressed. Attach writes
 * `attachDomain` for a domain the person already owns; while any domain is
 * still setting up, the page asks how far it has come (`checkDomain`) every
 * `CHECKS`, and its records and status move as it does. Domains made from
 * the space's names are asked for as the page opens (`domainSuggestions`):
 * the last ones the server kept show at once, and the fresh ones replace
 * them. A search watches the
 * registrar's offers for what was typed (`domainOffers`); Buy and Renew go to
 * the payment provider's checkout.
 *
 * The view is `[data-view="space-page"]`, saying what it draws for in
 * `data-space-view` (`SpaceView`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import type { Client, Watch } from '@yaks/client'
import { mint } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { copying, shown } from '@yaks/ui/copy-browser'
import { result } from '@yaks/ui/interaction'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { rebaseSave } from '@yaks/ux/save'
import { refusal } from './account-browser.ts'
import type { Notes } from './domain-pages.ts'
import { pageGraph } from './page-graph.ts'
import { SAVE_THROUGH, type SavingForm } from './page-parts.ts'
import { managePath } from './routes.ts'
import { sideApps, sideWords } from './side-rows.ts'
import {
  domainOffers,
  domainsOf,
  domainSuggestions,
  settingsEid,
  settingsOf,
  type SettingsWrite,
  spaceDomains,
  spacePagesWords,
  spaceSettings,
  spaceTrash,
} from './space-pages.ts'
import {
  type Held,
  heldRows,
  spacePageView,
  type SpaceView,
} from './space-pages-view.ts'

/** A space's Settings, Domains or Trash view. */
export let VIEW = '[data-view="space-page"]'

// The rows the page carried for its first paint stay as they are.
let KEPT = { leave: (n: Node) => (n as Element).localName == 'script' }

/** Draw `root` again from the rows `held`; nothing until each is in. */
export let drawSpace = (
  root: HTMLElement,
  view: SpaceView,
  held: Held,
): void => {
  let rows = heldRows(view, held)
  if (!rows) return
  let home = root.querySelector<HTMLSelectElement>('[data-saved-home]')
  let saved = home?.dataset.savedHome
  let selected = home?.value ?? ''
  let next = root.cloneNode(false) as HTMLElement
  next.append(
    fragment(root.ownerDocument, spacePageView(view, rows)),
  )
  morph(root, next, KEPT)
  if (home && saved != rows.settings.home) {
    rebaseSave(home, rows.settings.home, selected)
  }
}

// What a settings form holding `body` changes of the space.
let settingsFrom = (body: FormData): SettingsWrite => ({
  ...body.has('title') ? { title: String(body.get('title')).trim() } : {},
  ...body.has('space')
    ? { slug: String(body.get('space')).trim().toLowerCase() }
    : {},
  ...body.has('home') ? { home: String(body.get('home')) } : {},
  ...body.has('byline') ? { byline: body.getAll('byline').includes('on') } : {},
  ...body.has('badge') ? { badge: body.getAll('badge').includes('on') } : {},
  ...body.has('faceRecognition')
    ? { faceRecognition: body.getAll('faceRecognition').includes('on') }
    : {},
})

// Each of a domain's own writes: the form's field naming the domain, the
// act it writes, the key its note is said under, and what it writes from
// the form.
let DOMAIN_WRITES: [
  string,
  string,
  string,
  (form: Record<string, string>) => Record<string, string>,
][] = [
  ['point_domain', 'pointDomain', 'point', (f) => ({
    destination: f.destination ?? '',
  })],
  ['choose_domain', 'chooseDomain', 'choose', () => ({})],
  ['transfer_domain', 'offerDomain', 'transfer', (f) => ({
    to: (f.receiving_space ?? '').trim().toLowerCase(),
  })],
]

// What a form holds, by name: a box or a radio only when it is ticked.
let valuesOf = (form: HTMLFormElement): Record<string, string> => {
  let out: Record<string, string> = {}
  for (let el of form.querySelectorAll<HTMLInputElement>('[name]')) {
    if ((el.type == 'checkbox' || el.type == 'radio') && !el.checked) continue
    out[el.getAttribute('name')!] = el.value
  }
  return out
}

/** How long typing rests before a search asks the registrar. */
export let RESTS = 325

/** How often the page asks how far a domain setting up has come. */
export let CHECKS = 10_000

/** Send `form` to its own address as the page's script, answered in JSON. */
export let sendForm = (form: HTMLFormElement): Promise<Response> =>
  fetch(form.action, {
    method: 'POST',
    body: new FormData(form),
    headers: { accept: 'application/json' },
  })

/** Keep the space page `root` drawn from `graph`, and write through it,
 * sending with `send` what the graph does not carry (a logo's bytes, a
 * checkout). The answer lets go of it all. */
export let bindSpace = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  go: (to: string) => void = (to) => location.assign(to),
  send: typeof sendForm = sendForm,
): () => void => {
  let view = JSON.parse(root.dataset.spaceView!) as SpaceView
  let space = view.space
  let doc = root.ownerDocument
  let watches: Record<string, Watch> = {
    settings: graph.watch(spaceSettings(space)),
    apps: graph.watch(sideApps(space)),
    ...view.page == 'domains'
      ? {
        page: graph.watch(spaceDomains(space)),
        suggested: graph.watch(domainSuggestions(space)),
      }
      : view.page == 'trash'
      ? { page: graph.watch(spaceTrash(space)) }
      : {},
  }
  let offers: Watch | undefined
  let offersOff: (() => void) | undefined
  let state = {
    query: root.querySelector<HTMLInputElement>('#domain-query')?.value
      .trim() ?? '',
    notes: {} as Notes,
    restoring: new Set<string>(),
  }
  let draw = () => {
    drawSpace(root, view, {
      settings: watches.settings.value,
      apps: watches.apps.value,
      page: watches.page?.value,
      offers: offers?.value,
      suggested: watches.suggested?.value,
      suggestedFresh: watches.suggested?.ready,
      ...state,
    })
    for (let form of root.querySelectorAll<SavingForm>('form[data-save]')) {
      form[SAVE_THROUGH] = save
    }
    shown(root)
    waits()
  }
  // While a domain is setting up, ask how far it has come; it answers in the
  // domains' rows, which draw the page again.
  let checks: ReturnType<typeof setInterval> | undefined
  let asking = false
  let check = async () => {
    if (asking || doc.visibilityState == 'hidden') return
    asking = true
    try {
      await graph.mutate(
        [{ entity: { eid: mint() }, checkDomain: { space } }],
        {
          optimistic: false,
        },
      )
    } catch {
      // Refused or unreached, the rows keep saying where it stood, and the
      // next check asks again. The door reports what it did not expect.
    }
    asking = false
  }
  let waits = () => {
    let setting = domainsOf(watches.page?.value ?? [])
      .some((d) => d.stage == 'pending' || d.stage == 'error')
    if (setting && !checks) checks = setInterval(check, CHECKS)
    if (!setting && checks) checks = void clearInterval(checks)
  }
  let say = (key: string, words: string, refused = false) => {
    state.notes = { ...state.notes, [key]: { words, refused } }
    draw()
  }
  let unsay = (key: string) => {
    let { [key]: _, ...rest } = state.notes
    state.notes = rest
  }
  let lost =
    'Space settings could not be saved. The form still has your changes. Try again.'
  let write = async (bundles: Bundle[], unreached: string) => {
    try {
      // Save owns the draft. The view reads accepted settings because an
      // optimistic patch would redraw inputs from the submitted command.
      return await graph.mutate(bundles, { optimistic: false })
    } catch (error) {
      throw new CallError('arguments', refusal(error, unreached))
    }
  }
  // Settings' Save bar: the space's settings, and on a new address, the page
  // there.
  let save = async (body: FormData) => {
    let was = settingsOf(watches.settings.value)?.slug
    let set = settingsFrom(body)
    await write([{
      entity: { eid: settingsEid(space) },
      spaceSettings: { space, ...set },
    }], lost)
    let slug = settingsOf(watches.settings.value)?.slug ?? set.slug
    return slug && slug != was ? { to: managePath(view.page, slug) } : undefined
  }
  // An act on the page, said where it was pressed under `key`.
  let act = async (key: string, bundle: Bundle, word: string) => {
    unsay(key)
    let [done] = await write(
      [bundle],
      'The request could not be completed. Try again.',
    )
    let said = (done?.[word] as { said?: string } | undefined)?.said
    say(key, said ?? 'Saved.')
  }
  let click = async (e: Event) => {
    let target = e.target as Element
    let restore = target.closest<HTMLButtonElement>('[data-restore]')
    let unlogo = target.closest<HTMLButtonElement>('[data-unlogo]')
    let [key, item] = restore
      ? ['trash', restore.dataset.restore!]
      : unlogo
      ? ['logo', '']
      : []
    if (!key) return
    if (item) state.restoring.add(item)
    unsay(key)
    draw()
    try {
      if (item) {
        await act(key, {
          entity: { eid: mint() },
          restoreBinned: { space, item },
        }, 'restoreBinned')
      } else {
        await write([{
          entity: { eid: settingsEid(space) },
          spaceSettings: { space, logo: null },
        }], lost)
      }
    } catch (error) {
      say(key, (error as Error).message, true)
    }
    if (item) state.restoring.delete(item)
    draw()
  }
  let submit = async (e: Event) => {
    let form = e.target as HTMLFormElement
    if (form.matches('[data-logo]')) {
      e.preventDefault()
      return await upload(form)
    }
    if (form.matches('[data-domain-search]')) {
      e.preventDefault()
      return search(state.query = field()?.value.trim() ?? '', e)
    }
    if (form.matches('[data-domain-buy]')) {
      e.preventDefault()
      return await buy(form, e)
    }
    if (form.matches('[data-domain-attach]')) {
      e.preventDefault()
      return await attach(form, e)
    }
    let fields = valuesOf(form)
    let mine = DOMAIN_WRITES.find(([field]) => field in fields)
    if (!mine) return
    e.preventDefault()
    let [held, word, key, rest] = mine
    let name = fields[held]
    let pressed = result(doc, e)
    let began = performance.now()
    let button = form.querySelector<HTMLButtonElement>('button[type=submit]')
    if (button) button.disabled = true
    try {
      await act(`${key}:${name}`, {
        entity: { eid: mint() },
        [word]: { space, name, ...rest(fields) },
      }, word)
    } catch (error) {
      say(`${key}:${name}`, (error as Error).message, true)
    }
    if (button) button.disabled = false
    pressed?.drawn(performance.now() - began)
  }
  let field = () => root.querySelector<HTMLInputElement>('#domain-query')
  // The registrar's offers for `query`, watched until another is asked.
  let search = (query: string, input?: Event) => {
    offersOff?.()
    offers?.close()
    offers = offersOff = undefined
    unsay('search')
    if (query) {
      let pressed = input && result(doc, input)
      let began = performance.now()
      offers = graph.watch(domainOffers(query))
      offersOff = offers.subscribe(() => {
        draw()
        if (offers?.value.length) pressed?.drawn(performance.now() - began)
      })
    }
    draw()
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let typed = (e: Event) => {
    if ((e.target as Element).id != 'domain-query') return
    clearTimeout(timer)
    state.query = field()!.value.trim()
    timer = setTimeout(() => search(state.query), RESTS)
  }
  // A chosen logo is sent in place and said at once; once kept, the new
  // picture arrives through the space's settings like a change from another
  // tab. The page never leaves for the upload's answer.
  let upload = async (form: HTMLFormElement) => {
    let sent = send(form)
    form.reset()
    say('logo', 'Uploading…')
    let no = 'The logo could not be saved. Try again.'
    try {
      let r = await sent
      let out = await r.json().catch(() => ({})) as {
        say?: string
        error?: { message?: string }
      }
      if (r.ok) say('logo', out.say ?? 'Saved.')
      else say('logo', out.say ?? out.error?.message ?? no, true)
    } catch {
      say('logo', no, true)
    }
  }
  // A domain already owned, attached to the app picked; it arrives under
  // Your domains with the records to add.
  let attach = async (form: HTMLFormElement, e: Event) => {
    let { attach_domain: name = '', destination = '' } = valuesOf(form)
    let pressed = result(doc, e)
    let began = performance.now()
    let button = form.querySelector<HTMLButtonElement>('button[type=submit]')!
    button.disabled = true
    unsay('attach')
    say('attach', 'Attaching…')
    try {
      await act('attach', {
        entity: { eid: mint() },
        attachDomain: { space, name: name.trim(), destination },
      }, 'attachDomain')
      form.querySelector<HTMLInputElement>('[name=attach_domain]')!.value = ''
    } catch (error) {
      say('attach', (error as Error).message, true)
    }
    button.disabled = false
    pressed?.drawn(performance.now() - began)
  }
  // Buy opens the payment provider's checkout, which the page leaves for.
  let buy = async (form: HTMLFormElement, e: Event) => {
    let pressed = result(doc, e)
    let button = form.querySelector<HTMLButtonElement>('button[type=submit]')!
    button.disabled = true
    say('search', 'Opening checkout…')
    try {
      let r = await send(form)
      let out = await r.json()
      if (r.ok) {
        pressed?.cancel()
        return go(out.url)
      }
      say(
        'search',
        out.error?.message ?? 'Checkout could not be opened. Try again.',
        true,
      )
    } catch {
      say('search', 'Checkout could not be opened. Try again.', true)
    }
    button.disabled = false
    pressed?.cancel()
  }
  let all = Object.values(watches)
  let off = all.map((w) => w.subscribe(draw))
  root.addEventListener('click', click)
  root.addEventListener('submit', submit)
  root.addEventListener('input', typed)
  let uncopy = copying(root)
  if (state.query) search(state.query)
  draw()
  return () => {
    clearTimeout(timer)
    clearInterval(checks)
    uncopy()
    root.removeEventListener('click', click)
    root.removeEventListener('submit', submit)
    root.removeEventListener('input', typed)
    offersOff?.()
    offers?.close()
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
      let { person } = JSON.parse(root.dataset.spaceView!) as SpaceView
      let stop = bindSpace(
        root,
        pageGraph([sideWords, spacePagesWords], person),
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
