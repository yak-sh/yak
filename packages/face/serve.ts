import { createServer, type IncomingMessage } from 'node:http'
import { pipeline, Readable } from 'node:stream'
import { service } from './service.ts'

let handle = service()
let request = (req: IncomingMessage): Request => {
  let body = req.method == 'GET' || req.method == 'HEAD' ? {} : {
    body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
    duplex: 'half',
  }
  return new Request('http://onnx' + req.url, {
    method: req.method,
    headers: new Headers(req.headers as Record<string, string>),
    ...body,
  })
}

let server = createServer(async (req, res) => {
  try {
    let response = await handle(request(req))
    res.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body) {
      pipeline(
        Readable.fromWeb(
          response.body as unknown as Parameters<typeof Readable.fromWeb>[0],
        ),
        res,
        (error) => {
          if (error) console.error('Inference stream failed', error)
        },
      )
    } else res.end()
  } catch (error) {
    console.error('Inference failed', error)
    res.writeHead(500).end('Inference failed')
  }
}).listen(8080, '0.0.0.0')

// The container runs Node as PID 1. Handle Cloudflare's idle stop signal
// explicitly so the server drains its responses and the container exits.
process.once('SIGTERM', () => server.close(() => process.exit(0)))
