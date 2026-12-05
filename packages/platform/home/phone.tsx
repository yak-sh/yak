/** @jsxImportSource react */
import { Button, Card, IconButton } from '@yaks/ui'
// @ts-types="@yaks/ui/lucide"
import chevronLeft from 'lucide/dist/esm/icons/chevron-left.mjs'
// @ts-types="@yaks/ui/lucide"
import chevronRight from 'lucide/dist/esm/icons/chevron-right.mjs'
import { type Feature, FEATURES } from './parts.ts'
import { ServiceLogo } from './scenes.tsx'
import type { Demo, Line, Scene } from './demos.ts'

/** What the phone plays: a page's features in order, its demos, each a turn
 * for each feature, and each demo's pictures by its slug. */
export type Told = {
  features: readonly Feature[]
  demos: readonly Demo[]
  scenes: Record<string, Scene>
}

let Message = (
  { line, name, turn, section, at, count, logo }: {
    line: Line
    name: string
    turn: number
    section: string
    at: number
    count: number
    logo?: string
  },
) => (
  <li
    className={`Home_Message Home_Message-${line.who}`}
    data-turn={turn}
    data-line={at}
    data-count={count}
    hidden={turn != 0}
  >
    <div className={`Chat_Bubble Chat_Bubble-${line.who}`}>
      <a className='Home_MessageLink' href={`#${section}`}>
        {logo && <ServiceLogo slug={logo} />}
        {line.text}
      </a>
      {line.app && (
        // Where the phone is too small for the picture, the words open the
        // demo instead.
        <a className='Home_AppLink' href={line.app.href} target='_self'>
          {line.text}
        </a>
      )}
      {line.app && (
        <a className='Home_Shot' href={line.app.href} target='_self'>
          <img
            className='Home_Image'
            src={line.app.src}
            alt={`${name} demo`}
            width={line.app.width}
            height={line.app.height}
            loading='lazy'
          />
        </a>
      )}
      {line.link && <a href={line.link.href}>{line.link.label}</a>}
    </div>
  </li>
)

// The service whose logo a reply in a feature's turn wears.
let logoOf = (feature: Feature, scene?: Scene) =>
  feature == 'connect'
    ? scene?.connects
    : feature == 'sell'
    ? 'stripe'
    : undefined

let Conversation = (
  { demo, first, told }: { demo: Demo; first: boolean; told: Told },
) => (
  <div
    className='Home_Track'
    data-conversation={demo.slug}
    data-name={demo.name}
    hidden={!first}
    role='group'
    aria-label='Example messages'
  >
    <ol className='Home_Messages'>
      {demo.turn.flatMap((lines, turn) => {
        let feature = told.features[turn]
        return lines.map((line, at) => (
          <Message
            line={line}
            name={demo.name}
            turn={turn}
            section={FEATURES[feature].section}
            at={at}
            count={lines.length}
            logo={line.who == 'them'
              ? logoOf(feature, told.scenes[demo.slug])
              : undefined}
          />
        ))
      })}
    </ol>
  </div>
)

// The demo the phone plays, named between the buttons that step to the one
// before and after it.
export let Picks = ({ demos }: { demos: readonly Demo[] }) => (
  <div
    className='Home_Picks'
    role='group'
    aria-label='Example apps'
    data-picks=''
    hidden
  >
    <IconButton
      mod='quiet'
      of={chevronLeft}
      label='Previous example'
      data-step='-1'
    />
    <span className='Home_PickName' aria-live='polite' data-pick-name=''>
      {demos[0].name}
    </span>
    <IconButton
      mod='quiet'
      of={chevronRight}
      label='Next example'
      data-step='1'
    />
    <Button
      type='button'
      mod='quiet'
      className='Home_Pause'
      aria-label='Pause example rotation'
      data-pause=''
      hidden
    >
      <span aria-hidden='true'>Ⅱ</span>
    </Button>
  </div>
)

export let Phone = ({ told }: { told: Told }) => (
  <Card className='Home_Phone'>
    <div className='Home_Log' data-log=''>
      {told.demos.map((demo, i) => (
        <Conversation key={demo.slug} demo={demo} first={i == 0} told={told} />
      ))}
    </div>
  </Card>
)
