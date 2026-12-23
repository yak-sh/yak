/**
 * `@yaks/host/report`: what a failure is reported with. A host lends its
 * plugins `report` (`Host.report`) and names no reporter, so the shape is the
 * host's own; @yaks/tracker/report captures and sends what it describes.
 *
 * @module
 */
import type { Actor, Bundle } from '@yaks/graph'

/** How bad a failure is. */
export type Level = 'fatal' | 'error' | 'warning'

/** One thing that happened before a failure. */
export type Crumb = { at: string; category: string; message: string }

/** Where a reported failure's rows go. */
export type Sink = (rows: Bundle[]) => void | Promise<void>
/** What a report says of the work that failed. */
export type Context = {
  sink: Sink
  actor?: Actor
  eid?: string
  at?: string
  /** start of the observation window when a failure was measured over time */
  windowStart?: string
  level?: Level
  /** The bug this files under; defaults to the error's explicit `fault`,
   * its direct cause's `fault`, or a key from kind, message and top frame. */
  fault?: string
  commit?: string
  version?: number
  environment?: 'production' | 'staging'
  tags?: Record<string, unknown>
  during?: {
    entity?: string
    kind?: string
    app?: string
    space?: string
    session?: string
    process?: string
    request?: string
  }
  mechanism?:
    | 'catch'
    | 'wrapper'
    | 'onerror'
    | 'onunhandledrejection'
    | 'console'
    | 'loading'
  breadcrumbs?: Crumb[]
  request?: Bundle
  fallback?: Sink
}
