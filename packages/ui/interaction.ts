/** A visible result that arrives after the event's own frame. Works across
 * independently bundled page scripts through the document's event channel. */
export let RESULT = 'yak-interaction-result'

/** The attribute on a part of a page that moves by itself, an animation or a
 * duration counting up: its motion is no input's result (@yaks/timing) and
 * no change to keep the page again for (@yaks/web/keep). */
export let MOVES = 'data-kept-moves'

/** Other classes a part can be given before its first paint, which the kept
 * picture of a page (@yaks/web/picture) keeps the rules of even where the
 * classes are absent. */
export let CLASSES = 'data-kept-classes'

// Attributes that show or hide the part they are on.
let SHOWING = new Set(['hidden', 'inert', 'open'])

/** The element whose look a change alters: the one changed, or for a part
 * shown or hidden, the part around it, since showing even a part that moves
 * by itself is a change. */
export let changedAt = (r: MutationRecord): Element | null => {
  let at = r.target.nodeType == 1 ? r.target as Element : r.target.parentElement
  return at && r.type == 'attributes' && SHOWING.has(r.attributeName!)
    ? at.parentElement
    : at
}

/** Whether a change is only a part that moves by itself (`MOVES`) moving. */
export let moving = (r: MutationRecord): boolean =>
  !!changedAt(r)?.closest(`[${MOVES}]`)

export type Result = {
  /** Milliseconds spent waiting for a response, exclusive of drawing it. */
  drawn: (server?: number, ray?: string) => void
  /** The result will be drawn by the next document. */
  leaving: () => void
  /** A newer action took its place, or there will be no visible result. */
  cancel: () => void
}

export type ResultEvent = {
  input?: Event
  take: (result: Result) => void
}

/** Take responsibility for marking the result of an input, before awaiting
 * anything. With no observer, the page carries on without a measurement. */
export let result = (doc: Document, input?: Event): Result | undefined => {
  let view = doc.defaultView
  if (!view) return
  let held: Result | undefined
  doc.dispatchEvent(
    new view.CustomEvent<ResultEvent>(RESULT, {
      detail: { input, take: (next) => held = next },
    }),
  )
  return held
}

/** Handle a stalled loading state's retry in place. By default it reloads. */
export let retryLoading = (
  at: Element,
  retry: () => void,
  signal?: AbortSignal,
): void =>
  at.addEventListener('yak-loading-retry', (event) => {
    if (event.defaultPrevented || signal?.aborted) return
    event.preventDefault()
    retry()
  }, { signal })
