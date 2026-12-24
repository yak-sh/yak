/** @jsxImportSource react */
// The landing page for people who already make things with an AI of their
// own (variant.ts `superpowers`): what connecting yaks.app gives the things
// it makes, and one button, which connects it. Its words are the copy's under
// `superpowers`; the page that frames it gives the yak, the address and the
// plans, which are the site's.
import type { ReactElement, ReactNode } from 'react'
import { Button, Card } from '@yaks/ui'
import { managePath } from '@yaks/platform/routes'
import type { Copy } from './words.ts'

/** Where the page lives. */
export const SUPERPOWERS = '/superpowers'

/** Where its button goes: the Agents page, which says how to connect each
 * AI. A stranger signs up first and lands there, so sign-in stays the way
 * in. */
export const CONNECT: string = managePath('agents')

// What the page says an AI's work gains, and the steps from a chat to a
// link, each a name and its detail under `superpowers.gains` and
// `superpowers.how`.
const GAINS = ['address', 'data', 'people', 'reach']
const STEPS = ['connect', 'say', 'send']

let Connect = ({ copy, cta }: { copy: Copy; cta: string }): ReactElement => (
  <Button
    mod='go'
    href={CONNECT}
    data-cta={cta}
    {...copy.text('superpowers.hello.go')}
  />
)

/** The page's sections, under the site's header: `yak` is the hero's yak,
 * `yours` an address like a person's own, and `plans` what a space costs. */
export let Superpowers = (
  { copy, yak, yours, plans }: {
    copy: Copy
    yak: ReactNode
    yours: ReactNode
    plans: ReactNode
  },
): ReactElement => (
  <>
    <section className='Hello' aria-labelledby='hello'>
      <div className='Hello_Copy'>
        {yak}
        <p
          className='Hello_Kicker'
          {...copy.text('superpowers.hello.kicker')}
        />
        <h1
          className='Title Title-hero'
          id='hello'
          {...copy.text('superpowers.hello.title')}
        />
        <p className='Note' {...copy.text('superpowers.hello.lead')} />
        <p className='Join_Doors' id='start'>
          <Connect copy={copy} cta='connect' />
        </p>
        <p
          className='Note Note-small'
          {...copy.text('superpowers.hello.paste', {
            agent: <a href='/agent'>yaks.app/agent</a>,
          })}
        />
        <p
          className='Note Note-small'
          {...copy.text('superpowers.hello.note')}
        />
      </div>
    </section>
    <section className='How' aria-labelledby='how'>
      <h2 className='Title' id='how' {...copy.text('superpowers.how.title')} />
      <ol className='Steps'>
        {STEPS.map((step) => (
          <li className='Steps_Item'>
            <h3
              className='Step_Name'
              {...copy.text(`superpowers.how.${step}.name`)}
            />
            <p
              className='Note'
              {...copy.text(`superpowers.how.${step}.detail`)}
            />
          </li>
        ))}
      </ol>
    </section>
    <section className='Yours' aria-labelledby='gains'>
      <h2
        className='Title'
        id='gains'
        {...copy.text('superpowers.gains.title')}
      />
      <dl className='Yours_List'>
        {GAINS.map((item) => (
          <div>
            <dt
              className='Yours_Term'
              {...copy.text(`superpowers.gains.${item}.term`)}
            />
            <dd
              className='Yours_Detail'
              {...copy.text(
                `superpowers.gains.${item}.detail`,
                item == 'address' ? { yours: yours as never } : undefined,
              )}
            />
          </div>
        ))}
      </dl>
    </section>
    {plans}
    <Card
      className='Join'
      aria-labelledby='join'
      titleId='join'
      title={<span {...copy.text('superpowers.join.title')} />}
    >
      <p className='Join_Doors'>
        <Connect copy={copy} cta='join' />
      </p>
      <p className='Note Note-small' {...copy.text('home.join.note')} />
    </Card>
  </>
)
