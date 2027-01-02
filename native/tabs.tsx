// The shell's tabs: the kit's `Tabs`, each tab an icon and a word, painted by
// @yaks/native on a tree of their own, so a tab picked repaints nothing else.
// kit.tsx draws the part as iOS's tab bar, in Liquid Glass where the phone
// has it.
import { useEffect, useRef, useState } from 'react'
import { h } from 'preact'
import { useEffect as useSoon, useState as useHeld } from 'preact/hooks'
import type { IconNode } from 'lucide'
import { mount, type Node, partIn } from '@yaks/native/paint'
import { Icon, Tabs } from '@yaks/ui/parts'
import { Draw, useDrawing } from './kit.tsx'
import { report } from './report.ts'

/** A tab: what picking it answers, its word, its icon, and how many things wait
 * behind it. */
export type TabOf<T extends string> = readonly [T, string, IconNode, number?]

type Shown<T extends string> = {
  tabs: readonly TabOf<T>[]
  on: T
  pick: (tab: T) => void
}

// What the row draws, told again each time the shell's side of it moves.
let telling = <T extends string>(first: Shown<T>) => {
  let heard = new Set<() => void>()
  return {
    now: first,
    /** what a press calls: the newest `pick` the shell gave */
    pick: first.pick,
    tell(next: Shown<T>) {
      this.now = next
      for (let f of heard) f()
    },
    on: (f: () => void) => (heard.add(f), () => void heard.delete(f)),
  }
}

let Row = ({ held }: { held: ReturnType<typeof telling<string>> }) => {
  let [, again] = useHeld(0)
  useSoon(() => held.on(() => again((n) => n + 1)), [])
  let { tabs, on } = held.now
  return h(
    Tabs as never,
    { mod: 'row' } as never,
    tabs.map(([tab, label, icon, count]) =>
      h(
        Tabs.Tab as never,
        {
          key: tab,
          type: 'button',
          mod: tab == on && 'on',
          onClick: () => held.pick(tab),
        } as never,
        h(Icon as never, { of: icon } as never),
        label,
        count
          ? h(Tabs.Badge as never, {} as never, count > 99 ? '99+' : `${count}`)
          : null,
      )
    ),
  )
}

/** The tabs under a page, `on` the one shown. */
export let TabBar = <T extends string>(shown: Shown<T>) => {
  let { drawing, mounted } = useDrawing()
  let held = useRef<ReturnType<typeof telling<string>> | null>(null)
  held.current ??= telling(shown as unknown as Shown<string>)
  let words = shown.tabs.map(([t, label, , n]) => `${t}:${label}:${n}`).join()
  useEffect(
    () => held.current!.tell(shown as unknown as Shown<string>),
    [shown.on, words],
  )
  held.current.pick = shown.pick as (tab: string) => void
  let [node, setNode] = useState<Node | null>(null)
  useEffect(() =>
    mounted.current = mount(
      h(Row, { held: held.current! }),
      drawing,
      (painted) => setNode(partIn(painted, 'Tabs') ?? null),
      { fell: report },
    ), [])
  return node ? <Draw node={node} /> : null
}
