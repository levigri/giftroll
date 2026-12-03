import 'dotenv/config'
import { env } from '../src/config/env.js'

const endpoint = 'https://178.157.91.223.sslip.io/api/partners/giftroll/ready'

async function main(): Promise<void> {
  if (!env.GIFTROLL_CALLBACK_KEY) {
    throw new Error('GIFTROLL_CALLBACK_KEY is not configured')
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GIFTROLL_CALLBACK_KEY}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
    signal: AbortSignal.timeout(8_000),
  })
  const responseText = await response.text()
  console.log(`ASTRA /ready: HTTP ${response.status}`)
  if (responseText) console.log(responseText)
  if (!response.ok) process.exitCode = 1
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error'
  console.error(`[ASTRA] /ready failed: ${message}`)
  process.exitCode = 1
})
