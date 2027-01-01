// Signing up by text and the texts to a space's own number
// (@yaks/operator/operator-signup), over this Worker's directory, stores,
// phones and budget.
import * as signup from '@yaks/operator/operator-signup'
import { kernelOf, tell } from './build-door.ts'
import { appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { lentStore } from '@yaks/platform/hosted-children'
import { countedTexts } from './meter.ts'
import { phonedIn, textedOperator } from './operator-texts.ts'

let lines = () => import('./operator-line.ts')

let over =
  <A extends unknown[], R>(run: (host: signup.SignupHost, ...args: A) => R) =>
  (env: Env, ...args: A): R =>
    run({
      env,
      // Opened when read: keeping a known sender's opt-out asks neither.
      get starter() {
        return lentStore(env)
      },
      get directory() {
        return directoryOf(env.STORE)
      },
      store: (space, app) => appStore(env.STORE, space, app, env),
      ask: (space) => kernelOf(env, space),
      phonedIn: (number) => phonedIn(env, number),
      textedOperator: (...came) => textedOperator(env, ...came),
      repliesOf: async (number) => (await lines()).repliesOf(env, number),
      answerText: async (...said) => (await lines()).answerText(env, ...said),
      tell: (...told) => tell(env, ...told),
      counted: (space, cost) => countedTexts(env, space, cost),
    }, ...args)

export let unagreed = over(signup.unagreed)
export let formsTold = over(signup.formsTold)
export let formTools = over(signup.formTools)
export let appTexted = over(signup.appTexted)
export let controlText = over(signup.controlText)
export let controlReply = over(signup.controlReply)
export let spaceArrived = over(signup.spaceArrived)
