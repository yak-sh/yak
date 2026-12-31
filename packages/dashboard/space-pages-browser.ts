/**
 * A space's Settings and Domains pages in the browser (D-475 step 5).
 * Each is drawn from the space's rows (./space-pages-view.ts), and here it
 * is drawn again from the tab's page graph as they move: a name or a logo
 * changed in another tab, a domain attached by the Operator. Its writes go through the graph (./space-pages.ts): Settings'
 * Save bar writes `spaceSettings`, Remove logo writes it with `logo: null`
 * (a chosen logo's bytes are posted to the page in place, and arrive back
 * through the graph like any other change),
 * and a domain's Save, Make included domain
 * and Offer transfer write `pointDomain`, `chooseDomain` and `offerDomain`,
 * each saying what it came to where it was pressed. A domain the person
 * already owns is typed into a form the Operator's door takes, which the
 * page leaves for. A domain still setting up is checked by the platform's own
 * sweep (@yaks/domains/sweep), never by a timer here, and the page draws
 * again as its row moves. Domains made from the space's names are asked for
 * as the page opens (`domainSuggestions`): the last ones the server kept show at once, and the fresh ones replace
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
import { type Clock, system } from '@yaks/fp'
import { copying, shown } from '@yaks/ui/copy-browser'
import { result } from '@yaks/ui/interaction'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { rebaseSave } from '@yaks/ux/save'
import { refusal } from './page-feedback.ts'
import type { Notes } from '@yaks/domains/pages'
import { dnsPasted } from '@yaks/domains/dns'
import { pageGraph } from './page-graph.ts'
import { SAVE_THROUGH, type SavingForm } from './page-parts.ts'
import { managePath } from '@yaks/platform/routes'
import { sideApps, sideWords } from './side-rows.ts'
import {
  domainAccounts,
  domainOffers,
  domainSuggestions,
  settingsEid,
  settingsOf,
  type SettingsWrite,
  spaceDomains,
  spacePagesWords,
  spaceSettings,
} from './space-pages.ts'
import {
  type Held,
  heldRows,
  spacePageView,
  type SpaceView,
} from './space-pages-view.ts'

/** A space's Settings or Domains view. */
export let VIEW = '[data-view="space-page"]'

// The rows the page carried for its first paint stay as they are, and a fold
// the person opened stays open as the page draws again.
let KEPT = {
  leave: (n: Node) => (n as Element).localName == 'script',
  keeps: (e: Element, name: string) =>
    e.localName == 'details' && name == 'open',
}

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
  ...body.has('publicName')
    ? { publicName: body.getAll('publicName').includes('on') }
    : {},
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
  (form: Record<string, string>) => Record<string, unknown>,
][] = [
  ['point_domain', 'pointDomain', 'point', (f) => ({
    destination: f.destination ?? '',
  })],
  ['email_domain', 'emailDomain', 'email', (f) => ({
    use: f.use,
    on: f.on == 'true',
  })],
  ['dns_domain', 'editDomainDns', 'dns', (f) => ({ input: f })],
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
  clock: Clock = system,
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
        accounts: graph.watch(domainAccounts(space)),
      }
      : {},
  }
  let offers: Watch | undefined
  let offersOff: (() => void) | undefined
  let state = {
    query: root.querySelector<HTMLInputElement>('#domain-query')?.value
      .trim() ?? '',
    notes: {} as Notes,
  }
  let draw = () => {
    drawSpace(root, view, {
      settings: watches.settings.value,
      apps: watches.apps.value,
      page: watches.page?.value,
      offers: offers?.value,
      suggested: watches.suggested?.value,
      accounts: watches.accounts?.value,
      suggestedFresh: watches.suggested?.ready,
      ...state,
    })
    for (let form of root.querySelectorAll<SavingForm>('form[data-save]')) {
      form[SAVE_THROUGH] = save
    }
    shown(root)
  }
  let say = (key: string, words: string, refused = false) => {
    state.notes = {
      ...state.notes,
      [key]: { ...state.notes[key], words, refused },
    }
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
    if (word != 'editDomainDns') unsay(key)
    let [done] = await write(
      [bundle],
      'The request could not be completed. Try again.',
    )
    if (word == 'editDomainDns' && done?.[word]) {
      let { said, dns } = done[word] as {
        said: string
        dns: NonNullable<Notes[string]['dns']>
      }
      state.notes = { ...state.notes, [key]: { words: said, dns } }
      return draw()
    }
    let said = (done?.[word] as { said?: string } | undefined)?.said
    say(key, said ?? 'Saved.')
  }
  let click = async (e: Event) => {
    if (!(e.target as Element).closest('[data-unlogo]')) return
    unsay('logo')
    draw()
    try {
      await write([{
        entity: { eid: settingsEid(space) },
        spaceSettings: { space, logo: null },
      }], lost)
    } catch (error) {
      say('logo', (error as Error).message, true)
    }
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
  // A domain's records are read as its fold opens, once.
  let opened = async (e: Event) => {
    let fold = e.target as HTMLDetailsElement
    if (!fold.matches?.('details[data-domain-dns]') || !fold.open) return
    let name = fold.getAttribute('data-domain-dns')!
    let key = `dns:${name}`
    if (state.notes[key]) return
    say(key, 'Loading records…')
    try {
      await act(key, {
        entity: { eid: mint() },
        editDomainDns: { space, name, input: { op: 'list' } },
      }, 'editDomainDns')
    } catch (error) {
      say(key, (error as Error).message, true)
    }
  }
  // What a service said to add fills the record's form.
  let pasted = (e: Event) => {
    let box = e.target as HTMLTextAreaElement
    if (!box.matches?.('[data-dns-paste]')) return
    let found = dnsPasted(box.value)
    let form = box.closest('form')
    if (!found || !form) return
    for (let [part, value] of Object.entries(found)) {
      let el = form.querySelector<HTMLInputElement | HTMLSelectElement>(
        `[name=add_${part}]`,
      )
      if (!el) continue
      el.value = value
      if (part == 'ttl') el.closest('details')?.setAttribute('open', '')
    }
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
  let rest: (() => void) | undefined
  let typed = (e: Event) => {
    if ((e.target as Element).id != 'domain-query') return
    rest?.()
    state.query = field()!.value.trim()
    rest = clock.after(RESTS, () => search(state.query))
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
  root.addEventListener('input', pasted)
  root.addEventListener('toggle', opened, true)
  let uncopy = copying(root)
  if (state.query) search(state.query)
  draw()
  return () => {
    rest?.()
    uncopy()
    root.removeEventListener('click', click)
    root.removeEventListener('submit', submit)
    root.removeEventListener('input', typed)
    root.removeEventListener('input', pasted)
    root.removeEventListener('toggle', opened, true)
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
