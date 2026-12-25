/**
 * What the account page of a person with no space shows beside their profile
 * (D-523): the apps they use, each linking back to it, and the one button that
 * makes them a yaks.app customer. Such a person came for somebody's app, so
 * there is no side of spaces and no Operator.
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import { Card } from '@yaks/ui/Card'
import { Form } from '@yaks/ui/Form'
import { Rows } from '@yaks/ui/Rows'
import type { Shared } from '@yaks/dashboard/account-rows'
import { appTile } from '@yaks/dashboard/app-tile'
import { empty, send } from '@yaks/dashboard/page-parts'
import { managePath } from '@yaks/platform/routes'

/** The field the start button posts to the account page. */
export let START = 'start'

/** The `apps` the person uses, each under the zone `apex`. */
export let usedApps = (apps: Shared[], apex: string): Kids =>
  h(
    Card,
    { key: 'apps', title: 'Apps you use' },
    apps.length
      ? h(
        Rows,
        { as: 'ul' },
        apps.map((a) => {
          let host = `${a.space}.${apex}`
          return appTile(
            { eid: a.eid, slug: a.slug, title: a.title },
            { at: `https://${host}`, host },
          )
        }),
      )
      : empty(
        'No apps yet',
        h(
          'p',
          null,
          'An app is listed here once you do something in it, such as placing an order.',
        ),
      ),
  )

/** Make the person's space and open its Operator, as a sign-up does. */
export let startBuilding = (): Kids =>
  h(
    Card,
    { key: 'start', title: 'Build your own apps' },
    h(
      'p',
      null,
      'Describe an app to your Operator and share it from your own space.',
    ),
    h(
      Form,
      { method: 'post', action: managePath('profile') },
      h(Form.Hidden, { name: START, value: '1' }),
      send('Start building on yaks.app'),
    ),
  )
