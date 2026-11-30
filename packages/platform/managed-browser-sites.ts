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

/** The site name shown by the browser sign-in controls. */
export let browserSiteTitle = (name: string, title?: string): string =>
  title || SITES.get(name)?.title || name

/** The hosted browser only fills credentials at a site with an enrolled form. */
export let browserSite = (name: string, apex: string): Site | undefined =>
  name == PILOT_ID ? pilotSite(apex) : SITES.get(name)?.site

/** Anchor of the space’s browser access controls for a saved sign-in. */
export let browserLoginAnchor = (connection?: string): string =>
  connection ? `browser-sign-in-${connection}` : 'browser-sign-in'
