import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import {
  extractAstraStartPayload,
  sendAstraStartConfirmation,
  type AstraStartEvent,
} from '../src/services/astraStartCallbackClient.js'

const payload = `astra_${'A'.repeat(32)}`

interface MockRequest {
  request: IncomingMessage
  response: ServerResponse<IncomingMessage>
  body: string
}

async function withMockServer(
  handler: (request: MockRequest) => void,
  run: (endpoint: string) => Promise<void>,
): Promise<void> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })
    request.on('end', () => {
      handler({ request, response, body: Buffer.concat(chunks).toString('utf8') })
    })
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')

  try {
    await run(`http://127.0.0.1:${address.port}/api/partners/giftroll/start`)
  } finally {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
  }
}

test('обычный /start и другая реферальная ссылка не считаются ASTRA-запуском', () => {
  assert.equal(extractAstraStartPayload('/start'), null)
  assert.equal(extractAstraStartPayload('/start ref_6869317987'), null)
  assert.equal(extractAstraStartPayload('/start other_123'), null)
})

test('принимает валидный /start astra_…', () => {
  assert.equal(extractAstraStartPayload(`/start ${payload}`), payload)
  assert.equal(extractAstraStartPayload(`/start@Giftrollgamebot ${payload}`), payload)
})

test('callback передаёт три точных поля и отдельный Bearer-ключ', async () => {
  const event: AstraStartEvent = {
    payload,
    telegram_user_id: 6869317987,
    started_at: 1_794_044_651,
  }

  await withMockServer(
    ({ request, response, body }) => {
      assert.equal(request.method, 'POST')
      assert.equal(request.headers.authorization, 'Bearer test-callback-key')
      assert.equal(request.headers['content-type'], 'application/json')
      assert.deepEqual(JSON.parse(body), event)
      response.writeHead(200).end('{"ok":true}')
    },
    async (endpoint) => {
      const result = await sendAstraStartConfirmation(event, 'test-callback-key', { endpoint })
      assert.deepEqual(result, { kind: 'delivered', status: 200 })
    },
  )
})

test('повтор после временной ошибки отправляет те же поля', async () => {
  const event: AstraStartEvent = {
    payload,
    telegram_user_id: 6869317987,
    started_at: 1_794_044_651,
  }
  const bodies: string[] = []
  let attempts = 0

  await withMockServer(
    ({ response, body }) => {
      attempts += 1
      bodies.push(body)
      response.writeHead(attempts === 1 ? 503 : 200).end()
    },
    async (endpoint) => {
      const first = await sendAstraStartConfirmation(event, 'test-callback-key', { endpoint })
      const second = await sendAstraStartConfirmation(event, 'test-callback-key', { endpoint })
      assert.equal(first.kind, 'retry')
      assert.deepEqual(second, { kind: 'delivered', status: 200 })
    },
  )

  assert.equal(attempts, 2)
  assert.equal(bodies[0], bodies[1])
  assert.deepEqual(JSON.parse(bodies[0]), event)
})
