/** Signing in with a code, as one form of two steps: an email address or a
 * mobile number, then the six-digit code sent to it. Controlled by
 * `SignIn{address, code, asked, sending, said, done}` and emitting the same
 * bundle; the door that sends and spends the code is supplied.
 * @module */
import { createElement as h, type JSX, useRef } from 'react'
import { caught } from '@yaks/client/caught'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Button, Field, Form, Notice } from '@yaks/ui/parts'

/** Page state: what was typed, and how far the sign-in has got. */
export type SignInState = {
  address?: string
  code?: string
  /** a code was sent to the address */
  asked?: boolean
  sending?: boolean
  /** why the last step was refused */
  said?: string | null
  /** signed in */
  done?: boolean
}

/** The sign-in a form calls. Each step answers why it was refused, or nothing
 * once it is done. */
export type SignInDoor = {
  ask: (address: string) => Promise<string | undefined>
  spend: (address: string, code: string) => Promise<string | undefined>
}

export type SignInProps = {
  e: Bundle
  onChange: (b: Bundle) => void
  door: SignInDoor
  /** whether a mobile number is taken as an address */
  texts?: boolean
  /** called once the person is signed in */
  onDone?: () => void
}

/** Stable page state identity for a sign-in its owner names. */
export let signInAt = (owner: string): string => derivedEid(`SignIn|${owner}`)
export let signInOf = (e?: Bundle): SignInState =>
  (e?.SignIn as SignInState | undefined) ?? {}

let UNREACHED = 'Sign-in could not be reached. Try again.'

/** An address, then its code, in the place the form is drawn. */
export let SignIn = (
  { e, onChange, door, texts, onDone }: SignInProps,
): JSX.Element => {
  let state = signInOf(e)
  let latest = useRef(state)
  let prior = useRef(e)
  if (e !== prior.current) latest.current = state
  prior.current = e
  let emit = (change: SignInState) => {
    latest.current = { ...latest.current, ...change }
    onChange({ entity: e.entity, SignIn: latest.current })
  }
  let run = async (
    step: () => Promise<string | undefined>,
    then: SignInState,
    after?: () => void,
  ) => {
    if (latest.current.sending) return
    emit({ sending: true, said: null })
    let said: string | undefined
    try {
      said = await step()
    } catch (error) {
      caught(error, 'signing in')
      said = UNREACHED
    }
    emit(said ? { sending: false, said } : { sending: false, ...then })
    if (!said) after?.()
  }
  let id = (name: string) => `sign-in-${e.entity.eid}-${name}`
  let address = (state.address ?? '').trim()
  let ask = () => run(() => door.ask(address), { asked: true, code: '' })
  let why = state.said
    ? h(Notice, { key: 'why', mod: 'negative', role: 'alert' }, state.said)
    : null
  if (state.done) {
    return h(Notice, { role: 'status' }, 'You are signed in.')
  }
  if (!state.asked) {
    return h(
      Form,
      {
        'data-private': '',
        onSubmit: (event: Event) => {
          event.preventDefault()
          if (address) void ask()
        },
      },
      why,
      h(
        Form.Field,
        null,
        h(
          Form.Label,
          { htmlFor: id('address') },
          texts ? 'Email or mobile number' : 'Email',
        ),
        h(
          Form.Line,
          null,
          h(Field, {
            id: id('address'),
            name: 'address',
            required: true,
            value: state.address ?? '',
            disabled: state.sending,
            placeholder: 'you@example.com',
            ...texts
              ? {
                type: 'text',
                autoComplete: 'username',
                autoCapitalize: 'off',
                spellCheck: 'false',
              }
              : { type: 'email', autoComplete: 'email' },
            onInput: (event: Event) =>
              emit({ address: (event.target as HTMLInputElement).value }),
          }),
          h(
            Button,
            { type: 'submit', mod: 'go', disabled: state.sending },
            'Send me a code',
          ),
        ),
      ),
    )
  }
  return h(
    Form,
    {
      'data-private': '',
      onSubmit: (event: Event) => {
        event.preventDefault()
        let code = (latest.current.code ?? '').trim()
        if (!code) return
        void run(
          () => door.spend(address, code),
          { done: true, code: '' },
          onDone,
        )
      },
    },
    h(
      'p',
      null,
      `Check ${address} for a six-digit code. Delivery can take a moment. ` +
        'The code is valid for ten minutes.',
    ),
    why,
    h(
      Form.Field,
      null,
      h(Form.Label, { htmlFor: id('code') }, 'Your six-digit code'),
      h(
        Form.Line,
        null,
        h(Field, {
          id: id('code'),
          name: 'code',
          inputMode: 'numeric',
          pattern: '[0-9]{6}',
          maxLength: 6,
          required: true,
          autoComplete: 'one-time-code',
          placeholder: '6 digits',
          value: state.code ?? '',
          disabled: state.sending,
          onInput: (event: Event) =>
            emit({ code: (event.target as HTMLInputElement).value }),
        }),
        h(
          Button,
          { type: 'submit', mod: 'go', disabled: state.sending },
          'Sign in',
        ),
      ),
    ),
    h(
      Form.Actions,
      null,
      h(
        Button,
        { type: 'button', disabled: state.sending, onClick: () => void ask() },
        'Send a new code',
      ),
      h(
        Button,
        {
          type: 'button',
          disabled: state.sending,
          onClick: () => emit({ asked: false, code: '', said: null }),
        },
        'Use another address',
      ),
    ),
  )
}
