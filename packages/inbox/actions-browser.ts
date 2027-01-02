import type { Client } from '@yaks/client'
import {
  type ActionKind,
  actionLabel,
  answerField,
  type InboxAction,
  type InboxReceipt,
  sayKinds,
} from './actions.ts'
import front from './front.json' with { type: 'json' }
import { type Snooze, snoozeUntil } from '@yaks/wake/snooze'
import type { VocabDoc } from '@yaks/vocab'

/** The words a page graph speaks to take an inbox's card actions. */
export let actionWords: VocabDoc[] = [front as VocabDoc]

let FORM = 'form[data-inbox-action]'
let CARD = '[data-inbox-card]'

/** Said, bubbling, by a view that drew its cards again in place: each card
 * keeps its `data-inbox-card`, and the actions paint what they hold on it
 * again. */
export let REDRAWN = 'inbox:redrawn'

let paint = (card: HTMLElement, page: Client, eid: string) => {
  let row = page.ent(eid)
  let action = row?.inboxAction as InboxAction | undefined
  let receipt = row?.inboxReceipt as InboxReceipt | undefined
  let note = row?.inboxActionNote as { message?: string } | undefined
  let taken = !!action?.kind
  let label = receipt?.label ?? note?.message ??
    (taken ? actionLabel(action!) : '')
  let status = card.querySelector<HTMLOutputElement>('[data-inbox-status]')!
  let focused = card.ownerDocument.activeElement?.closest(FORM)
  for (let form of card.querySelectorAll<HTMLElement>(FORM)) {
    form.hidden = taken
  }
  for (let part of card.querySelectorAll<HTMLElement>('[data-inbox-pending]')) {
    part.hidden = taken
  }
  status.textContent = label
  status.hidden = !label
  card.hidden =
    ['dismiss', 'snooze', 'unsnooze'].includes(action?.kind ?? '') &&
    !note?.message
  if (taken && focused && !card.hidden) status.focus()
  return receipt
}

// One fewer waits on the installed page's icon. The side's Updates badges
// count again from the page graph (@yaks/dashboard/side-browser).
let answered = (root: HTMLElement, slug: string) => {
  let doc = root.ownerDocument
  if (root.dataset.inboxHome != slug) return
  let app = doc.querySelector<HTMLElement>('[data-alerts-offer][data-badge]')
  if (!app) return
  let count = Math.max(0, Number(app.dataset.badge) - 1)
  app.dataset.badge = String(count)
  void doc.defaultView?.navigator.setAppBadge?.(count)?.catch(() => {})
}

// Words sent from a card, to its Operator or to the friend who wrote it:
// shown sent at once, the box emptied, each send an action of its own that
// leaves the card as it was. Once the host takes them, the conversation they
// went to opens; a refusal puts the words back and says why.
let say = (
  card: HTMLElement,
  form: HTMLFormElement,
  page: Client,
  open: (href: string) => void,
) => {
  let kind = form.dataset.inboxAction as ActionKind
  let field = (name: string) =>
    form.querySelector<HTMLInputElement>(`[name="${name}"]`)
  let box = field(answerField(kind))
  let inboxAction: InboxAction = {
    kind,
    space: form.dataset.inboxSpace!,
    target: field(kind)?.value ?? '',
    answer: box?.value ?? '',
  }
  let status = card.querySelector<HTMLOutputElement>('[data-inbox-status]')!
  let tell = (label: string) => {
    status.textContent = label
    status.hidden = !label
  }
  if (box) box.value = ''
  tell(actionLabel(inboxAction))
  let entity = { eid: crypto.randomUUID() }
  let send = async () => {
    try {
      let applied = await page.mutate([{ entity, inboxAction }])
      let receipt = applied.find((b) => b.entity.eid == entity.eid)
        ?.inboxReceipt as InboxReceipt | undefined
      tell(receipt?.label ?? '')
      if (receipt?.href) open(receipt.href)
    } catch (error) {
      // Refused, the words come back to the box. Unconfirmed, they may
      // have gone, and the page graph sends them again.
      if ((error as { outcome?: string })?.outcome != 'refused') {
        return tell('Waiting to confirm. We’ll try again.')
      }
      if (box && !box.value) box.value = inboxAction.answer
      tell((error as Error).message)
    }
  }
  void send().catch((error) => globalThis.reportError?.(error))
}

// What a form holds, and what it sends under `name`: the button pressed where
// that is the button's name, else its field's words.
let fields = (form: HTMLElement) => [
  ...form.querySelectorAll<HTMLInputElement>('input,textarea,select'),
]
let sends = (form: HTMLElement, by: HTMLElement | null, name: string) =>
  by?.getAttribute('name') == name
    ? by.getAttribute('value') ?? ''
    : fields(form).find((f) => f.getAttribute('name') == name)?.value ?? ''

/** Bind the live state of an inbox to its existing forms and card markup.
 * `open` goes to the conversation an action started: by default the page
 * loads it. */
export let bindActions = (
  root: HTMLElement,
  page: Client,
  lifetime: AbortSignal,
  open: (href: string) => void = (href) =>
    root.ownerDocument.defaultView?.location.assign(href),
): void => {
  let held = new Set<string>()
  root.addEventListener(REDRAWN, () => {
    for (let eid of held) {
      let card = root.querySelector<HTMLElement>(`[data-inbox-card="${eid}"]`)
      if (card) paint(card, page, eid)
    }
  }, { signal: lifetime })
  root.addEventListener('submit', (event) => {
    let form = event.target as HTMLFormElement | null
    if (!form?.matches(FORM)) return
    let card = form.closest<HTMLElement>(CARD)!
    let eid = card.dataset.inboxCard!
    let entity = { eid }
    event.preventDefault()
    // A browser holds back a form with a required field left empty; a host
    // with no browser sends it here.
    if (fields(form).some((f) => f.hasAttribute('required') && !f.value)) {
      return
    }
    if (sayKinds.includes(form.dataset.inboxAction as ActionKind)) {
      return say(card, form, page, open)
    }
    if ((page.ent(eid)?.inboxAction as InboxAction | undefined)?.kind) return
    if (!held.has(eid)) {
      let watch = page.watch(`.entity.eid=${eid}`, { remote: false })
      let waiting = card.dataset.inboxWaits
      watch.subscribe(() => {
        if (paint(card, page, eid) && waiting) {
          answered(root, waiting)
          waiting = undefined
        }
      })
      lifetime.addEventListener('abort', () => watch.close(), { once: true })
      held.add(eid)
    }
    let kind = form.dataset.inboxAction as ActionKind
    let by = (event as SubmitEvent).submitter
    let inboxAction: InboxAction = {
      kind,
      space: form.dataset.inboxSpace!,
      target: sends(form, by, kind),
      answer: sends(form, by, answerField(kind)),
    }
    // A time on this person's clock, which only their browser knows.
    if (kind == 'snooze') {
      let until = snoozeUntil(
        inboxAction.answer as Snooze,
        Date.now(),
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        sends(form, by, 'date'),
      )
      if (!until) return
      inboxAction.answer = until
      form.closest<HTMLElement>('[popover]')?.hidePopover?.()
    }
    let send = async () => {
      try {
        await page.mutate([{ entity, inboxAction, inboxActionNote: null }])
      } catch (error) {
        let message = (error as { outcome?: string })?.outcome == 'refused'
          ? (error as Error).message
          : 'Waiting to confirm. We’ll try again.'
        await page.mutate([{ entity, inboxActionNote: { message } }])
      }
    }
    void send().catch((error) => globalThis.reportError?.(error))
  }, { signal: lifetime })
}
