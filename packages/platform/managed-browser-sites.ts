import type { Site } from '@yaks/browser/site'
import { PILOT_ID, pilotSite } from './managed-browser-pilot.ts'

let ARKIVDIGITAL: Site = {
  origin: 'https://app.arkivdigital.se',
  dependencies: ['https://api.production.arkivdigital.se'],
  pages: ['/'],
  login: {
    path: '/login',
    form: 'form:has(#email):has(#password)',
    submit: '/login',
    endpoint: 'https://api.production.arkivdigital.se/api/v1/tokens',
    follow: {
      method: 'PATCH',
      url:
        'https://api.production.arkivdigital.se/api/v1/tokens/activate_pending',
    },
    username: '#email',
    password: '#password',
    button: 'button.login-button',
  },
  signedIn: {
    path: '/',
    marker: 'nav.sidebar',
    cookies: [],
    storage: ['ember_simple_auth-session'],
  },
}

let SITES = new Map([['arkivdigital', {
  title: 'ArkivDigital',
  site: ARKIVDIGITAL,
}]])

/** A run that loads an extension build and signs in to no site. */
export let EXTENSION_ID: string = 'extension'

/** An extension run's web pages are the platform's own, with nothing to sign
 * in to: its tabs reach only the platform's origin, beside the extension's
 * own pages. */
export let extensionSite = (apex: string): Site => ({
  origin: `https://${apex}`,
  pages: ['/'],
  signedIn: { path: '/', marker: 'body', cookies: [] },
})

/** The site name shown by the browser sign-in controls. */
export let browserSiteTitle = (name: string, title?: string): string =>
  title || SITES.get(name)?.title || name

/** The hosted browser only fills credentials at a site with an enrolled form. */
export let browserSite = (name: string, apex: string): Site | undefined =>
  name == PILOT_ID ? pilotSite(apex) : SITES.get(name)?.site
