// The tracker Worker's mail providers: the plugins its letters leave through
// and whose notices about them it reads (@yaks/tracker/hosted). An option names
// the Worker's env it is read from when accessed: `{"secret": NAME}` a secret
// or var, `{"binding": NAME}` a binding the Worker holds. The Worker never
// names a provider anywhere else.
import type { Post } from '@yaks/tracker/hosted'
import * as cloudflare from '@yaks/cloudflare-mail/graph'
import * as resend from '@yaks/resend/graph'

export let post: Post = {
  via: 'binding',
  plugins: [
    { use: '@yaks/cloudflare-mail', with: { binding: { binding: 'MAIL' } } },
    {
      use: '@yaks/resend',
      with: {
        token: { secret: 'RESEND_TOKEN' },
        base: { secret: 'RESEND_API' },
        fetch: { binding: 'MAIL_FETCH' },
        receipts: { secret: { secret: 'RESEND_WEBHOOK_SECRET' } },
      },
    },
  ],
  // A Worker holds only the modules it was bundled with.
  facets: {
    '@yaks/cloudflare-mail': cloudflare,
    '@yaks/resend': resend,
  },
}
