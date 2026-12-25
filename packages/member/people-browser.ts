/**
 * A space's People page in the browser (D-475 step 5). The page is drawn from
 * rows (./people-view.ts), and here it is drawn again from the tab's page
 * graph as they move: someone who accepts, an invitation sent or withdrawn,
 * an Operator let in, from this tab or anywhere else, shows without a reload.
 * Each form is an act written through the graph (./people-rows.ts), and says
 * under its button what came of it, or why it was refused, keeping what was
 * typed.
 *
 * The view is `[data-view="people"]`, saying what it draws for in
 * `data-people-view` (`PeopleView`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { type Client, type Watch, WriteRefused } from '@yaks/client'
import { hydrate, render } from '@yaks/react/draw'
import { leaving, PAGE } from '@yaks/ui/navigate'
import { showError } from '@yaks/ui/ErrorNotice'
import { copying } from '@yaks/ui/copy-browser'
import { share, type Sharer } from './invite-binding.ts'
import { actionFailure, tell } from '@yaks/dashboard/page-feedback'
import { drawn, pageGraph } from '@yaks/dashboard/page-graph'
import {
  PEOPLE_ACTS,
  type PeopleAct,
  type PeopleFields,
  peopleFields,
  peopleWords,
  peopleWrite,
  recipient,
} from './people-rows.ts'
import {
  peopleLines,
  peopleRows,
  type PeopleView,
  peopleView,
  type SendInvites,
  type Watched,
} from './people-view.ts'
import { sideWords } from '@yaks/dashboard/side-rows'

/** The People view. */
export let VIEW = '[data-view="people"]'

/** Keep the People view `root` drawn from `graph`, and write its forms
 * through it. */
export let bindPeople = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  sharer: Sharer = globalThis.navigator,
): () => void => {
  let view = JSON.parse(root.dataset.peopleView!) as PeopleView
  let content = root.querySelector<HTMLElement>('[data-people-content]')!
  let status = root.querySelector<HTMLElement>('[data-people-status]')!
  let seed = drawn(view.person, root)?.rows
  let lines = Object.entries(peopleLines(view)) as [keyof Watched, string][]
  let watches = new Map<keyof Watched, Watch>()
  let failed = new Set<keyof Watched>()
  let rows = Object.fromEntries(
    lines.map(([name]) => [name, seed ?? []]),
  ) as Watched
  for (let [name, line] of lines) {
    try {
      watches.set(name, graph.watch(line))
    } catch (error) {
      failed.add(name)
      globalThis.reportError?.(error)
    }
  }
  let fieldsOf = (form: HTMLFormElement, act: PeopleAct) =>
    peopleFields(act, (name) => {
      if (name == 'roles') {
        return [
          ...form.querySelectorAll<HTMLInputElement>('[name=roles]:checked'),
        ]
          .map((input) => input.value).join(',')
      }
      // A radio's value is the checked one's.
      return (form.querySelector<HTMLInputElement>(
        `[name=${name}]:not([type=radio]), [name=${name}]:checked`,
      )?.value ?? '').trim()
    })
  let sendInvites: SendInvites = async (form, tokens) => {
    let accepted = new Map<string, string | undefined>()
    if (!tokens.length) {
      tell(form, 'Enter an email, a phone number or a name.', true)
      return accepted
    }
    tell(form, '')
    let { email: _, friend: __, name: ___, phone: ____, ...fields } = fieldsOf(
      form,
      'memberAdd',
    )
    let results: string[] = []
    let failed: string[] = []
    for (let token of tokens) {
      let target: PeopleFields = token.value.startsWith('friend:')
        ? { friend: token.value.slice('friend:'.length) }
        : recipient(token.value)
      try {
        let [answer] = await graph.mutate([
          peopleWrite('memberAdd', view.space.eid, { ...fields, ...target }),
        ])
        let done = answer.memberAdd as { said?: string; link?: string }
        accepted.set(token.value, done?.link)
        results.push(done?.said ?? 'Saved.')
      } catch (error) {
        if (asked(error)) break
        let message = actionFailure(
          error,
          'The invitation could not be sent. Try again.',
        )
        failed.push(
          tokens.length == 1 ? message : `${token.label}: ${message}`,
        )
      }
    }
    if (accepted.size == tokens.length) {
      let note = form.querySelector<HTMLTextAreaElement>('[name=note]')
      if (note) note.value = ''
    }
    let sent = accepted.size > 1 ? `${accepted.size} people saved.` : results[0]
    tell(form, [sent, ...failed].filter(Boolean).join(' '), !!failed.length)
    return accepted
  }
  let paint = () => peopleView(view, peopleRows(view, rows), sendInvites)
  let mounted = !!seed
  // A refusal that asks the person for something (yaks.app's newcomer.ts
  // `unkept`): the page asks for it with a field, rather than saying the
  // words the refusal has for their Operator.
  let asked = (error: unknown) => {
    let ask = error instanceof WriteRefused ? error.refusal.ask : undefined
    if (typeof ask != 'string') return false
    view = { ...view, ask }
    render(paint(), content)
    mounted = true
    return true
  }
  if (mounted) hydrate(paint(), content)
  let draw = () => {
    let changed = false
    for (let [name, watch] of watches) {
      if (watch.refused) failed.add(name)
      else failed.delete(name)
      if (watch.ready && !watch.refused && rows[name] !== watch.value) {
        rows[name] = watch.value
        changed = true
      }
    }
    showError(
      status,
      failed.size
        ? 'People could not refresh. Reload the page to try again.'
        : '',
    )
    if (changed && rows.holders.length) {
      render(paint(), content)
      mounted = true
    }
  }
  let off = [...watches.values()].map((watch) => watch.subscribe(draw))
  let submit = async (e: Event) => {
    let form = e.target as HTMLFormElement
    let act = form.dataset.people as PeopleAct | undefined
    if (!act || act == 'memberAdd' || !PEOPLE_ACTS.includes(act)) return
    e.preventDefault()
    let button = form.querySelector<HTMLButtonElement>('[type=submit]')
    if (button) button.disabled = true
    tell(form, '')
    try {
      let fields = fieldsOf(form, act)
      let answered = await graph.mutate([
        peopleWrite(act, view.space.eid, fields),
      ])
      let said = answered.map((b) => (b[act] as { said?: string })?.said)
        .find(Boolean)
      tell(form, said ?? 'Saved.')
    } catch (error) {
      if (asked(error)) return
      tell(
        form,
        actionFailure(error, 'People could not be updated. Try again.'),
        true,
      )
    } finally {
      if (button) button.disabled = false
    }
  }
  let click = (e: Event) => {
    let go = (e.target as Element).closest<HTMLElement>('.Invite_Share')
    let box = go?.closest<HTMLElement>('.Invite_Details')
    if (go && box) {
      void share(box, sharer, go.dataset.share!, go.dataset.shareText)
    }
  }
  let uncopy = copying(root)
  root.addEventListener('click', click)
  root.addEventListener('submit', submit)
  draw()
  return () => {
    uncopy()
    root.removeEventListener('click', click)
    root.removeEventListener('submit', submit)
    for (let stop of off) stop()
    for (let watch of watches.values()) watch.close()
    if (mounted) render(null, content)
  }
}

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.dataset.peopleView!) as PeopleView
      let stop = bindPeople(
        root,
        pageGraph([peopleWords, sideWords], person),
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
