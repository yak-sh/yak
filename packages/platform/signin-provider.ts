// Sign-in provider presentation and the route the provider's button opens.
import type { SigninProvider } from './signin-rules.ts'
export type Offered = { name: SigninProvider; title: string; logo: string }
export let beginPath = (name: SigninProvider): string => `/login/${name}`
