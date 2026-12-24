// A module runs once per address, even if the page asks for more than
// one chat. Draw a conversation at each script, with that tag's settings.
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { OperatorChat, type OperatorChatProps } from './operator-chat.ts'

let show = (panel: HTMLElement, props: OperatorChatProps) =>
  render(h(OperatorChat, props), panel)

export let embedChat = (
  doc: Document,
  src: string,
  css: string,
  mount = show,
) => {
  for (let tag of doc.querySelectorAll<HTMLScriptElement>('script[src]')) {
    if (tag.src != src) continue
    let { agent, share, instructions, placeholder } = tag.dataset
    let host = doc.createElement('yaks-chat')
    host.setAttribute('data-private', '')
    host.setAttribute('data-yak-preserve', '')
    let root = host.attachShadow({ mode: 'open' })
    let style = doc.createElement('style')
    style.textContent = css
    let panel = doc.createElement('div')
    panel.setAttribute('data-yak-kit', '')
    root.append(style, panel)
    tag.replaceWith(host)
    mount(panel, { agent, share, instructions, placeholder })
  }
}
