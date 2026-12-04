/**
 * @yaks/tui renders a Preact tree to a terminal. Preact draws into a fake DOM
 * (@yaks/dom); a backend turns that tree into what the screen shows. The
 * backend that ships is a hand-written ANSI painter which repaints only the
 * lines that changed, so a keystroke usually repaints a single line. Swap in
 * another backend without changing a single widget.
 *
 * ```ts
 * import { createElement as h } from 'react'
 * import { Frame, Scroll, Textarea, run } from '@yaks/tui'
 *
 * let App = () =>
 *   h(Frame, { sidebar: [{ title: 'Status', Render: () => h('div', null, 'ok') }] },
 *     h(Scroll, { id: 'log', grow: '1' }, h('div', null, 'hello')),
 *     h(Textarea, { onSubmit: (text: string) => console.log(text) }))
 *
 * if (import.meta.main) await run(App)
 * ```
 *
 * @module
 */

export {
  dispatch,
  doc,
  install,
  onNavigate,
  onPaint,
  place,
  TElement,
  TNode,
  touch,
  TText,
} from '@yaks/dom'
export { decode, feed, type Key, type Name } from './input.ts'
export {
  ansi,
  ansiBackend,
  type Backend,
  clip,
  clipboard,
  lay,
  type Line,
  type Metrics,
  printout,
  screenful,
  type Seg,
  wrap,
} from './paint.ts'
export { base } from './theme.ts'
export type { Sheet, Style } from '@yaks/ui/sheet'
export {
  clear,
  type Keys,
  measured,
  metrics,
  press,
  size,
  useKeys,
  useMetric,
} from './screen.ts'
export { quit, run, useHold } from './run.ts'
export { print } from './print.ts'
export { Scroll, scrolled, type View } from './Scroll.ts'
export { bol, type Edit, edit, eol, spot, Textarea } from './Textarea.ts'
export { Frame, type Panel } from './Frame.ts'
export {
  type Anchor,
  type VirtualItem,
  VirtualList,
  VirtualWindow,
} from './VirtualList.ts'

export { hit, type MouseEvent, routeMouse } from './mouse.ts'
export type { Input, Mouse } from './input.ts'

export {
  emptyVisual,
  useTextSurface,
  useVisualController,
  type VisualState,
} from './visual.ts'

export { Image, type ImageSource, showing } from './Image.ts'

export { useKeymap } from './keymap.ts'
export { pressFocused, pressTo } from './screen.ts'
export { beginVisual, copyText, visualKey } from './visual.ts'

export { terminalFocused } from './screen.ts'

export type { RenderedCursor, TextPoint } from './RenderedCursor.ts'
