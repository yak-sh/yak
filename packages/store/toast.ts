/** Transient confirmations for static apps. @module */
import { type Clock, system } from '@yaks/fp'
import { fragment } from '@yaks/html/dom'
import { Toast } from '@yaks/ui/parts'
import { createElement as h } from 'react'

/** Add a confirmation to a mounted Toast region and remove it after reading time. */
export let toast = (
  region: HTMLElement,
  words: string,
  time: Clock = system,
): void => {
  let item = fragment(region.ownerDocument, h(Toast.Item, null, words))
    .firstElementChild!
  region.append(item)
  time.after(4000, () => item.remove())
}
