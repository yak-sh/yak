// The sign-in form as a part of a reply (@yaks/ux `Part`): the unstored
// bundle `SignIn{address, code}` drawn with @yaks/ux `SignIn`, calling the
// sign-in door (./signin-door.ts) on the page's own origin. `POST /login`
// sends the code and `POST /login/code` spends it; asked for JSON, each
// answers `{error: {message}}` when it refuses.
import { createElement as h } from 'react'
import type { Bundle } from '@yaks/graph'
import { parse } from '@yaks/query/core'
import type { HostRegistry } from '@yaks/react'
import { SignIn, type SignInDoor, useHost } from '@yaks/ux'
import { uxDoc } from '@yaks/ux/vocab'

let REFUSED = 'Sign-in could not be completed. Try again.'

/** The sign-in door at `origin`, as a form calls it. */
export let door = (origin = ''): SignInDoor => {
  let post = async (path: string, fields: Record<string, string>) => {
    let answer = await fetch(origin + path, {
      method: 'POST',
      body: new URLSearchParams(fields),
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
    })
    if (answer.ok) return undefined
    let said = await answer.json().catch(() => null) as
      | { error?: { message?: string } }
      | null
    return said?.error?.message ?? REFUSED
  }
  return {
    ask: (address) => post('/login', { address }),
    spend: (address, code) => post('/login/code', { address, code }),
  }
}

let here = door()

let Render = ({ e }: { e: Bundle }) => {
  let { write } = useHost()
  return h(SignIn, {
    e,
    door: here,
    texts: true,
    onChange: write,
    onDone: () => write({ entity: e.entity, SignedIn: {} }),
  })
}

/** `Part` for the unstored `SignIn`. */
export let views: HostRegistry = {
  renderers: [{
    view: 'Part',
    match: parse('.SignIn'),
    description:
      'A sign-in form: an email address or mobile number, then the code sent to it. Signing in keeps the conversation and what it built.',
    schema: uxDoc.$defs?.SignIn,
    Render,
  }],
} as unknown as HostRegistry
