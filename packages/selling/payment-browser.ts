/**
 * A space's Selling and Billing pages in the browser (D-475 step 5). Each is
 * drawn from the space's rows (./payment-view.ts), and here it is drawn again
 * from the tab's page graph as they move: a plan bought or a seller's account
 * readied by the provider, a cap set in another tab, an app made, the month's
 * use read again. Its buttons write through the graph (./payment-rows.ts):
 * the cap joins the page's Save bar as `overageCap` and the storage past the
 * plan as `filesExtra`, the invoice form writes
 * `invoiceAsk`, Disconnect writes `sellStop`, and a button that leaves for
 * the provider's page writes `leave`, whose answer says where to go.
 *
 * The view is `[data-view="payment"]`, saying what it draws for in
 * `data-payment-view` (`PaymentView`).
 *
 * @module
 */
import { caught } from '@yaks/client/caught'
import { inPage } from '@yaks/ui/in-page'
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import type { Client, Watch } from '@yaks/client'
import { mint } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { showError } from '@yaks/ui/ErrorNotice'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { actionFailure, tell } from '@yaks/dashboard/page-feedback'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { SAVE_THROUGH, type SavingForm } from '@yaks/dashboard/page-parts'
import {
  allowancesLine,
  billedLine,
  paymentWords,
  planLine,
  sellingLine,
} from './payment-rows.ts'
import { leaveTo, leaveWords } from '@yaks/connections/leave'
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
  leave: (n: Node) =>
    (n as Element).localName == 'script' ||
    (n as Element).hasAttribute?.('data-error-notice'),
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
  let lost = view.view == 'selling'
    ? 'We couldn’t confirm your account change. Reload Selling to check its status before trying again.'
    : 'We couldn’t open the payment provider’s page. Check Billing before trying again.'
  let capped = async (body: FormData) => {
    try {
      await graph.mutate([{
        entity: { eid: mint() },
        overageCap: { space, cap: Number(body.get('cap')) },
      }])
    } catch (error) {
      throw new CallError(
        'arguments',
        actionFailure(
          error,
          'The monthly cap could not be saved. Try again.',
        ),
      )
    }
    return undefined
  }
  let extended = async (body: FormData) => {
    try {
      await graph.mutate([{
        entity: { eid: mint() },
        filesExtra: { space, gb: Number(body.get('gb')) },
      }])
    } catch (error) {
      throw new CallError(
        'arguments',
        actionFailure(
          error,
          'The storage could not be saved. Try again.',
        ),
      )
    }
    return undefined
  }
  let period: Interval | undefined
  let draw = () => {
    drawPayment(root, view, held(), period)
    showError(
      root.querySelector('[data-payment-status]'),
      all.some((w) => w.refused)
        ? `${
          view.view == 'selling' ? 'Selling' : 'Billing'
        } could not refresh. Reload the page to try again.`
        : '',
    )
    let cap = root.querySelector<SavingForm>('form[data-save="overage-cap"]')
    if (cap) cap[SAVE_THROUGH] = capped
    let more = root.querySelector<SavingForm>('form[data-save="files-extra"]')
    if (more) more[SAVE_THROUGH] = extended
  }
  let off = all.map((w) => w.subscribe(draw))
  let opening = false
  let leave = async (button: HTMLButtonElement) => {
    if (opening) return
    opening = true
    let scope = button.closest<HTMLElement>('[data-action-feedback]')
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    tell(scope, '')
    try {
      let to = await leaveTo(graph, space, button)
      if (to) return go(to)
      tell(scope, lost, true)
    } catch (error) {
      tell(scope, actionFailure(error, lost), true)
    }
    button.disabled = false
    button.removeAttribute('aria-busy')
    opening = false
  }
  let change = async (button: HTMLButtonElement, act: Partial<Bundle>) => {
    let scope = button.closest<HTMLElement>('[data-action-feedback], form')
    button.disabled = true
    tell(scope, '')
    let done = true
    try {
      await graph.mutate([{ ...act, entity: { eid: mint() } }])
    } catch (error) {
      tell(scope, actionFailure(error, lost), true)
      done = false
    }
    button.disabled = false
    return done
  }
  // A space picked to take donations names the fund after itself, unless
  // the person wrote a designation of their own.
  let picked = (e: Event) => {
    let pick = e.target as HTMLSelectElement
    let form = pick.closest<HTMLFormElement>('[data-donation-loan]')
    if (!form || pick.name != 'borrower') return
    let fund = form.querySelector<HTMLInputElement>('[name=designation]')
    if (!fund || fund.value.trim() && fund.value != fund.dataset.filled) return
    let chosen = [...pick.querySelectorAll('option')]
      .find((o) => o.value == pick.value)
    fund.value = fund.dataset.filled = chosen?.dataset.title ?? ''
  }
  let click = async (e: Event) => {
    let target = e.target as Element
    let at = target.closest<HTMLElement>('[data-billing-period]')?.dataset
      .billingPeriod
    let selected = INTERVALS.find((per) => per == at)
    if (selected && !opening) {
      for (let scope of root.querySelectorAll('[data-action-feedback]')) {
        showError(scope)
      }
      period = selected
      draw()
      return
    }
    let door = target.closest<HTMLButtonElement>('.Bill_Go')
    if (door) return await leave(door)
    let off = target.closest<HTMLButtonElement>('[data-sell-stop]')
    if (off) return await change(off, { sellStop: { space } })
    let withdraw = target.closest<HTMLButtonElement>(
      '[data-donation-withdraw]',
    )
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
      let shared = await change(send, {
        donationLoan: {
          space,
          borrower: field('borrower'),
          designation: field('designation'),
          withdraw: false,
        },
      })
      let fund = form.querySelector<HTMLInputElement>('[name=designation]')
      if (shared && fund) fund.value = fund.dataset.filled = ''
      return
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
        'We saved your invoice request. Billing will show when it’s ready to pay.',
      )
    } catch (error) {
      tell(
        form,
        actionFailure(
          error,
          'We couldn’t confirm your invoice request. Check Billing before sending another request.',
        ),
        true,
      )
    }
    if (send) send.disabled = false
  }
  root.addEventListener('click', click)
  root.addEventListener('submit', submit)
  root.addEventListener('change', picked)
  draw()
  return () => {
    root.removeEventListener('click', click)
    root.removeEventListener('submit', submit)
    root.removeEventListener('change', picked)
    for (let stop of off) stop()
    for (let w of all) w.close()
  }
}

/** Put Selling's donation funds in their place once they are read
 * (./payment-view.ts `fundsLater`); one that cannot be read says so, and is
 * reported. */
export let fill = (
  doc: Document,
  get: typeof fetch = fetch,
  report: typeof caught = caught,
): Promise<void>[] =>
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
        slot.querySelector('.Loading')?.remove()
        showError(
          slot,
          'Donation funds could not load. Reload the page to try again.',
        )
        report(error, 'read donation funds')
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
      let stop = bindPayment(
        root,
        pageGraph([paymentWords, leaveWords], person),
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
