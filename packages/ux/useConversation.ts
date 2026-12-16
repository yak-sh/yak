/** A chat endpoint, with or without a renderer. @module */
import { useEffect, useMemo } from 'react'
import { useStore } from '@yaks/ui/store'
import { caught } from '@yaks/client/caught'
import { jsonFrames } from '@yaks/model/sse'

export type ConversationOptions = {
  /** Leave out to speak to the space's Operator. */
  agent?: string
  /** Public directions for this app. */
  instructions?: string
  /** Where a saved result opens, relative to the app. */
  share?: string
  /** Defaults to the current app's chat. */
  endpoint?: string
}

export type ChatInput = Omit<ConversationOptions, 'endpoint'> & {
  say: string
  thread?: string
}

export type Chat = {
  thread: string
  agent: string
  lines: {
    id: string
    from: 'user' | 'agent'
    text: string
    at?: string
    link?: string
  }[]
  busy?: boolean
  error?: string
}

type Problem = {
  message: string
  signIn?: string
  retry?: boolean
  status?: number
}

export type ConversationClient = {
  read: (signal?: AbortSignal) => Promise<Chat>
  send: (say: string, thread?: string) => Promise<Chat>
  stream: (signal?: AbortSignal) => AsyncGenerator<Chat>
}

let appChat = () => {
  let tag = document.querySelector<HTMLScriptElement>('script[data-yak-api]') ??
    document.querySelector<HTMLScriptElement>('script[data-yak-at]')
  let base = new URL(
    tag?.dataset.yakApi || tag?.dataset.yakAt || '.',
    document.baseURI,
  )
  return new URL('api/operator/chat', base).href
}

class Refused extends Error {
  constructor(readonly problem: Problem) {
    super(problem.message)
  }
}

/** Read a snapshot, follow the current turn to completion or start a turn.
 * The server assigns the thread. Pass it back on a send to detect a change
 * of visitor while a draft was open. */
export let conversation = (
  { agent, share = '?id={eid}', instructions, endpoint }: ConversationOptions =
    {},
): ConversationClient => {
  let request = async (init?: RequestInit) => {
    let url = new URL(endpoint ?? appChat(), globalThis.document?.baseURI)
    if (agent && !init?.body) url.searchParams.set('agent', agent)
    let response = await fetch(url, init)
    if (response.ok) return response
    if (response.status < 500) {
      let { error } = await response.json() as { error?: Problem }
      if (error?.message) {
        throw new Refused({ ...error, status: response.status })
      }
    }
    throw new Error(`Chat request failed (${response.status})`)
  }
  return {
    read: async (signal?: AbortSignal): Promise<Chat> =>
      await (await request({ signal })).json(),
    send: async (say: string, thread?: string): Promise<Chat> => {
      let message: ChatInput = { agent, say, share, instructions, thread }
      return await (await request({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(message),
      })).json()
    },
    async *stream(signal?: AbortSignal): AsyncGenerator<Chat> {
      let response = await request({
        signal,
        headers: { accept: 'text/event-stream' },
      })
      let frames = jsonFrames(
        response.body!,
        (_, message) => new Error(message),
      )
      for await (let frame of frames) {
        yield frame as Chat
        if (!frame.busy) return
      }
      throw new Error('Chat stream ended before the reply arrived')
    },
  }
}

type Reading = {
  chat?: Chat
  pending: boolean
  problem?: Problem
}

// A mounted hook owns one subscription. Sending continues if its page
// closes, but we only listen for the reply while a reader is here.
let follow = (client: ConversationClient) => {
  let state: Reading = { pending: true }
  let changed = () => {}
  let reading: AbortController | undefined
  let show = (next: Reading) => {
    state = next
    changed()
  }
  let failed = (error: unknown, sending = false) => {
    if (!(error instanceof Refused)) caught(error, 'App chat')
    let problem = error instanceof Refused ? error.problem : {
      message: sending
        ? 'Could not confirm delivery. Check the conversation before sending again.'
        : 'Could not load the conversation.',
      retry: true,
    }
    let lostAccess = problem.status == 401 || problem.status == 403 ||
      problem.status == 409
    show({
      pending: false,
      problem: problem.status == 409 ? { ...problem, retry: true } : problem,
      chat: lostAccess ? undefined : state.chat,
    })
  }
  let close = () => {
    reading?.abort()
    reading = undefined
  }
  let refresh = async () => {
    close()
    let stop = reading = new AbortController()
    show({ pending: true, chat: state.chat })
    try {
      for await (let chat of client.stream(stop.signal)) {
        if (stop.signal.aborted) return
        show({ chat, pending: false })
      }
    } catch (error) {
      if (!stop.signal.aborted) failed(error)
    }
  }
  let send = async (say: string) => {
    if (
      !reading || state.pending || !state.chat || state.chat.busy || !say.trim()
    ) return false
    let previous = reading
    show({ chat: state.chat, pending: true })
    try {
      let chat = await client.send(say, state.chat.thread)
      if (reading == previous) {
        show({ chat, pending: false })
        if (chat.busy) void refresh()
      }
      return true
    } catch (error) {
      if (reading == previous) failed(error, true)
      return false
    }
  }
  return {
    read: () => state,
    subscribe: (notify: () => void) => {
      changed = notify
      return () => {
        changed = () => {}
      }
    },
    close,
    refresh,
    send,
  }
}

export type ConversationState = Reading & {
  send: (say: string) => Promise<boolean>
  refresh: () => Promise<void>
}

/** Follow one conversation. Send resolves once the server has accepted the
 * message so the caller can clear its draft while replies keep arriving. */
export let useConversation = (
  { agent, instructions, share, endpoint }: ConversationOptions = {},
): ConversationState => {
  let session = useMemo(
    () => follow(conversation({ agent, instructions, share, endpoint })),
    [agent, instructions, share, endpoint],
  )
  let state = useStore(session.subscribe, session.read)
  useEffect(() => {
    void session.refresh()
    return session.close
  }, [session])
  return { ...state, send: session.send, refresh: session.refresh }
}
