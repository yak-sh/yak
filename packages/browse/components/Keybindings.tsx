/** @jsxImportSource react */
// The web keybinding card and its global `?` door.
import { useObserved } from '@yaks/ux'
import { signal } from '@preact/signals-core'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { capable, mode } from '../live.ts'
import { webKeys } from '../keybindings.ts'
import { block, Modal } from '@yaks/ui'
import { frontOverlay } from '@yaks/ui/overlays'

export let keybindingsOpen = signal(false)

export let keybindingKey = (
  key: string,
  repeat = false,
  typing = false,
) => {
  if (keybindingsOpen.value) {
    if (key != '?' && key != 'Escape') return false
    keybindingsOpen.value = false
    return true
  }
  if (mode.value != 'normal' || repeat || typing || key != '?') return false
  keybindingsOpen.value = true
  return true
}

let Frame = block('div', 'Keybindings', {
  List: 'dl',
  Row: 'div',
  Keys: 'dt',
  About: 'dd',
})
let { List, Row, Keys, About } = Frame
let close = () => keybindingsOpen.value = false

export let Keybindings = () => {
  let dialog = useRef<HTMLDialogElement>(null)
  let opened = useObserved(keybindingsOpen)

  useEffect(() => {
    let key = (e: KeyboardEvent) => {
      if (e.key != '?' || (!keybindingsOpen.value && frontOverlay(document))) {
        return
      }
      let typing = e.target instanceof HTMLElement &&
        e.target.matches('input, textarea, select, [contenteditable]')
      if (keybindingKey(e.key, e.repeat, typing)) e.preventDefault()
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [])

  useLayoutEffect(() => {
    let node = dialog.current
    if (!opened || !node) return
    node.showModal?.()
    return () => {
      if (node.open) node.close()
    }
  }, [opened])

  if (!opened) return null
  return (
    <Modal
      className='Keybindings'
      elRef={dialog}
      aria-labelledby='keybindings-title'
      onCancel={close}
      onClose={close}
      onMouseDown={(e: MouseEvent) => {
        if (e.target == e.currentTarget) close()
      }}
      onPointerDown={(e: PointerEvent) => e.stopPropagation()}
    >
      <Modal.Body className='Keybindings_Body'>
        <Modal.Head
          title='Keybindings'
          titleId='keybindings-title'
          close={{ onClick: close }}
        />
        <List>
          {webKeys.filter((b) => !b.plugin || capable(b.plugin)).map((
            binding,
          ) => (
            <Row key={binding.keys.join('-')}>
              <Keys>
                {binding.keys.flatMap((key, i) => [
                  i > 0 ? ' / ' : null,
                  <kbd key={key}>{key}</kbd>,
                ])}
              </Keys>
              <About>{binding.about}</About>
            </Row>
          ))}
        </List>
      </Modal.Body>
    </Modal>
  )
}
