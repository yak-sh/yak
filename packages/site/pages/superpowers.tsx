/** @jsxImportSource react */
import { managePath } from '@yaks/platform/routes'
import { DEMOS, SCENES, TURNS, you } from '../home/demos.ts'
import type { Landing } from '../home/mod.tsx'
import { Told } from './home.tsx'

export let PATH = '/superpowers'

let features = ['build', 'change', 'team', 'email', 'sell', 'domain'] as const
let publish: Record<string, string> = {
  menu: 'Put our bakery menu on yaks.app so I can send customers a link.',
  trip: 'Put this Lisbon itinerary on yaks.app so we can all edit it.',
  recipes: 'Put this recipe box on yaks.app and keep it private for my family.',
}

let landing: Landing = {
  link: { href: managePath('agents'), cta: 'connect' },
  features,
  scenes: SCENES,
  demos: DEMOS.filter((d) => publish[d.slug]).map((d) => ({
    ...d,
    turn: features.map((feature) => {
      let lines = d.turn[TURNS.indexOf(feature)]
      return feature == 'build'
        ? [you(publish[d.slug]), ...lines.slice(1)]
        : lines
    }),
  })),
  questions: ['setup', 'existing', 'access', 'limits', 'data'],
}

export let Superpowers = () => (
  <Told copy='superpowers' path={PATH} landing={landing} />
)
