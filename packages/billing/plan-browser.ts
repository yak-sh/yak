/**
 * A space's Billing page in the browser: drawn from the space's rows
 * (./plan-view.ts), and here drawn again from the tab's page graph as they
 * move: a plan bought, a cap set in another tab, the month's use read again.
 * Its buttons write through the graph (./plan-rows.ts): the cap joins the
 * page's Save bar as `overageCap` and the storage past the plan as
 * `filesExtra`, the invoice form writes `invoiceAsk`, and a button that leaves
 * for the provider's page writes `leave`, whose answer says where to go.
 *
 * The view is `[data-view="billing"]`, saying what it draws for in
 * `data-billing-view` (`BillingView`).
 *
 * @module
 */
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
import { leavePress, leaveWords } from '@yaks/connections/leave'
import type { Per } from '@yaks/host/payments'
import { PERIODS } from './plan-details.ts'
import { allowancesLine, billedLine, planLine, planWords } from './plan-rows.ts'
import { billingOf, type BillingView, billingView } from './plan-view.ts'

/** The Billing view. */
export let VIEW = '[data-view="billing"]'

// The rows the page carried for its first paint stay as they are.
let KEPT = {
  leave: (n: Node) =>
    (n as Element).localName == 'script' ||
    (n as Element).hasAttribute?.('data-error-notice'),
  keeps: (el: Element, name: string) => name == 'open' && el.matches('details'),
}

/** Draw `root` again from the rows its graph holds; nothing until the plan
 * is in. */
export let drawBilling = (
  root: HTMLElement,
  view: BillingView,
  held: Bundle[],
  period?: Per,
): void => {
  let rows = billingOf(held)
  if (!rows) return
  let next = root.cloneNode(false) as HTMLElement
  next.append(fragment(root.ownerDocument, billingView(view, rows, period)))
  morph(root, next, KEPT)
}

/** Keep the Billing view `root` drawn from `graph`, and write through it;
 * `go` follows the provider's page a button left for. The answer lets go of
 * it all. */
export let bindBilling = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  go: (url: string) => void = (url) => location.assign(url),
): () => void => {
  let view = JSON.parse(root.dataset.billingView!) as BillingView
  let space = view.space.eid
  let all: Watch[] = [planLine, billedLine, allowancesLine]
    .map((line) => graph.watch(line(space)))
  let leave = leavePress(
    graph,
    space,
    go,
    'We couldn’t open the payment provider’s page. Check Billing before trying again.',
  )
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
  let period: Per | undefined
  let draw = () => {
    drawBilling(root, view, all.flatMap((w) => w.value), period)
    showError(
      root.querySelector('[data-payment-status]'),
      all.some((w) => w.refused)
        ? 'Billing could not refresh. Reload the page to try again.'
        : '',
    )
    let cap = root.querySelector<SavingForm>('form[data-save="overage-cap"]')
    if (cap) cap[SAVE_THROUGH] = capped
    let more = root.querySelector<SavingForm>('form[data-save="files-extra"]')
    if (more) more[SAVE_THROUGH] = extended
  }
  let off = all.map((w) => w.subscribe(draw))
  let click = async (e: Event) => {
    let target = e.target as Element
    let at = target.closest<HTMLElement>('[data-billing-period]')?.dataset
      .billingPeriod
    let selected = PERIODS.find((per) => per == at)
    if (selected && !leave.opening()) {
      for (let scope of root.querySelectorAll('[data-action-feedback]')) {
        showError(scope)
      }
      period = selected
      return draw()
    }
    let door = target.closest<HTMLButtonElement>('.Bill_Go')
    if (door) await leave.press(door)
  }
  let submit = async (e: Event) => {
    let form = e.target as HTMLFormElement
    if (!form.matches('[data-invoice]')) return
    e.preventDefault()
    let field = (name: string) =>
      form.querySelector<HTMLInputElement>(`[name=${name}]`)?.value.trim() ??
        ''
    let send = form.querySelector<HTMLButtonElement>('[type=submit]')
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
  draw()
  return () => {
    root.removeEventListener('click', click)
    root.removeEventListener('submit', submit)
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
      let { person } = JSON.parse(root.dataset.billingView!) as BillingView
      let stop = bindBilling(root, pageGraph([planWords, leaveWords], person))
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
