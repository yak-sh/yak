/**
 * What the admin's Visits page reads: the platform's tally of views and, from
 * the directory, the spaces and apps it names (./admin-visits-view.ts draws
 * them).
 *
 * @module
 */
import { createElement as h } from 'react'
import { line } from '@yaks/query'
import { Form } from '@yaks/ui/Form'
import { caught } from '@yaks/workerd/defects'
import { type AdminView, adminView } from '@yaks/dashboard/admin-nav'
import { type Places, platformVisits, type Tallied } from './admin-visits.ts'
import { adminVisitsSearch, adminVisitsView } from './admin-visits-view.ts'
import type { Row } from '@yaks/platform/directory-row'
import {
  appSpace,
  byEid,
  keyed,
  type Reads,
} from '@yaks/platform/directory-types'
import { ADMIN } from '@yaks/platform/routes'
import { botTabs } from './visits-view.ts'

/** Every space's and app's visits together (./admin-visits.ts), from `read`,
 * the host's one platform-wide read of its analytics (null where they are not
 * switched on), never a read a space. A test space's are counted apart. */
export let visitsPage = async (
  dir: Reads,
  read: Promise<Tallied> | null,
  bots: boolean,
): Promise<AdminView> => {
  let tallied = read && await read.catch((e) => {
    caught(e, { request: 'admin visits' })
    return e instanceof Error ? e : new Error(String(e))
  })
  let counted = tallied && !(tallied instanceof Error) ? tallied : null
  let places = await placesOf(dir, counted)
  return adminView(
    {
      title: 'Visits',
      search: counted && adminVisitsSearch(),
      tabs: counted && botTabs(bots, 'page'),
    },
    tallied instanceof Error
      ? h(Form.Hint, null, `Visits could not be counted: ${tallied.message}`)
      : adminVisitsView(
        tallied && platformVisits(tallied, places, bots),
        ADMIN,
        bots,
      ),
  )
}

/** The spaces and apps the analytics named, read by key: a space by the slug
 * its views were served under, an app by its eid and its space by its own. */
export let placesOf = async (
  dir: Reads,
  t: Tallied | null,
): Promise<Places> => {
  let apps = await keyed<Row>(
    dir,
    t?.apps.map((r) => r.app) ?? [],
    (some) => line`.entity.eid=${some}&.app&.fields=app.slug,app.space`,
  )
  let fields = ['space.slug', 'space.test']
  let spaces = [
    ...byEid(
      await keyed<Row>(
        dir,
        t?.daily.map((r) => r.space) ?? [],
        (some) => line`.space.slug=${some}&.fields=${fields}`,
      ),
      await keyed<Row>(
        dir,
        apps.map(appSpace),
        (some) => line`.entity.eid=${some}&.space&.fields=${fields}`,
      ),
    ).values(),
  ]
  return {
    spaces: spaces.map((r) => ({
      eid: r.entity.eid,
      slug: r.space!.slug ?? '',
      test: !!r.space!.test,
    })),
    apps: apps.map((r) => ({
      eid: r.entity.eid,
      slug: r.app!.slug ?? '',
      space: appSpace(r),
    })),
  }
}
