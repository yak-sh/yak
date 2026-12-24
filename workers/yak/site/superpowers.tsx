/** @jsxImportSource react */
// The landing page for people who already make things with Claude, ChatGPT
// or another AI (variant.ts `superpowers`): @yaks/platform/home's
// `Superpowers` in the site's frame, with the site's yak, address and plans.
// Only its own address shows it, which is where an ad for them points.
import { SUPERPOWERS, Superpowers as Told } from '@yaks/platform/home'
import { Sky, Walk } from '@yaks/platform/home/sky'
import { attr, text } from './copy.ts'
import { Page, SiteYak, Yours } from './frame.tsx'
import { Cost } from './home.tsx'

/** Where the page lives. */
export let PATH = SUPERPOWERS

export let Superpowers = () => (
  <Page
    copy='superpowers'
    path={PATH}
    kind='Home'
    head={
      <>
        <script src='cta.js' defer />
        <Walk />
      </>
    }
    before={<Sky />}
  >
    <Told
      copy={{ attr, text }}
      yak={
        <div className='Hello_Yak' data-wander=''>
          <SiteYak className='Wander_Image' />
        </div>
      }
      yours={<Yours />}
      plans={<Cost />}
    />
  </Page>
)
