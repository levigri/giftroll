import { env } from '../config/env.js'
import { prisma } from '../db/prisma.js'
import {
  extractAstraStartPayload,
  sendAstraStartConfirmation,
  type AstraStartEvent,
} from './astraStartCallbackClient.js'

const CALLBACK_POLL_INTERVAL_MS = 15_000
const CALLBACK_BATCH_SIZE = 20
const BASE_RETRY_DELAY_MS = 5_000
const MAX_RETRY_DELAY_MS = 30 * 60 * 1000

let callbackPoller: ReturnType<typeof setInterval> | undefined
let processingCallbacks = false

export { extractAstraStartPayload }

export async function enqueueAstraStartCallback(
  telegramUpdateId: number,
  event: AstraStartEvent,
): Promise<void> {
  await prisma.astraStartCallback.upsert({
    where: { telegramUpdateId },
    update: {},
    create: {
      telegramUpdateId,
      payload: event.payload,
      telegramUserId: BigInt(event.telegram_user_id),
      startedAt: event.started_at,
    },
  })

  void processPendingAstraStartCallbacks().catch((error: unknown) => {
    console.error('[ASTRA] callback queue processing failed', error)
  })
}

function retryDelay(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) return retryAfterMs
  return Math.min(BASE_RETRY_DELAY_MS * 2 ** Math.max(0, attempt - 1), MAX_RETRY_DELAY_MS)
}

export async function processPendingAstraStartCallbacks(): Promise<void> {
  if (processingCallbacks || !env.GIFTROLL_CALLBACK_KEY) return
  processingCallbacks = true

  try {
    const rows = await prisma.astraStartCallback.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: CALLBACK_BATCH_SIZE,
    })

    for (const row of rows) {
      if (!row.payload || row.telegramUserId === null || row.startedAt === null) {
        await prisma.astraStartCallback.update({
          where: { id: row.id },
          data: {
            status: 'REJECTED',
            payload: null,
            telegramUserId: null,
            startedAt: null,
            lastError: 'missing_event_fields',
            updatedAt: new Date(),
          },
        })
        continue
      }

      const event: AstraStartEvent = {
        payload: row.payload,
        telegram_user_id: Number(row.telegramUserId),
        started_at: row.startedAt,
      }
      const result = await sendAstraStartConfirmation(event, env.GIFTROLL_CALLBACK_KEY)
      const nextAttempt = row.attempts + 1

      if (result.kind === 'delivered') {
        await prisma.astraStartCallback.update({
          where: { id: row.id },
          data: {
            status: 'DELIVERED',
            payload: null,
            telegramUserId: null,
            startedAt: null,
            attempts: nextAttempt,
            lastHttpStatus: 200,
            lastError: null,
            deliveredAt: new Date(),
            updatedAt: new Date(),
          },
        })
        console.info(`[ASTRA] start confirmation delivered (update ${row.telegramUpdateId})`)
        continue
      }

      if (result.kind === 'rejected') {
        await prisma.astraStartCallback.update({
          where: { id: row.id },
          data: {
            status: 'REJECTED',
            payload: null,
            telegramUserId: null,
            startedAt: null,
            attempts: nextAttempt,
            lastHttpStatus: result.status,
            lastError: `http_${result.status}`,
            updatedAt: new Date(),
          },
        })
        console.error(`[ASTRA] start confirmation rejected: HTTP ${result.status} (update ${row.telegramUpdateId})`)
        continue
      }

      await prisma.astraStartCallback.update({
        where: { id: row.id },
        data: {
          attempts: nextAttempt,
          nextAttemptAt: new Date(Date.now() + retryDelay(nextAttempt, result.retryAfterMs)),
          lastHttpStatus: result.status,
          lastError: result.status === null ? 'network_error' : `http_${result.status}`,
          updatedAt: new Date(),
        },
      })
      console.warn(`[ASTRA] temporary callback failure; queued retry (update ${row.telegramUpdateId})`)
    }
  } finally {
    processingCallbacks = false
  }
}

export function startAstraCallbackPoller(): void {
  if (callbackPoller) return
  if (!env.GIFTROLL_CALLBACK_KEY) {
    console.warn('[ASTRA] GIFTROLL_CALLBACK_KEY is not configured; confirmations will remain queued')
  }

  void processPendingAstraStartCallbacks().catch((error: unknown) => {
    console.error('[ASTRA] callback queue processing failed', error)
  })
  callbackPoller = setInterval(() => {
    void processPendingAstraStartCallbacks().catch((error: unknown) => {
      console.error('[ASTRA] callback queue processing failed', error)
    })
  }, CALLBACK_POLL_INTERVAL_MS)
  callbackPoller.unref()
}

export function stopAstraCallbackPoller(): void {
  if (callbackPoller) clearInterval(callbackPoller)
  callbackPoller = undefined
}
