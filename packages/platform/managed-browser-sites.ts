import { credentialHosts, type Site, siteOf } from '@yaks/browser/site'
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

/** A site a person enrolled on their integration (@yaks/connections
 * `browser`), where every host its sign-in sends the credential to is one
 * of the integration's; none where any is outside them. */
export let enrolledSite = (
  integration?: { browser?: unknown; hosts: readonly string[] },
): Site | undefined => {
  if (!integration?.browser) return
  let site = siteOf(integration.browser)
  return credentialHosts(site).every((host) => integration.hosts.includes(host))
    ? site
    : undefined
}

/** The hosted browser only fills credentials at a site with an enrolled form:
 * one the platform built, or one its integration enrolls as data. */
export let browserSite = (
  name: string,
  apex: string,
  integration?: { browser?: unknown; hosts: readonly string[] },
): Site | undefined =>
  name == PILOT_ID
    ? pilotSite(apex)
    : SITES.get(name)?.site ?? enrolledSite(integration)
