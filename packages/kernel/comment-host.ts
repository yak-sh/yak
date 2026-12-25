// The doors comments need from whichever interface mounts them. The domain
// owns comment bundles; a host owns subscriptions, navigation and rendering.
import { filled, used } from '@yaks/fp/fills'
import type { Bundle } from '@yaks/graph'
import type { ReactNode } from 'react'

export type CommentHost = {
  get: (eid: string) => Bundle
  id: (b: Bundle) => string
  useRows: (query: string) => Bundle[]
  useModel: (eid: string) => string | undefined
  useRepo: (b: Bundle) => string | undefined
  usePage: (name: string, place: string) => {
    value?: Record<string, unknown>
    set: (value: Record<string, unknown>) => void
  }
  render: (b: Bundle, view: string) => ReactNode
  link: (b: Bundle) => Record<string, unknown>
  markdown: (text: string, repo?: string) => ReactNode
  pending: (b: Bundle) => boolean
  has: (comp: string) => boolean
  /** who is writing here, where the interface knows */
  me?: () => string | undefined
  modelName: (model?: string) => string | undefined
  when: (at?: string) => string
  timestamp: (at?: string) => string
  command: (line: string) => boolean
  hints: (line: string) => { name: string; args: string; about: string }[]
  /** keeps a file a box was given, answering its address; a box takes none
   * where the interface has no store for them */
  upload?: (file: File) => Promise<string>
}
let current: CommentHost | undefined
/** Bind the domain to an interface before mounting its views. */
export let configureComments = (host: CommentHost): void => {
  current = filled(host)
}
export let commentHost = (): CommentHost => {
  if (!current) throw new Error('Comments need an interface host')
  return used(current)
}
