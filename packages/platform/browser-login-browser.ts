import { MANAGED_BROWSER } from './managed-browser-wire.ts'

type Login = {
  agents: { id: string; label: string }[]
  id?: string
  agent?: string
  remember?: boolean
  needed?: boolean
}

export let bindBrowserLogin = (root: HTMLElement): () => void => {
  let form = root.querySelector('form')!
  let select = form.querySelector('select')!
  let button = form.querySelector<HTMLButtonElement>('button[type=submit]')!
  let session = root.querySelector<HTMLElement>('[data-browser-login-actions]')!
  let status = root.querySelector<HTMLElement>('[data-browser-login-status]')!
  let gone = new AbortController()
  let connection = root.dataset.browserConnection
  let params = new URLSearchParams({ space: root.dataset.browserLogin! })
  if (connection) params.set('connection', connection)
  let path = MANAGED_BROWSER + '?' + params
  let options = { signal: gone.signal, cache: 'no-store' as const }

  let read = async () => {
    let reply = await fetch(path, options)
    if (!reply.ok) throw new Error('Browser sign-in is unavailable.')
    let login = await reply.json() as Login
    let doc = root.ownerDocument
    select.replaceChildren(...login.agents.map((agent) => {
      let option = doc.createElement('option')
      option.value = agent.id
      option.textContent = agent.label
      option.selected = agent.id == login.agent
      return option
    }))
    select.disabled = button.disabled = !login.agents.length || !!login.needed
    session.hidden = !login.id
    let remembered = form.querySelector<HTMLInputElement>('[name=remember]')!
    remembered.checked = !!login.remember
    status.textContent = login.needed
      ? 'Save the sign-in details first.'
      : login.id
      ? 'Browser access granted.'
      : login.agents.length
      ? ''
      : 'Connect an agent first.'
  }

  let failed = (error: unknown) => {
    if (!gone.signal.aborted) {
      status.textContent = error instanceof Error
        ? error.message
        : 'Browser sign-in is unavailable.'
    }
  }
  let write = async (body: Record<string, unknown>) => {
    button.disabled = true
    try {
      let reply = await fetch(path, {
        ...options,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!reply.ok) {
        let { error } = await reply.json().catch(() => ({}))
        throw new Error(
          typeof error == 'string'
            ? error
            : 'The browser connection could not be saved.',
        )
      }
      if (body.op == 'save') form.reset()
      await read()
      if (body.op == 'forget') status.textContent = 'Saved sign-in removed.'
      if (body.op == 'revoke') status.textContent = 'Browser access revoked.'
    } catch (error) {
      failed(error)
    } finally {
      button.disabled = select.disabled
    }
  }
  let submit = (event: SubmitEvent) => {
    event.preventDefault()
    if (button.disabled) return
    let fields = new FormData(form)
    void write({
      op: 'save',
      agent: fields.get('agent'),
      ...connection ? {} : {
        username: fields.get('username'),
        password: fields.get('password'),
      },
      remember: fields.has('remember'),
    })
  }
  let click = (event: MouseEvent) => {
    let op = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-browser-login-act]',
    )?.dataset.browserLoginAct
    if (op && !button.disabled) void write({ op })
  }
  form.addEventListener('submit', submit)
  session.addEventListener('click', click)
  let open = () => {
    if (root.hasAttribute('open')) void read().catch(failed)
  }
  if (connection) root.addEventListener('toggle', open)
  else void read().catch(failed)
  return () => {
    gone.abort()
    form.removeEventListener('submit', submit)
    session.removeEventListener('click', click)
    root.removeEventListener('toggle', open)
  }
}
