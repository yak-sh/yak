/** @jsxImportSource react */
// The web keybinding card and its global `?` door. While the card is open its
// capture listener owns every key, so canvas and mode handlers beneath it
// cannot act on a hidden surface.
import { useObserved } from '@yaks/ux'
import { signal } from '@preact/signals-core'
import { useEffect, useRef } from 'react'
import { capable, mode } from '../live.ts'
import { webKeys } from '../keybindings.ts'
import { block, Button } from '@yaks/ui'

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
  Box: 'section',
  Head: 'header',
  Title: 'h2',
  List: 'dl',
  Row: 'div',
  Keys: 'dt',
  About: 'dd',
})
let { Box, Head, Title, List, Row, Keys, About } = Frame

export let Keybindings = () => {
  let box = useRef<HTMLElement>(null)
  let opened = useObserved(keybindingsOpen)

  useEffect(() => {
    let key = (e: KeyboardEvent) => {
      if (e.key == 'Escape') return
      if (keybindingsOpen.value) {
        e.preventDefault()
        e.stopPropagation()
        keybindingKey(e.key, e.repeat)
        return
      }
      let typing = e.target instanceof HTMLElement &&
        e.target.matches('input, textarea, select, [contenteditable]')
      if (keybindingKey(e.key, e.repeat, typing)) e.preventDefault()
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [])

  useEffect(() => {
    if (opened) box.current?.focus()
  }, [opened])

  if (!opened) return null
  return (
    <Frame
      onMouseDown={(e: MouseEvent) =>
        e.target == e.currentTarget && (keybindingsOpen.value = false)}
      onPointerDown={(e: PointerEvent) => e.stopPropagation()}
    >
      <Box
        elRef={box}
        role='dialog'
        aria-modal='true'
        aria-labelledby='keybindings-title'
        onCancel={() => keybindingsOpen.value = false}
        tabIndex={-1}
      >
        <Head>
          <Title id='keybindings-title'>Keybindings</Title>
          <Button
            type='button'
            mod='quiet'
            aria-label='Close keybindings'
            onClick={() => keybindingsOpen.value = false}
          >
            ×
          </Button>
        </Head>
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
      </Box>
    </Frame>
  )
}
