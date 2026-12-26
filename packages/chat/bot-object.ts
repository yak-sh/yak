// The object that listens on one bot's socket and holds its voice rooms, over
// a storage with an alarm, as a Durable Object has.
import { type Clock, system } from '@yaks/fp'
import { arrived, pressedOn } from './arrivals.ts'
import { type Bot, seated, type VoiceAsk } from './bots.ts'
import type { ChatHost } from './host.ts'
import {
  type Hosting,
  type Listener,
  listener,
  type Status,
  upgraded,
  WATCH,
} from './listen.ts'
import type {
  Media,
  Platform,
  Present,
  Press,
  Said,
  Seated,
  Voice,
} from './mod.ts'
import { present } from './people.ts'
import { platformBot } from './speaking.ts'
import { type Act, voiceRooms } from './voice.ts'

// How long a voice join waits for the platform and the relay.
let JOINING = 10_000

// The relay that holds voice rooms (@yaks/discord-voice), asked to `join`
// one or `leave` one, answering `joined`, `left`, or why not.
let relayed = async (host: ChatHost, door: 'join' | 'leave', body: unknown) => {
  if (!host.relay) {
    return 'No voice relay is set up here.'
  }
  let res = await fetch(`${host.relay.url}/${door}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${host.relay.key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  let said = await res.json().catch(() => ({})) as { error?: string }
  if (!res.ok) {
    throw new Error(
      `The voice relay refused a ${door}: ${res.status} ${said.error ?? ''}`,
    )
  }
  return door == 'join' ? 'joined' : 'left'
}

/** What a Workers runtime gives an object, as much as listening uses. */
type State = {
  storage: {
    get<T>(key: string): Promise<T | undefined>
    put(key: string, value: unknown): Promise<void>
    setAlarm(at: number): Promise<void>
    deleteAlarm(): Promise<void>
    deleteAll(): Promise<void>
  }
}

/** The object listening on one bot's socket (./bots.ts `Chats`): the host's
 * own on a platform, named `platform:<name>`, or one a space brought, named
 * `connection:<eid>`. `listen` starts it; its alarm keeps the socket open,
 * every {@link WATCH}, for as long as the object is asked to, which for a
 * space's own bot is while its connection has a token. */
export class Listening {
  #state: State
  #host: ChatHost
  #open: Hosting['open']
  #clock: Clock
  #held?: Promise<Listener>
  // The voice rooms its bot is in, as its socket says (@yaks/chat/voice),
  // and the joins waiting on the relay, by server.
  #rooms = voiceRooms()
  #joining = new Map<string, (said: string) => void>()
  // The join a message asked for, by server, until it fails or is left.
  #joins = new Map<
    string,
    { message: string; room: string; said: Promise<string> }
  >()
  constructor(
    state: State,
    host: ChatHost,
    open: Hosting['open'] = (url, signal) => upgraded(url, fetch, signal),
    clock = system,
  ) {
    this.#state = state
    this.#host = host
    this.#open = open
    this.#clock = clock
  }
  // The bot it was asked to listen as.
  async #bot(): Promise<Bot | undefined> {
    let { storage } = this.#state
    let via = await storage.get<string>('via')
    let connection = await storage.get<string>('connection')
    return via ? { via, ...connection ? { connection } : {} } : undefined
  }
  #listener(bot: Bot) {
    return this.#held ??= this.#made(bot).catch((e) => {
      this.#held = undefined
      throw e
    })
  }
  // What the socket's events say is heard and reported in the call that
  // made the listener (`bound`), as the tracker sees nothing
  // outside one.
  async #made(bot: Bot) {
    let host = this.#host
    let { via, connection } = bot
    let platform = host.platforms.get(via)
    if (!platform) throw new Error(`No chat platform here is named ${via}`)
    let { botOf } = await host.connections()
    let tags: Record<string, string> = connection ? { connection } : {}
    // What it says of its servers is kept in the order said: a frame does
    // not wait for the one before it.
    let seating = Promise.resolve()
    let observe = host.observe()
    return listener({
      platform,
      credential: connection
        ? () => botOf(connection)
        : () => platformBot(host, via),
      open: this.#open,
      clock: this.#clock,
      heard: host.bound(async (said: Said[]) => {
        for (let s of said) {
          await arrived(host, platform, s, bot).catch((e) =>
            host.caught(e, {
              request: `${via} message`,
              server: s.server ?? '',
              ...tags,
            })
          )
        }
      }),
      // the host's own bot's servers are its connections' accounts, each
      // named as a space added it.
      ...connection
        ? {
          seated: host.bound((s: Seated) =>
            seating = seating.then(() =>
              seated(host, connection, s).catch((e) =>
                host.caught(e, { request: `${via} servers`, ...tags })
              )
            )
          ),
        }
        : {},
      // A button pressed on one of its messages, answered to its presser
      // alone, each press on its own: none waits for another.
      pressed: host.bound(async (pressed: Press[], credential: string) => {
        await Promise.all(
          pressed.map((p) =>
            pressedOn(host, platform, p, credential, bot).catch((e) =>
              host.caught(e, {
                request: `${via} press`,
                server: p.server ?? '',
                ...tags,
              })
            )
          ),
        )
      }),
      // Who is about, kept for each person here it is.
      present: host.bound((p: Present[]) =>
        present(host, platform, p).catch((e) =>
          host.caught(e, { request: `${via} whereabouts`, ...tags })
        )
      ),
      // Who is in voice rooms, and where its own audio goes: what joins the
      // relay to a room and takes the bot out of one nobody is left in.
      voices: host.bound((v: Voice[]) =>
        this.#act(this.#rooms.voices(v)).catch((e) =>
          host.caught(e, { request: `${via} voice`, ...tags })
        )
      ),
      media: host.bound((m: Media) =>
        this.#act(this.#rooms.media(m)).catch((e) =>
          host.caught(e, { request: `${via} voice`, ...tags })
        )
      ),
      observe: observe && host.bound(observe),
      report: host.bound((e: unknown) =>
        host.caught(e, { request: `${via} socket`, ...tags })
      ),
    })
  }
  async listen(bot: Bot): Promise<Status> {
    let { storage } = this.#state
    await storage.put('via', bot.via)
    if (bot.connection) await storage.put('connection', bot.connection)
    // Asked again after its platform ended the socket for good, it tries
    // again: whoever holds the bot may have mended what was refused.
    let l = await this.#listener(bot)
    let was = l.status()
    if ('ended' in was && was.ended) l.close()
    await storage.setAlarm(this.#clock.now())
    return l.status()
  }
  // What the voice rooms say to do: join or leave a room on the socket,
  // hand the relay a session, or tell it a room was let go. A join waiting
  // on the relay hears how it went.
  async #act(acts: Act[]) {
    let l = await this.#held
    for (let act of acts) {
      if ('join' in act) {
        let { server, room } = act.join
        let frame = this.#host.platforms.get((await this.#bot())?.via ?? '')
          ?.voice
          ?.join(server, room)
        if (!l?.send(frame)) throw new Error('The bot is not connected now.')
      } else if ('relay' in act) {
        let { server } = act.relay
        let done = (said: string) => {
          this.#joining.get(server)?.(said)
          this.#joining.delete(server)
        }
        done(
          await relayed(this.#host, 'join', act.relay).catch((e) => {
            done('The voice relay could not join the room.')
            throw e
          }),
        )
      } else {
        this.#joins.delete(act.left)
        await relayed(this.#host, 'leave', { server: act.left })
        this.#joining.get(act.left)?.('left')
        this.#joining.delete(act.left)
      }
    }
  }
  /**
   * Its bot into a voice room, or out of one ({@link VoiceAsk}): answered
   * `joined` once the relay holds the room, `left` once it let it go, or
   * in words saying why not.
   */
  async voice(ask: VoiceAsk): Promise<string> {
    let bot = await this.#bot()
    let platform = this.#host.platforms.get(bot?.via ?? '')
    if (!bot || !platform?.voice) return 'This bot talks in no voice room.'
    await this.#listener(bot)
    if (ask.room === null) {
      await this.#act(this.#rooms.leave(ask.server))
      return 'left'
    }
    let { server, room, stream, message } = ask
    if (!stream) return 'A join needs the stream its audio goes to.'
    let had = this.#joins.get(server)
    if (message && had?.message == message && had.room == room) {
      return await had.said
    }
    let said = this.#join(platform, server, room, stream)
    if (!message) return await said
    let join = { message, room, said }
    this.#joins.set(server, join)
    let kept = false
    try {
      kept = await said == 'joined'
      return await said
    } finally {
      // One that failed is tried again when asked again.
      if (!kept && this.#joins.get(server) == join) this.#joins.delete(server)
    }
  }
  async #join(
    platform: Platform,
    server: string,
    room: string,
    stream: string,
  ): Promise<string> {
    let joined = new Promise<string>((resolve) => {
      this.#joining.get(server)?.('asked again')
      this.#joining.set(server, resolve)
      setTimeout(() => {
        if (this.#joining.get(server) != resolve) return
        this.#joining.delete(server)
        resolve(`${platform.title} did not let the bot into the room in time.`)
      }, JOINING)
    })
    await this.#act(this.#rooms.ask(server, room, stream))
    return await joined
  }
  /** The voice room of `server` that `account` is in, as its socket last
   * said; null in none. */
  async voiced(server: string, account: string): Promise<string | null> {
    let bot = await this.#bot()
    if (bot) await this.#listener(bot)
    return this.#rooms.where(server, account) ?? null
  }
  /** Stop listening and forget the bot, until it is asked to listen again. */
  async stop(): Promise<void> {
    let held = this.#held
    this.#held = undefined
    ;(await held)?.close()
    await this.#state.storage.deleteAlarm()
    await this.#state.storage.deleteAll()
  }
  async alarm(): Promise<Status | undefined> {
    let bot = await this.#bot()
    if (!bot) return
    // A space's own bot with no token now (its connection disconnected,
    // deleted or broken) stops, until the space connects it again.
    let gone = false
    try {
      let status = await (await this.#listener(bot)).alarm()
      gone = !!bot.connection && 'waiting' in status
      return status
    } finally {
      if (gone) await this.stop()
      else await this.#state.storage.setAlarm(this.#clock.now() + WATCH)
    }
  }
}
