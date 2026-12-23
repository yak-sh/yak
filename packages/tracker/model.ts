// Tracker records are ordinary graph bundles; the helpers read that boundary.

import type { Bundle, Comp, Graph } from '@yaks/graph'

/** The part of a graph the tracker's handlers read and write through: a
 * bug's grouping, its frames and its letters. */
export type Desk = Pick<Graph, 'vocab' | 'get' | 'read' | 'apply'>
export type Level = 'fatal' | 'error' | 'warning'
/** A mark a fixer or a resolution puts on a bug. */
export type Mark = 'taken' | 'resolved' | 'archived' | 'fix_attempt'
export type Frame = {
  file: string
  line?: number
  column?: number
  function?: string
  app?: boolean
  module?: string
  symbol?: string
  /** where a bundle's frame was built from: `path:line:column` at the
   * occurrence's commit (./bundled.ts) */
  source?: string
}
export type Crumb = { at: string; category: string; message: string }
export let comp = (row: Bundle | undefined, name: string): Comp =>
  row?.[name] && typeof row[name] == 'object' ? row[name] as Comp : {}
export let str = (value: unknown): string => value == null ? '' : String(value)
export let title = (row: Bundle): string => {
  let x = comp(row, 'exception')
  return x.type ? `${x.type}: ${str(x.value)}` : str(comp(row, 'error').message)
}
