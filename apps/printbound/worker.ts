import type { Environment as Printing } from '@yaks/print/runtime'
import { SERVICE } from '@yaks/print/service'
import { InputError } from '@yaks/print/refusal'
import { DocumentInputError } from '@yaks/print/document'
import { sparkDoor } from '@yaks/print/spark'
import { REFUND } from '@yaks/print/refund-offer'
import { storybook } from './storybook.ts'
import { site } from './site.ts'
import { seller } from './request.ts'
import { relative } from '@yaks/store/request'
import { saying, timed } from './timing.ts'

/** The worker's bindings: its graph and Lulu connection (@yaks/print), the
 * draft desk and its released files. */
export type Environment = Printing & {
  STORE: { fetch: (path: string, init?: RequestInit) => Promise<Response> }
  FILES: { fetch: (path: string, init?: RequestInit) => Promise<Response> }
}

export default {
  async fetch(request: Request, env: Environment) {
    let spans: string[] = [], at = performance.now()
    let response = await answer(request, timed(env, BINDINGS, spans))
    return response && saying(response, spans, performance.now() - at)
  },
}

let BINDINGS = ['APP', 'FILES', 'STORE']

let answer = async (request: Request, env: Environment) => {
  try {
    request = relative(request)
    let path = new URL(request.url).pathname
    if (path === '/service/spark') return await sparkDoor(request, env.APP)
    if (path === '/service/storybook_guide') {
      let book = request.body ? await request.json().catch(() => null) : {}
      if (!book || typeof book !== 'object' || Array.isArray(book)) {
        throw new InputError('Give the picture book details as an object.')
      }
      return new Response(storybook(book))
    }
    if (path === '/service/print_options') {
      let choice = request.body ? await request.json().catch(() => null) : {}
      if (!choice || typeof choice !== 'object' || Array.isArray(choice)) {
        throw new InputError('Give the choices as an object.')
      }
      let { options } = await import('./options.ts')
      return Response.json(options(choice))
    }
    if (path === '/author' || path.startsWith('/photos/')) {
      let { authorDoor } = await import('./author.ts')
      return await authorDoor(request, env)
    }
    if (path === '/make-your-book' && request.method === 'POST') {
      let { intakeDoor } = await import('./intake.ts')
      return await intakeDoor(request, env)
    }
    if (
      [
        '/commissions',
        '/service/custom_books',
        '/service/custom_paid',
        '/service/custom_discard',
      ]
        .includes(path)
    ) {
      let { commissionDoor } = await import('./commission-door.ts')
      return await commissionDoor(request, env)
    }
    if (path === '/preview') {
      let { previewDoor } = await import('./preview.ts')
      return await previewDoor(request, env)
    }
    if (path === '/checkout' || path === '/service/share_checkout') {
      let { checkoutDoor, shareDoor } = await import('./checkout.ts')
      return await (path === '/checkout' ? checkoutDoor : shareDoor)(
        request,
        env,
      )
    }
    if (SERVICE.test(path)) {
      let [{ printService }, { runtime }] = await Promise.all([
        import('@yaks/print/service'),
        import('@yaks/print/runtime'),
      ])
      return await printService(request, await runtime(env, seller(request)))
    }
    if (path === '/' + REFUND) {
      let { refund } = await import('./refund.ts')
      return await refund(request, env)
    }
    if (path == '/receipt') {
      let { receiptPage } = await import('./receipt.ts')
      return await receiptPage(request, env)
    }
    let page = await site(request, env)
    if (page) return page
    let [{ legacyPage }, { store }, { storefront }] = await Promise.all([
      import('./legacy.ts'),
      import('@yaks/store'),
      import('./storefront.ts'),
    ])
    return await legacyPage(request, store(env.APP)) ??
      await storefront(request, env, async (name, args) => {
        let [{ caller, commands }, { runtime }] = await Promise.all([
          import('@yaks/print/service'),
          import('@yaks/print/runtime'),
        ])
        return commands(await runtime(env, seller(request)))(
          name,
          args,
          caller(request),
        )
      }) ??
      new Response('not found', { status: 404 })
  } catch (error) {
    if (error instanceof InputError || error instanceof DocumentInputError) {
      return Response.json({ error: { message: error.message } }, {
        status: 400,
      })
    }
    throw error
  }
}
