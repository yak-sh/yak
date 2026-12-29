/** @jsxImportSource react */
import type { ReactElement, ReactNode } from 'react'
import {
  Button,
  Card,
  Composer,
  Copy as Copyable,
  Field,
  Form,
  Icon,
  IconButton,
  Pills,
  Plan as Offer,
} from '@yaks/ui'
// @ts-types="@yaks/ui/lucide"
import chevronLeft from 'lucide/dist/esm/icons/chevron-left.mjs'
// @ts-types="@yaks/ui/lucide"
import chevronRight from 'lucide/dist/esm/icons/chevron-right.mjs'
import { WARM } from '@yaks/ui/ahead'
import { buildingCredit, planFacts } from '@yaks/billing/plan-details'
import { domainCredit, NAMES, type Tier } from '@yaks/platform/plans'
import { amount } from '@yaks/text/money'
import { type Interval } from '@yaks/selling/price'
import { planAmount, planPrice, planSaving } from '@yaks/platform/plans'
import { GET_PLAN, managePath } from '@yaks/platform/routes'
import { INVITE_CODE } from '@yaks/dashboard/site-nav'
import { CLUB_DEMOS, CLUB_FEATURES, CLUB_SCENES } from './clubs.ts'
import { DEMOS, SCENES, TURNS } from './demos.ts'
import { GAME_DEMOS, GAME_FEATURES, GAME_PLAY, GAME_SCENES } from './games.ts'
import { Play, type Playable } from './play.tsx'
import { gift, ICONS, priceTag } from './icons.ts'
import { Phone, Picks, type Told } from './phone.tsx'
import { FEATURES, RUN } from './parts.ts'
import { Change, People, type Pictures, Scene, Services } from './scenes.tsx'
import type { Copy } from './words.ts'
import { Idle } from '../mascot.ts'
import { url } from '@yaks/platform/host'

// Where the site's own pictures are, wherever the page is served.
let SITE: string = url({})

export { FEATURES } from './parts.ts'

/**
 * What a landing page's story tells: its features in order, `build` first
 * as the hero (parts.ts `FEATURES`), the demos its phone plays, a turn of
 * each for each feature, each demo's pictures by its slug, and the
 * questions it answers, each by its name under `home.story.faq`. A page
 * with an `offer` says it under the hero's box, at `home.hello.offer`. The
 * words are the copy's the page is drawn with, so a page with words of its
 * own says them in the home page's parts. A page with a game to `play` opens
 * with it, played in place (play.tsx), over the heading and the box.
 */
export type Landing = Told & {
  link?: { href: string; cta: string }
  questions: readonly string[]
  offer?: boolean
  play?: Playable
}

/** The home page's story. */
export const HOMEPAGE: Landing = {
  features: TURNS,
  demos: DEMOS,
  scenes: SCENES,
  questions: ['code', 'access', 'limits', 'leave', 'data'],
}

/** The games landing page's story. */
export const GAMES: Landing = {
  features: GAME_FEATURES,
  demos: GAME_DEMOS,
  scenes: GAME_SCENES,
  play: GAME_PLAY,
  questions: ['code', 'friends', 'devices', 'limits', 'leave'],
}

/** The gaming clubs landing page's story. */
export const CLUBS: Landing = {
  features: CLUB_FEATURES,
  demos: CLUB_DEMOS,
  scenes: CLUB_SCENES,
  questions: ['code', 'members', 'access', 'limits', 'leave'],
}

// The features with a picture of each demo's.
let PICTURED: Pictures[] = ['email', 'sell', 'helper', 'domain']
let pictured = (feature: string): feature is Pictures =>
  PICTURED.some((id) => id == feature)

let Ask = (
  { copy, action, id, cta, hint = 'home.story.prompt', go = 'home.hello.go' }: {
    copy: Copy
    action: string
    id: string
    cta: string
    hint?: string
    go?: string
  },
): ReactElement => {
  let main = id == 'say'
  // The hero's box is a message box: the field and Send in one row.
  if (main) {
    return (
      <Composer
        as='form'
        className='Home_Ask Home_Ask-hero'
        method='post'
        action={action}
      >
        <p className='Home_AskSays' />
        <Composer.Field
          className='Home_Field'
          lines
          id={id}
          name='say'
          required
          maxLength={4000}
          {...copy.attr('placeholder', 'home.hello.box')}
        />
        <Composer.Send
          className='Home_Build'
          type='submit'
          data-cta={cta}
          {...copy.text(go)}
        />
      </Composer>
    )
  }
  return (
    <Form
      className='Home_Ask'
      method='post'
      action={action}
    >
      <Form.Field>
        <Form.Line>
          <Field
            className='Home_Field'
            id={id}
            name='say'
            required
            maxLength={4000}
            {...copy.attr('placeholder', hint)}
            {...copy.attr('aria-label', 'home.story.ask')}
          />
          <Button
            className='Home_Build'
            mod='go'
            type='submit'
            data-cta={cta}
            {...copy.text(go)}
          />
        </Form.Line>
      </Form.Field>
    </Form>
  )
}

/** The hero yak's run, as yak.js plays it: a step a click, each with its
 * line, and the start step with the words it types and what it says when
 * the box already holds the person's own. */
let YakRun = ({ copy }: { copy: Copy }): ReactElement => (
  <ol className='Home_YakRun' data-yak-run='' hidden>
    {RUN.map((step) => (
      <li
        data-pose={step.pose}
        data-ms={step.ms}
        data-act={'act' in step ? step.act : undefined}
      >
        <span data-say='' {...copy.text(`home.yak.${step.pose}`)} />
        {'act' in step && step.act == 'start' && (
          <>
            <span data-had='' {...copy.text(`home.yak.${step.pose}-had`)} />
            <span data-type='' {...copy.text(`home.yak.${step.pose}-type`)} />
          </>
        )}
      </li>
    ))}
  </ol>
)

/** What a person signed in finds under the hero's box in place of Sign up:
 * their own invite code, large enough for a friend to scan off their
 * screen, and what each friend who builds earns them. Its image is filled
 * in once the page knows they are signed in (@yaks/dashboard/site-nav `island`). */
let Invite = ({ copy }: { copy: Copy }): ReactElement => (
  <Card className='Hello_Invite'>
    <a className='Hello_InviteCode' href={managePath('invite')}>
      <img
        data-signed-src={INVITE_CODE}
        width={176}
        height={176}
        {...copy.attr('alt', 'home.hello.invite.code')}
      />
    </a>
    <p className='Hello_InviteWords'>
      <b {...copy.text('home.hello.invite.title')} />
      <span
        className='Note Note-small'
        {...copy.text('home.hello.invite.body', {
          link: (
            <a
              href={managePath('invite')}
              {...copy.text('home.hello.invite.link')}
            />
          ),
        })}
      />
    </p>
  </Card>
)

/** The hero's conversation: the assistant speaks first, and the box under
 * its line is the visitor's answer. It is whole as drawn, a form that posts
 * the words to be built; talk.js keeps the conversation here once they are
 * sent. `go` names the words of the box's button where the page's own button
 * says something else. */
let Talk = (
  { copy, action, go, children }: {
    copy: Copy
    action: string
    go?: string
    children?: ReactNode
  },
): ReactElement => (
  <div className='Home_Talk' data-home-talk=''>
    <div className='Home_TalkLine'>
      <Idle className='Home_TalkWho' base={SITE} size={40} />
      <div className='Home_TalkWords'>
        <b className='Home_TalkName' {...copy.text('home.hello.who')} />
        <p className='Home_TalkSays' {...copy.text('home.hello.says')} />
      </div>
    </div>
    {children}
    <Ask
      copy={copy}
      action={action}
      id='say'
      cta='start'
      go={go ?? 'home.hello.send'}
    />
    <p
      className='Note Note-small Home_TalkNow'
      data-talk-now=''
      role='status'
      hidden
      {...copy.text('home.hello.starting')}
    />
    <p
      className='Note Note-small Home_TalkNow'
      data-talk-refused=''
      role='alert'
      hidden
      {...copy.text('home.hello.refused')}
    />
    <p className='Note Note-small Home_TalkNow' data-talk-app='' hidden>
      <a href='#say' target='_blank' {...copy.text('home.hello.app')} />
    </p>
    <Form
      className='Home_Keep'
      method='post'
      action='/login'
      data-talk-keep=''
      data-private=''
      hidden
    >
      <Form.Field>
        <Form.Label
          htmlFor='keep-email'
          {...copy.text('home.hello.keep.label')}
        />
        <Form.Line>
          <Field
            className='Home_Field'
            id='keep-email'
            name='address'
            type='email'
            required
            autocomplete='email'
            {...copy.attr('placeholder', 'home.hello.keep.hint')}
          />
          <Button mod='go' type='submit' {...copy.text('home.hello.keep.go')} />
        </Form.Line>
      </Form.Field>
      <Form.Hidden name='return' value='' />
    </Form>
    <p
      className='Note Note-small Home_TalkNow'
      data-talk-kept=''
      role='status'
      hidden
      {...copy.text('home.hello.keep.done')}
    />
  </div>
)

// A hero that opens with a game: the game, the heading that is the box's
// label, and the box, with nothing between them.
let PlayHero = (
  { copy, action, yak, play }: {
    copy: Copy
    action: string
    yak: ReactNode
    play: Playable
  },
): ReactElement => (
  <section
    className='Hello Story_Hero Story_Hero-play'
    aria-labelledby='hello'
    data-story-step='0'
  >
    <div className='Hello_Copy Home_Words'>
      <Play copy={copy} play={play} />
      <h1 className='Title Title-hero' id='hello'>
        <Form.Label htmlFor='say' {...copy.text('home.hello.title')} />
      </h1>
      <Talk copy={copy} action={action} />
      {yak}
      <YakRun copy={copy} />
      <div className='Sky_End' aria-hidden='true' />
    </div>
  </section>
)

let Hero = (
  { copy, action, yak, works, offer, link }: {
    copy: Copy
    action: string
    yak: ReactNode
    link?: Landing['link']
    works: boolean
    offer?: boolean
  },
): ReactElement => (
  <section
    className='Hello Story_Hero'
    aria-labelledby='hello'
    data-story-step='0'
  >
    <div className='Hello_Copy Home_Words'>
      <p className='Hello_Kicker' {...copy.text('home.hello.kicker')} />
      <h1 className='Title Title-hero' id='hello'>
        {link
          ? <span {...copy.text('home.hello.title')} />
          : <Form.Label htmlFor='say' {...copy.text('home.hello.title')} />}
      </h1>
      <p
        className='Note Note-lead Home_Lead'
        {...copy.text('home.story.lead')}
      />
      {link
        ? (
          <div className='Home_Ask Home_Ask-hero'>
            <Talk copy={copy} action={action} go='home.hello.send' />
            <Button
              className='Home_Build'
              mod='go'
              href={link.href}
              data-cta={link.cta}
              {...copy.text('home.hello.go')}
            />
          </div>
        )
        : (
          <>
            <Talk copy={copy} action={action} />
            <p
              className='Note Note-small Home_Lead Home_Bring'
              {...copy.text('home.hello.connect', {
                agent: (
                  <a
                    href={managePath('agents')}
                    data-cta='connect'
                    {...copy.text('home.hello.agent')}
                  />
                ),
              })}
            />
            <p
              className='Note Note-small Home_Lead Hello_SignUp'
              {...copy.text('home.hello.first', {
                signup: (
                  <a
                    href='/login'
                    {...warmed('/login')}
                    data-cta='signup'
                    {...copy.text('home.hello.signup')}
                  />
                ),
              })}
            />
            <Invite copy={copy} />
          </>
        )}
      {offer && (
        <p className='Note Home_Lead'>
          <b {...copy.text('home.hello.offer')} />
        </p>
      )}
      <p
        className='Note Note-small Home_Lead'
        {...copy.text('home.hello.note', {
          price: <a href='#cost' {...copy.text('home.hello.price')} />,
        })}
      />
      {works && (
        <div className='Home_Works'>
          <span {...copy.text('home.story.works')} />
          <Services short />
          <a href='#integrations' {...copy.text('home.story.more')} />
        </div>
      )}
      {yak}
      <YakRun copy={copy} />
      <div className='Sky_End' aria-hidden='true' />
    </div>
  </section>
)

// The features' tabs, in a row that scrolls when they don't fit. On a narrow
// page, where no yak holds a sign up in the margin, the row ends with a
// button back to the hero's box (story.js `toBox`), so the box is one tap
// away all the way down the features. A chevron
// at each end that has more says so, and scrolls it (story.js `navigation`);
// keyboard focus scrolls the row on its own, so the chevrons stay out of it.
let FeatureNav = (
  { copy, landing }: { copy: Copy; landing: Landing },
): ReactElement => (
  <nav
    className='Home_Contents'
    {...copy.attr('aria-label', 'home.story.features')}
  >
    <div className='Home_Strip'>
      <ul className='Home_Jumps' data-feature-nav=''>
        {[...landing.features, 'pricing' as const].map((turn, i) => (
          <li className='Home_Jump'>
            <a
              className='Home_JumpLink'
              href={`#${turn == 'pricing' ? 'cost' : FEATURES[turn].section}`}
              data-feature-link={i}
              aria-current={i == 0 ? 'location' : undefined}
            >
              <Icon of={turn == 'pricing' ? priceTag : ICONS[turn]} />
              <span {...copy.text(`home.story.turn.${turn}.short`)} />
            </a>
          </li>
        ))}
      </ul>
      <IconButton
        mod='quiet'
        className='Home_StripStep Home_StripStep-earlier'
        of={chevronLeft}
        label='Earlier features'
        data-strip-step='-1'
        tabIndex={-1}
      />
      <IconButton
        mod='quiet'
        className='Home_StripStep Home_StripStep-later'
        of={chevronRight}
        label='More features'
        data-strip-step='1'
        tabIndex={-1}
      />
    </div>
    <Button
      className='Home_ToBox'
      mod='go'
      href={landing.link?.href ?? '#say'}
      data-cta='tabs'
      {...copy.text('home.hello.go')}
    />
  </nav>
)

let Features = (
  { copy, landing }: { copy: Copy; landing: Landing },
): ReactElement => (
  <div className='Home_Features' id='examples'>
    {landing.features.slice(1).map((turn, j) => {
      let i = j + 1, key = `home.story.turn.${turn}`
      let { section, poses, points } = FEATURES[turn]
      let title = turn == 'email' ? 'email-in' : `title-${turn}`
      return (
        <section
          className='Home_Feature'
          id={section}
          aria-labelledby={title}
          data-story-step={i}
          data-story-pose={poses.join(' ')}
        >
          <h2 className='Title Home_FeatureTitle' id={title}>
            <span className='Home_Icon'>
              <Icon of={ICONS[turn]} />
            </span>
            <span {...copy.text(`${key}.heading`)} />
            <img
              className='Home_SectionYak'
              data-section-yak=''
              src='/mascot/idle-rest-128-1x.webp'
              alt=''
              width='80'
              height='80'
              loading='lazy'
            />
          </h2>
          <div className='Home_FeatureWords'>
            <p className='Note' {...copy.text(`${key}.body`)} />
            {points.length > 0 && (
              <ul className='Home_FeatureList'>
                {points.map((n) => (
                  <li key={n} {...copy.text(`${key}.point${n}`)} />
                ))}
              </ul>
            )}
          </div>
          {turn == 'change' && <Change copy={copy} />}
          {turn == 'team' && <People copy={copy} />}
          {turn == 'connect' && (
            <div className='Home_Connection'>
              <Services />
              <a
                href='/integrations'
                {...copy.text('home.story.connections')}
              />
            </div>
          )}
          {pictured(turn) && (
            <Scene id={turn} demos={landing.demos} scenes={landing.scenes} />
          )}
        </section>
      )
    })}
  </div>
)

let Details = (
  { copy, questions }: { copy: Copy; questions: readonly string[] },
): ReactElement => (
  <div className='Home_Details'>
    <section className='Home_Detail' aria-labelledby='assistant'>
      <h2
        className='Title'
        id='assistant'
        {...copy.text('home.story.assistant.title')}
      />
      <p
        className='Note'
        {...copy.text('home.story.assistant.body', {
          agent: (
            <Copyable
              what='the connector address'
              go={{ 'data-copy-link': '' }}
            >
              yaks.app/agent
            </Copyable>
          ),
        })}
      />
      <a href='/agent' {...copy.text('home.story.assistant.more')} />
    </section>
    <section className='Home_Detail' aria-labelledby='questions'>
      <h2
        className='Title'
        id='questions'
        {...copy.text('home.story.faq.title')}
      />
      {questions.map((topic) => (
        <Card as='details' className='Home_Question'>
          <summary
            className='Home_Summary'
            {...copy.text(`home.story.faq.${topic}.question`)}
          />
          <p
            className='Note'
            {...copy.text(`home.story.faq.${topic}.answer`)}
          />
        </Card>
      ))}
    </section>
    <section className='Home_Detail' aria-labelledby='made'>
      <h2 className='Title' id='made' {...copy.text('home.story.company')} />
      <p
        className='Note'
        {...copy.text('home.made.us.detail', {
          mail: <a href='mailto:hello@yaks.app'>hello@yaks.app</a>,
        })}
      />
    </section>
  </div>
)

/** A landing page's conversation and the feature sections it illustrates,
 * the home page's unless the page tells its own. */
export let Story = (
  { copy, action, yak, plans, landing = HOMEPAGE }: {
    copy: Copy
    action: string
    yak: ReactNode
    plans: ReactNode
    landing?: Landing
  },
): ReactElement => (
  <div className='Home_Story' data-story=''>
    <div className='Home_SkySpace' aria-hidden='true'>
      <span className='Home_MoonSlot' data-moon-at='' />
    </div>
    <div className='Home_Desk'>
      {landing.play
        ? <PlayHero copy={copy} action={action} yak={yak} play={landing.play} />
        : (
          <Hero
            copy={copy}
            action={action}
            yak={yak}
            works={landing.features.includes('connect')}
            offer={landing.offer}
            link={landing.link}
          />
        )}
      <FeatureNav copy={copy} landing={landing} />
      <aside className='Home_Demo' aria-label='Example' data-story-demo=''>
        <Phone told={landing} />
        <Picks demos={landing.demos} />
      </aside>
      <Features copy={copy} landing={landing} />
    </div>
    <div className='Home_After'>
      <div className='Home_Pricing' data-story-step=''>
        {plans}
        <Card
          mark={<Icon of={gift} className='Home_Gift' />}
          title={<span {...copy.text('home.story.pricing.reward.title')} />}
          subtitle={<span {...copy.text('home.story.pricing.reward.body')} />}
          empty
        />
      </div>
      <Details copy={copy} questions={landing.questions} />
    </div>
  </div>
)

let COLUMNS = [
  ['product', [
    ['features', '/#how'],
    ['integrations', '/integrations'],
    ['gallery', '/gallery'],
    ['pricing', '/pricing'],
    ['sign-in', '/login'],
  ]],
  ['audience', [
    ['churches', '/churches'],
    ['organizations', '/organizations'],
    ['townships', '/townships'],
    ['games', '/games'],
    ['clubs', '/clubs'],
  ]],
  ['help', [['help', '/help'], ['docs', '/docs'], ['agent', '/agent'], [
    'operator',
    '/operator',
  ]]],
  ['company', [
    ['blog', '/blog'],
    ['terms', '/terms'],
    ['privacy', '/privacy'],
    [
      'acceptable-use',
      '/acceptable-use',
    ],
    ['cookies', '/cookies'],
  ]],
] as const

// The footer's page answered per person, which a look ahead would ask to
// sign somebody in for. Every other one is the same for everyone and kept at
// the edge, where few visit it, so the page warms it (`warmAhead`) before a
// press waits for it to be drawn. So is a stranger's sign-in card; identity.ts
// answers a look ahead at it for nobody else, so it signs nobody in.
let PERSONAL = ['/agent']
let warmed = (href: string): Record<string, string> =>
  !href.includes('#') && !PERSONAL.includes(href) ? { [WARM]: href } : {}

/** Monthly or Yearly: which price the plan cards beside it show. The kit's
 * pills as radios, so it turns them with no script: the site's sheet shows
 * what a card says for the chosen interval (`Per`). Monthly until a visitor
 * chooses. */
export let Billing = ({ copy }: { copy: Copy }): ReactElement => (
  <Pills
    className='Billing'
    role='radiogroup'
    {...copy.attr('aria-label', 'home.cost.billing.label')}
  >
    {(['month', 'year'] as const).map((per) => (
      <Pills.Item key={per}>
        <Pills.Input
          type='radio'
          name='billing'
          value={per}
          defaultChecked={per == 'month'}
        />
        <span {...copy.text(`home.cost.billing.${per}`)} />
      </Pills.Item>
    ))}
  </Pills>
)

// What a card says for one billing interval, shown while the Billing
// switch beside it says that interval.
let Per = (
  { per, children }: { per: Interval; children: ReactNode },
): ReactElement => (
  <span data-per={per}>{children}</span>
)

// A paid plan's list price at an interval, and what it is charged per.
let ListPrice = ({ copy, plan, per }: {
  copy: Copy
  plan: Tier
  per: Interval
}): ReactElement => (
  <>
    {amount(planAmount(plan, per))}{' '}
    <Offer.Per {...copy.text(`home.cost.${per == 'year' ? 'year' : 'per'}`)} />
  </>
)

/** The monthly list price on a public plan card, and on a card the Billing
 * switch turns (`yearly`), the yearly one too. */
export let PublicPlanPrice = ({ copy, plan, yearly }: {
  copy: Copy
  plan: Tier
  yearly?: boolean
}): ReactElement => (
  <Offer.Price>
    {plan == 'free'
      ? NAMES.free
      : yearly
      ? (['month', 'year'] as const).map((per) => (
        <Per key={per} per={per}>
          <ListPrice copy={copy} plan={plan} per={per} />
        </Per>
      ))
      : <ListPrice copy={copy} plan={plan} per='month' />}
  </Offer.Price>
)

/** The one-time grant in the public card's words. */
export let PublicPlanCredit = (
  { copy, plan }: { copy: Copy; plan: Tier },
): ReactElement => (
  <span
    {...copy.text(`home.cost.${plan}.credit`, {
      credit: <span>{buildingCredit(plan)}</span>,
    })}
  />
)

/** The comparison price on a public card, or the free plan's note; on a
 * paid card the Billing switch turns (`yearly`), what paying by the year
 * saves, beside the yearly price. */
export let PublicPlanNote = ({ copy, plan, at, yearly }: {
  copy: Copy
  plan: Tier
  at?: string
  yearly?: boolean
}): ReactElement => {
  let note = at ?? `home.cost.${plan}.note`
  if (plan == 'free') {
    return <Offer.Note className='Note Note-small' {...copy.text(note)} />
  }
  let year = { year: <span>{planPrice(plan, 'year')}</span> }
  if (!yearly) {
    return <Offer.Note className='Note Note-small' {...copy.text(note, year)} />
  }
  return (
    <Offer.Note className='Note Note-small'>
      <Per per='month'>
        <span {...copy.text(note, year)} />
      </Per>
      <Per per='year'>
        <span
          {...copy.text(`home.cost.${plan}.saving`, {
            saving: <span>{amount(planSaving(plan))}</span>,
          })}
        />
      </Per>
    </Offer.Note>
  )
}

// Whether a card's line is something its plan includes only when paid by
// the year, read from what the plan includes each way: an included domain's
// renewal (plans.ts DOMAIN_CREDIT).
let yearOnly = (plan: Tier, item: string) =>
  item == 'renewal' && !domainCredit(plan, 'month') &&
  domainCredit(plan, 'year') > 0

/** The same plan card on the home and pricing pages, with room for a page's
 * selection of features. Its price and note turn with the Billing switch
 * beside it, and a line its plan includes only by the year shows, marked,
 * in the yearly view alone. */
export let Plan = (
  { copy, plan, items, slots, cta }: {
    copy: Copy
    plan: Tier
    items: readonly string[]
    slots?: Record<string, ReactElement>
    cta?: string
  },
): ReactElement => {
  let at = `home.cost.${plan}`
  let free = plan == 'free'
  return (
    <Offer as='div' mod={!free && plan}>
      <PublicPlanPrice copy={copy} plan={plan} yearly />
      <PublicPlanNote copy={copy} plan={plan} yearly />
      <Offer.List>
        <Offer.Credit>
          <Icon className='Plan_CreditIcon' of={gift} />
          <PublicPlanCredit copy={copy} plan={plan} />
        </Offer.Credit>
        {Object.values(planFacts(plan)).map((fact) => (
          <Offer.Item key={fact}>{fact}</Offer.Item>
        ))}
        {items.map((item) =>
          yearOnly(plan, item)
            ? (
              <Offer.Item key={item} data-per='year'>
                <span {...copy.text(`${at}.${item}`, slots)} />{' '}
                <Offer.Mark {...copy.text('home.cost.billing.year')} />
              </Offer.Item>
            )
            : <Offer.Item key={item} {...copy.text(`${at}.${item}`, slots)} />
        )}
      </Offer.List>
      <Button
        mod='go'
        href={free ? '/login' : GET_PLAN}
        {...free ? warmed('/login') : {}}
        data-cta={cta}
        {...copy.text(`${at}.go`)}
      />
    </Offer>
  )
}

export let StoryFooter = (
  { copy, action, yak, link }: {
    copy: Copy
    action: string
    yak: ReactNode
    link?: Landing['link']
  },
): ReactElement => (
  <footer className='Foot Home_Foot'>
    <div className='Home_FootLead' id='join'>
      {yak}
      <div className='Home_Join'>
        <h2 className='Title' {...copy.text('home.join.title')} />
        {link
          ? (
            <Button
              mod='go'
              href={link.href}
              data-cta='join'
              {...copy.text('home.hello.go')}
            />
          )
          : <Ask copy={copy} action={action} id='join-say' cta='join' />}
        <p className='Note Note-small' {...copy.text('home.join.note')} />
      </div>
    </div>
    <nav
      className='Home_FootLinks'
      {...copy.attr('aria-label', 'home.story.footer.label')}
    >
      {COLUMNS.map(([column, links]) => (
        <div className='Home_FootColumn'>
          <h2
            className='Home_FootTitle'
            {...copy.text(`home.story.footer.${column}`)}
          />
          <ul className='Home_FootList'>
            {links.map(([name, href]) => (
              <li>
                <a
                  className='Foot_Link'
                  href={href}
                  {...warmed(href)}
                  {...copy.text(`home.story.footer.links.${name}`)}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
    <div className='Home_FootBy'>
      <p {...copy.text('frame.foot.by')} />
      <a className='Foot_Link' href='mailto:hello@yaks.app'>hello@yaks.app</a>
    </div>
  </footer>
)
