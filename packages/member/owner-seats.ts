// Owner seats in age order, used for softphone sign-ins.
import type { Bundle } from '@yaks/graph'
import { type Built, line as q } from '@yaks/query'

export let ownerSeats = (space: string): Built =>
  q`.member.space=${space}&.member.role=owner&?created&.order=created.at`

export let legacySeat = (rows: Bundle[]): string => rows[0]?.entity.eid ?? ''
