/**
 * What a page says of a write in the feedback beside its own control: the
 * door's refusal, a plain fallback for a request that could not reach it, and
 * the words shown.
 *
 * @module
 */
import { WriteRefused, WriteUnknown } from '@yaks/client'
import { showError } from '@yaks/ui/ErrorNotice'

/** What a page says of a write the door refused, or `unreached` of one that
 * could not reach it; anything else is a failure, thrown on. */
export let refusal = (error: unknown, unreached: string): string => {
  if (error instanceof WriteRefused) return error.message
  if (error instanceof WriteUnknown) return unreached
  throw error
}

/** An action's expected refusal or a plain fallback for a failed request. */
export let actionFailure = (error: unknown, fallback: string): string => {
  if (error instanceof WriteRefused) return error.message
  if (!(error instanceof WriteUnknown)) globalThis.reportError?.(error)
  return fallback
}

/** Say what came of a write in its own action's feedback. */
export let tell = (
  scope: HTMLElement | null,
  words: string,
  refused = false,
): void => {
  let status = scope?.querySelector<HTMLElement>('[data-said]')
  if (status) status.textContent = refused ? '' : words
  showError(scope, refused ? words : '')
}
