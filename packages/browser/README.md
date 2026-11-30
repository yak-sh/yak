# @yaks/browser

`@yaks/browser` controls an isolated browser through a narrow action interface.
The host supplies a browser driver, a credential resolver and a clock. Each site
declares its login form, permitted destinations, sign-in challenge and safe
page. The controller serializes browser work and pauses agent input and
observations while signing in or when a person has control.

`@yaks/browser/cloudflare` implements the driver with Browser Run and uses
Puppeteer privately. `@yaks/browser/session` handles the lifetime of one-off
browser visits.
