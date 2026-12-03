/** Highpass's rooms: invitation-only parties of up to four seats. The rules
 * module decides every action; the worker only hosts, seats and writes. */
import { rooms } from '@yaks/game/rooms'
import { act, line, relay } from './rules.ts'

export default { fetch: rooms({ line, act, relay }) }
