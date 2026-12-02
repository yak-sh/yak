/**
 * A space's Selling and Billing pages in the browser (D-475 step 5). Each is
 * drawn from the space's rows (./payment-view.ts), and here it is drawn again
 * from the tab's page graph as they move: a plan bought or a seller's account
 * readied by the provider, a cap set in another tab, an app made, the month's
 * use read again. Its buttons write through the graph (./payment-rows.ts):
 * the cap joins the page's Save bar as `creditCap`, the invoice form writes
 * `invoiceAsk`, Disconnect writes `sellStop`, and a button that leaves for
 * the provider's page writes `leave`, whose answer says where to go.
 *
 * The view is `[data-view="payment"]`, saying what it draws for in
 * `data-payment-view` (`PaymentView`).
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import type { Client, Watch } from '@yaks/client'
import { mint } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { refusal, tell } from './account-browser.ts'
import { pageGraph } from './page-graph.ts'
import { SAVE_THROUGH, type SavingForm } from './page-parts.ts'
import {
  allowancesLine,
  billedLine,
  leaveTo,
  paymentWords,
  planLine,
  sellingLine,
} from './payment-rows.ts'
import {
  FUNDS_FROM,
  paymentOf,
  type PaymentView,
  paymentView,
} from './payment-view.ts'
import { type Interval, INTERVALS } from './price.ts'

/** The Selling and Billing views. */
export let VIEW = '[data-view="payment"]'

// The rows the page carried for its first paint stay as they are.
let KEPT = {
  leave: (n: Node) => (n as Element).localName == 'script',
  keeps: (el: Element, name: string) => name == 'open' && el.matches('details'),
}

/** The rows `root` is drawn from, once each is in. */
export type Held = {
  plan: Bundle[]
  selling: Bundle[]
  billed: Bundle[]
  allowances: Bundle[]
}

/** Draw `root` again from the rows its graph holds; nothing until the plan
 * is in. */
export let drawPayment = (
  root: HTMLElement,
  view: PaymentView,
  held: Held,
  period?: Interval,
): void => {
  let rows = paymentOf(Object.values(held).flat())
  if (!rows) return
  let next = root.cloneNode(false) as HTMLElement
  next.append(fragment(root.ownerDocument, paymentView(view, rows, period)))
  morph(root, next, KEPT)
}

// What a card says while its button waits, and of a refusal.
let say = (
  at: Element,
  view: PaymentView,
  words: string,
  refused = false,
) => {
  let notice = at.closest('.Bill')?.querySelector<HTMLElement>('.Bill_Say')
  if (!notice) return
  notice.className = 'Notice Bill_Say' +
    (refused ? ' Notice-negative' : words ? ' Loading' : '')
  if (!refused && words && view.loading) {
    notice.innerHTML = view.loading
    notice.append(Object.assign(at.ownerDocument.createElement('span'), {
      textContent: words,
    }))
  } else notice.textContent = words
}

/** Keep the payment view `root` drawn from `graph`, and write through it;
 * `go` follows the provider's page a button left for. The answer lets go of
 * it all. */
export let bindPayment = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  go: (url: string) => void = (url) => location.assign(url),
): () => void => {
  let view = JSON.parse(root.dataset.paymentView!) as PaymentView
  let space = view.space.eid
  let watches: Partial<Record<keyof Held, Watch>> & { plan: Watch } = {
    plan: graph.watch(planLine(space)),
    ...view.view == 'selling'
      ? {
        selling: graph.watch(sellingLine(space)),
      }
      : {
        billed: graph.watch(billedLine(space)),
        allowances: graph.watch(allowancesLine(space)),
      },
  }
  let all = Object.values(watches) as Watch[]
  let held = (): Held => ({
    plan: watches.plan.value,
    selling: watches.selling?.value ?? [],
    billed: watches.billed?.value ?? [],
    allowances: watches.allowances?.value ?? [],
  })
  let lost = 'The billing request failed. Try again?'
  let capped = async (body: FormData) => {
    try {
      await graph.mutate([{
        entity: { eid: mint() },
        creditCap: { space, cap: Number(body.get('cap')) },
      }])
    } catch (error) {
      throw new CallError(
        'arguments',
        refusal(
          error,
          'Your monthly cap could not be saved. The form still has the amount you entered.',
        ),
      )
    }
    return undefined
  }
  let period: Interval | undefined
  let draw = () => {
    drawPayment(root, view, held(), period)
    let cap = root.querySelector<SavingForm>('form[data-save="credit-cap"]')
    if (cap) cap[SAVE_THROUGH] = capped
  }
  let off = all.map((w) => w.subscribe(draw))
  let opening = false
  let leave = async (button: HTMLButtonElement) => {
    if (opening) return
    opening = true
    button.disabled = true
    say(button, view, 'One moment…')
    try {
      let to = await leaveTo(graph, space, button)
      if (to) return go(to)
      say(button, view, lost, true)
    } catch (error) {
      say(button, view, refusal(error, lost), true)
    }
    button.disabled = false
    opening = false
  }
  let change = async (button: HTMLButtonElement, act: Partial<Bundle>) => {
    button.disabled = true
    say(button, view, '')
    try {
      await graph.mutate([{ ...act, entity: { eid: mint() } }])
    } catch (error) {
      say(button, view, refusal(error, lost), true)
    }
    button.disabled = false
  }
  let click = async (e: Event) => {
    let target = e.target as Element
    let at = target.closest<HTMLElement>('[data-billing-period]')?.dataset
      .billingPeriod
    let selected = INTERVALS.find((per) => per == at)
    if (selected && !opening) {
      period = selected
      draw()
      return
    }
    let door = target.closest<HTMLButtonElement>('.Bill_Go')
    if (door) return await leave(door)
    let off = target.closest<HTMLButtonElement>('[data-sell-stop]')
    if (off) return await change(off, { sellStop: { space } })
    let withdraw = target.closest<HTMLButtonElement>('[data-donation-withdraw]')
    if (withdraw) {
      return await change(withdraw, {
        donationLoan: {
          space,
          borrower: withdraw.dataset.donationWithdraw!,
          withdraw: true,
        },
      })
    }
  }
  let submit = async (e: Event) => {
    let form = e.target as HTMLFormElement
    let grant = form.matches('[data-donation-loan]')
    if (!grant && !form.matches('[data-invoice]')) return
    e.preventDefault()
    let field = (name: string) =>
      form.querySelector<HTMLInputElement>(`[name=${name}]`)?.value.trim() ??
        ''
    let send = form.querySelector<HTMLButtonElement>('[type=submit]')
    if (grant && send) {
      return await change(send, {
        donationLoan: {
          space,
          borrower: field('borrower'),
          designation: field('designation'),
          withdraw: false,
        },
      })
    }
    if (send) send.disabled = true
    tell(form, '')
    try {
      await graph.mutate([{
        entity: { eid: mint() },
        invoiceAsk: {
          space,
          email: field('email'),
          name: field('name'),
        },
      }])
      tell(
        form,
        'The invoice reaches the address you gave within the hour. ' +
          'The Pro plan starts when it is paid.',
      )
    } catch (error) {
      tell(form, refusal(error, lost), true)
    }
    if (send) send.disabled = false
  }
  root.addEventListener('click', click)
  root.addEventListener('submit', submit)
  draw()
  return () => {
    root.removeEventListener('click', click)
    root.removeEventListener('submit', submit)
    for (let stop of off) stop()
    for (let w of all) w.close()
  }
}

/** Put Selling's donation funds in their place once they are read
 * (./payment-view.ts `fundsLater`); one that cannot be read says so, and is
 * reported. */
export let fill = (doc: Document, get: typeof fetch = fetch): Promise<void>[] =>
  [...doc.querySelectorAll<HTMLElement>(`[${FUNDS_FROM}]`)].map(
    async (slot) => {
      let from = slot.getAttribute(FUNDS_FROM)!
      slot.removeAttribute(FUNDS_FROM)
      let signal = leaving(doc)
      try {
        let answer = await get(from, { signal })
        if (!answer.ok) throw new Error(`${from} answered ${answer.status}`)
        let made = doc.createElement('template')
        made.innerHTML = await answer.text()
        slot.replaceWith(made.content)
      } catch (error) {
        if (signal.aborted) return
        slot.textContent =
          'Donation funds could not be read. Reload to try again.'
        reportError(error)
      }
    },
  )

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    fill(doc)
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.dataset.paymentView!) as PaymentView
      let stop = bindPayment(root, pageGraph([paymentWords], person))
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (typeof document != 'undefined') start()
