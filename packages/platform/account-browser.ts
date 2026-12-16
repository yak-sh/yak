/**
 * The person's account saved through the tab's page graph: the Save bar of a
 * page drawn from their `account` row (./account-rows.ts), Profile's or
 * Friends', writes that row with what its form holds, and the page shows it
 * at once. What the door refuses, or a save that could not reach it, the bar
 * says, keeping what was typed.
 *
 * @module
 */
import { type Client, WriteRefused, WriteUnknown } from '@yaks/client'
import { CallError } from '@yaks/tools/errors'
import { showError } from '@yaks/ui/ErrorNotice'
import {
  type Account,
  accountEid,
  accountOf,
  type AccountWrite,
} from './account-rows.ts'
import { SAVE_THROUGH, type SavingForm } from './page-parts.ts'

/** What a page says of a write the door refused, or `unreached` of one that
 * could not reach it; anything else is a failure, thrown on. */
export let refusal = (error: unknown, unreached: string): string => {
  if (error instanceof WriteRefused) return error.message
  if (error instanceof WriteUnknown) return unreached
  throw error
}

/** What a settings form holding `body` makes of `account`; a blank name
 * leaves the saved one. */
export let accountFrom = (account: Account, body: FormData): AccountWrite => ({
  name: account.name,
  email: account.email,
  hidden: account.hidden,
  // A blank name field keeps the saved name: it is a field drawn before the
  // name arrived, or emptied, never a name chosen.
  ...String(body.get('name') ?? '').trim()
    ? { name: String(body.get('name')) }
    : {},
  ...body.has('presence') ? { hidden: body.get('presence') == 'hidden' } : {},
  ...body.has('skin') && body.get('skin') != account.skin
    ? { skin: String(body.get('skin')) }
    : {},
  ...body.has('first') ? { first: String(body.get('first')) } : {},
})

/** Save each settings form in `root` through `graph` as `person`'s account,
 * whose row `rows` reads. Called again after each redraw, since a redraw may
 * bring a form. */
export let savesAccount = (
  root: HTMLElement,
  graph: Pick<Client, 'mutate'>,
  person: string,
  rows: () => Parameters<typeof accountOf>[0],
): void => {
  for (let form of root.querySelectorAll<SavingForm>('form[data-save]')) {
    form[SAVE_THROUGH] = async (body) => {
      let account = accountOf(rows())
      if (!account) {
        throw new CallError('arguments', 'Your account is still loading.')
      }
      try {
        await graph.mutate([{
          entity: { eid: accountEid(person) },
          account: accountFrom(account, body),
        }])
      } catch (error) {
        throw new CallError(
          'arguments',
          refusal(
            error,
            'Account settings could not be saved. The form still has your changes. Try again.',
          ),
        )
      }
      return undefined
    }
  }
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
