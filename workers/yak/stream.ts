// The Wire this Worker binds (@yaks/connector/wire), lent the tunnel its
// connected activity is delivered through.
import { Wire as ActivityWire } from '@yaks/connector/wire'
import type { State } from '@yaks/durable-object/object'
import type { Env } from './env.ts'

export class Wire extends ActivityWire {
  constructor(
    ctx: State,
    env: Partial<Env>,
  ) {
    super(ctx, env, async (person, delivery, signal) => {
      let { deliverActivity } = await import('./tunnel.ts')
      return deliverActivity(env, person, delivery, signal)
    })
  }
}
