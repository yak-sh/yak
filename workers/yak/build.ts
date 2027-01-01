// A space's object as yaks.app hosts it: @yaks/durable-object's class given
// the space's spec (@yaks/operator/operator-object), lent this Worker's
// directory, models and channels. The class keeps its first name, Builder,
// which the Worker's binding and every object already made are known by.
import { Durable } from '@yaks/durable-object/object'
import { tellAlarm } from '@yaks/directory/store-alarm'
import { once } from '@yaks/fp'
import {
  type SpaceHost,
  spaceObject,
  type State,
} from '@yaks/operator/operator-object'
import { chatApp, threadChat } from '@yaks/operator/operator-replies'
import * as dirPart from './directory.ts'
import type { Env } from './env.ts'
import { childrenOf } from '@yaks/platform/hosted-children'
import { recordTurn } from '@yaks/operator/operator-measure'
import { operatorVectors } from './operator-vectors.ts'
import { keyed, keysOn } from './platform-keys.ts'

export type { State } from '@yaks/operator/operator-object'

// Whether a list of spaces in a variable names this one.
let among = (spaces: string | undefined, name?: string) =>
  !!spaces?.split(',').some((space) => space.trim() == name)

let lending = (env: Env): SpaceHost => {
  let dir = () => dirPart.directoryOf(env.STORE)
  let chat = once(async () =>
    (await import('./chat.ts')).chatters(env, 'operator')
  )
  return {
    version: env.CF_VERSION_METADATA?.id,
    clock: env.CLOCK,
    parts: async () => {
      let [{ operatorCompose, operatorPlan }, { channels, operatorDoors }] =
        await Promise.all([
          import('./operator-store.ts'),
          import('./operator-host.ts'),
        ])
      return {
        stores: { compose: operatorCompose, plan: operatorPlan },
        doors: (...lent) => operatorDoors(env, ...lent),
        channels,
      }
    },
    lends: (space) => ({
      bells: {
        ...env.LETTERS ? { letters: env.LETTERS } : {},
        ...env.SPACE_STEPS ? { model: env.SPACE_STEPS } : {},
      },
      steps: among(env.OPERATOR_STEPS_SPACES, space),
      chatter: async (via) => (await chat())[via],
    }),
    vectors: (o) => operatorVectors(env, o),
    ready: () => keyed(env),
    operating: async (store, live, space) => {
      let [{ attachmentTools, handleChannels }, { operating }] = await Promise
        .all([
          import('./channels-host.ts'),
          import('./operator-lent.ts'),
        ])
      let operator = operating(store, env, {
        latencyTrial: among(env.OPERATOR_LATENCY_TRIAL_SPACES, space),
        tools: attachmentTools(env),
        ...live,
      })
      handleChannels(operator, env)
      return operator
    },
    give: async (operator) =>
      (await import('./channels-host.ts')).giving(operator, env),
    calls: async (store) => {
      let { stepped, typed } = await import(
        '@yaks/operator/operator-calls'
      )
      return {
        typed: (session, text) => typed(store, session, text),
        stepped: (session, willCall) => stepped(store, session, willCall),
      }
    },
    assets: { fetch: (request) => env.ASSETS.fetch(request) },
    threaded: (space) => threadChat(env.OPERATOR_THREAD_SPACES, space),
    at: (eid) => dir().at(eid),
    stands: (eid) => dirPart.directoryAt(env).at(eid),
    // The directory batches concurrent reads, and a later check sees a seat
    // removed before it was asked.
    seat: (eid, person, administrative) =>
      dir().seat(eid, person, administrative),
    named: (person) => dir().nameAt(person),
    contentAccess: async (space, app, person) =>
      !!await (await import('./operator-panel.ts'))
        .contentAccess(env, space, app, person),
    present: async (said) =>
      (await import('./whereabouts.ts'))
        .present(env, { ...said, channel: 'operator' }),
    tellAlarm: (eid, at) => tellAlarm(childrenOf(env.STORE), eid, eid, at),
    mentions: async (person, space) =>
      (await import('./operator-lists.ts')).mentionsOf(env, person, space),
    update: async (...acting) =>
      (await import('@yaks/operator/operator-updates-act')).acting(
        ...acting,
        async () => (await import('./tools.ts')).needed,
      ),
    sentSources: async (person, handles) => {
      let [{ platformSent }, { meta }, { platformVocab }] = await Promise.all([
        import('@yaks/identity/sent'),
        import('./speaks.ts'),
        import('./vocab.ts'),
      ])
      let directory = meta(env)
      let found = await platformSent(
        (q) => directory.query(q, { live: true }),
        platformVocab(),
        person,
        handles,
      )
      let url = env.BOX_SENT_URL, secret = env.RESEND_BOX_BRIDGE_SECRET
      if (found && url && secret) {
        let { boxSource } = await import('@yaks/mail/sent-box')
        found.sources.push(boxSource({ url, secret }, found.handles))
      }
      return found
    },
    numberSince: async (number) => {
      let [{ numberSince }, { meta }] = await Promise.all([
        import('@yaks/identity/sent'),
        import('./speaks.ts'),
      ])
      return numberSince((q) => meta(env).query(q, { live: true }), number)
    },
    // As the platform keeps them (@yaks/connections/connection-reads).
    logos: async (named) => {
      let { ctxOf, logosOf } = await import('./connections.ts')
      return logosOf(ctxOf(env).graph.read, env, named)
    },
    chatApps: async (space) => {
      let { appsFor } = await import('@yaks/operator/person-rows')
      let apps = await appsFor(dir(), space, { person: null, role: 'editor' })
      return new Map(
        apps.map((app) => [app.slug, chatApp(env, space.slug, app)]),
      )
    },
    settings: async (store, eid) => {
      let [space, { held, heldBases }, { meta }, { choicesFor }] = await Promise
        .all([
          dirPart.directoryAt(env).at(eid),
          import('@yaks/operator/operator-persona'),
          import('./speaks.ts'),
          import('./operator-settings.ts'),
        ])
      if (!space) return
      let worn = await held(
        store.g.storage,
        heldBases(meta(env), env.CLOCK),
        space,
      )
      return choicesFor(env, worn.space)
    },
    upkeep: () => ({
      owner: (eid) => dir().asked({ eid }),
      personAt: (email) => dir().personAt(email),
      directory: async () => (await import('./speaks.ts')).meta(env),
      objects: env.BLOBS,
      attached: async (space, sha) =>
        (await import('@yaks/serving/space-attachments'))
          .attached(env.BLOBS, space, sha),
    }),
    record: (turn, ...parts) => recordTurn(env, turn, ...parts),
  }
}

export class Builder extends Durable {
  constructor(ctx: State, env: Env) {
    // The Operator holds the overlay while it works so it sees refreshed
    // provider keys. Reads of its store need only the Worker bindings.
    super(ctx, spaceObject(lending(keysOn(env))))
    this.ceiling
  }
}
