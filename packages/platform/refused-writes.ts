import { overlays } from '@yaks/ui/overlays'
import { bindModal } from '@yaks/ui/modal-browser'
import type { appClient } from './app-client.ts'
import type { Bundle, Comp } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import { stringify } from '@yaks/vocab/wire'

type Outbox = ReturnType<typeof appClient>['outbox']
type Write = ReturnType<Outbox['pending']>[number]

let field = (
  form: HTMLFormElement,
  name: string,
  value: unknown,
  reason: string | undefined,
  update: (value: unknown) => void,
) => {
  let doc = form.ownerDocument
  let label = doc.createElement('label')
  label.textContent = name
  label.style.display = 'block'
  let input = doc.createElement('textarea')
  input.value = typeof value === 'string' ? value : stringify(value)
  label.append(input)
  if (reason) {
    let message = doc.createElement('span')
    message.setAttribute('role', 'status')
    message.textContent = reason
    label.append(message)
  }
  form.append(label)
  return () =>
    update(typeof value === 'string' ? input.value : JSON.parse(input.value))
}

let correction = (form: HTMLFormElement, entry: Write) => {
  let bundles = structuredClone(entry.sent.entities)
  let refusal = entry.refusal
  let changes: (() => void)[] = []
  for (let b of bundles) {
    let title = form.ownerDocument.createElement('p')
    title.textContent = b.entity?.eid ?? 'New record'
    form.append(title)
    for (let [name, comp] of comps(b)) {
      let reason = (!refusal?.eid || refusal.eid === b.entity?.eid) &&
          refusal?.comp === name
        ? refusal.message
        : undefined
      if (comp == null || !Object.keys(comp).length) {
        changes.push(
          field(form, name, comp, reason, (v) => b[name] = v as Comp),
        )
        continue
      }
      for (let [prop, value] of Object.entries(comp)) {
        changes.push(field(
          form,
          name + '.' + prop,
          value,
          !refusal?.prop || refusal.prop === prop ? reason : undefined,
          (v) => comp[prop] = v,
        ))
      }
    }
  }
  return () => {
    for (let change of changes) change()
    if (
      refusal?.eid && refusal.comp && refusal.prop && refusal.was !== undefined
    ) {
      let row = bundles.find((b) => b.entity?.eid === refusal.eid)
      if (row?.$was?.[refusal.comp] && refusal.prop in row.$was[refusal.comp]) {
        row.$was[refusal.comp][refusal.prop] = refusal.was
      }
    }
    return bundles
  }
}

/** Open the fields retained on a refused write so they can be corrected. */
export let review = (
  doc: Document,
  outbox: Pick<Outbox, 'pending' | 'forget'>,
  apply: (bundles: Bundle[]) => Promise<unknown>,
): { open: () => void; close: () => void } => {
  let dialog = doc.createElement('dialog')
  overlays(doc)
  dialog.setAttribute('aria-label', 'Unsaved changes')
  let title = doc.createElement('h2')
  title.textContent = 'Unsaved changes'
  let main = bindModal(dialog, title)
  let forms = new Map<string, HTMLFormElement>()
  let action = (text: string, run: () => void) => {
    let button = doc.createElement('button')
    button.type = 'button'
    button.textContent = text
    button.onclick = run
    return button
  }
  let open = () => {
    let entries = outbox.pending().filter((entry) => entry.state === 'refused')
    let keys = new Set(entries.map((entry) => entry.key))
    for (let [key, form] of forms) {
      if (keys.has(key)) continue
      form.remove()
      forms.delete(key)
    }
    for (let entry of entries) {
      if (forms.has(entry.key)) continue
      let form = doc.createElement('form')
      let reason = doc.createElement('p')
      reason.setAttribute('role', 'status')
      reason.textContent = entry.refusal?.message ??
        'The store refused this write.'
      form.append(reason)
      let read = correction(form, entry)
      let send = action('Save correction', () => {
        let save = async () => {
          let bundles = read()
          send.disabled = true
          reason.textContent = 'Syncing correction'
          await apply(bundles)
          await outbox.forget(entry.key)
          form.remove()
          forms.delete(entry.key)
        }
        void save().catch((error) => {
          send.disabled = false
          reason.textContent = error.message
        })
      })
      form.onsubmit = (e) => {
        e.preventDefault()
        send.click()
      }
      form.append(send)
      main.append(form)
      forms.set(entry.key, form)
    }
    if (dialog.open) return
    dialog.showModal()
    main.querySelector('textarea')?.focus()
  }
  doc.body.append(dialog)
  return {
    open,
    close: () => {
      if (dialog.open) dialog.close()
      dialog.remove()
    },
  }
}
