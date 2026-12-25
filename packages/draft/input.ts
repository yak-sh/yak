// The interface's drafts and the boxes that type into them. A host supplies
// its watch/write doors, identity and storage; no draft knows its app.
import { signal } from '@preact/signals-core'
import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react'
import { filled, used } from '@yaks/fp/fills'
import type { Bundle } from '@yaks/graph'
import { type Client, desk, type Drafts, type Stash } from './desk.ts'

export type DraftHost = {
  client: Client
  by: () => string | undefined
  people: () => Promise<Bundle[]>
  stash: () => Stash | undefined
}
let host: DraftHost | undefined
let only = signal<string | undefined>()
let bound: ReturnType<typeof desk> | undefined
/** Bind once before the interface reads or types a draft. */
export let configureDrafts = (value: DraftHost): void => {
  host = filled(value)
  bound = undefined
  only.value = undefined
}
/** A terminal without a client identity may type as the graph's lone person. */
export let lone = (): Promise<void> =>
  used(host)!.people().then((people) => {
    only.value = people.length == 1 ? people[0].entity.eid : undefined
  }).catch(() => {})
export let currentPerson = (): string | undefined =>
  used(host)!.by() ?? only.value
let desked = () => (
  used(host),
    bound ??= desk(host!.client, {
      by: () => host!.by() ?? only.value,
      stash: host!.stash(),
      report: (err) => console.warn('drafts:', err),
    })
)
/** The person's drafts, keyed by where they type. */
export let drafts: Drafts = {
  has: (place) => desked().has(place),
  places: () => desked().places(),
  text: (place) => desked().text(place),
  type: (place, text) => desked().type(place, text),
  spend: (...args) => desked().spend(...args),
  restore: (place, text, over) => desked().restore(place, text, over),
  follow: (fn) => desked().follow(fn),
}

type Box = HTMLInputElement | HTMLTextAreaElement
/** Mirror the durable draft into an uncontrolled Field; sending spends it
 * atomically with the bundles its words became. */
export let useDraft = (
  key: string,
  ref: { current: Box | null },
  seed?: (v: string) => void,
): {
  text: string
  sync: (el: Box) => void
  spend: (also?: Bundle[]) => void | false | 0 | Promise<boolean>
} => {
  let read = useCallback(() => key ? drafts.text(key) : '', [key])
  let subscribe = useCallback((changed: () => void) =>
    drafts.follow(() => {
      read()
      changed()
    }), [read])
  let useSnapshot: (
    subscribe: (changed: () => void) => () => void,
    read: () => string,
    server: () => string,
  ) => string = useSyncExternalStore
  let text = useSnapshot(subscribe, read, read)
  useLayoutEffect(() => {
    let el = ref.current
    if (!el || el.value == text) return
    let at = Math.min(el.selectionStart ?? text.length, text.length)
    el.value = text
    if (el.ownerDocument.activeElement == el) el.setSelectionRange(at, at)
    seed?.(text)
  }, [text])
  return {
    text,
    sync: (el: Box) => {
      if (!key) return
      drafts.type(key, el.value)
      seed?.(el.value)
    },
    spend: (also?: Bundle[]) =>
      key
        ? drafts.spend(key, also)
        : also?.length && void host!.client.mutate(also),
  }
}
