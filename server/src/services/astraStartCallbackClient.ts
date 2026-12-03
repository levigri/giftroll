export const ASTRA_START_CALLBACK_URL =
  'https://178.157.91.223.sslip.io/api/partners/giftroll/start'

const REQUEST_TIMEOUT_MS = 8_000
const MAX_RETRY_AFTER_MS = 60 * 60 * 1000

export interface AstraStartEvent {
  payload: string
  telegram_user_id: number
  started_at: number
}

export type AstraStartDeliveryResult =
  | { kind: 'delivered'; status: 200 }
  | { kind: 'retry'; status: number | null; retryAfterMs?: number }
  | { kind: 'rejected'; status: number }

export function extractAstraStartPayload(text: string): string | null {
  const match = /^\/start(?:@Giftrollgamebot)?\s+(astra_[A-Za-z0-9_-]{32})$/i.exec(text.trim())
  return match?.[1] ?? null
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  const milliseconds = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now()
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return undefined
  return Math.min(milliseconds, MAX_RETRY_AFTER_MS)
}

export async function sendAstraStartConfirmation(
  event: AstraStartEvent,
  callbackKey: string,
  options: { endpoint?: string; fetcher?: typeof fetch } = {},
): Promise<AstraStartDeliveryResult> {
  const fetcher = options.fetcher ?? fetch
  try {
    const response = await fetcher(options.endpoint ?? ASTRA_START_CALLBACK_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${callbackKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'))
    try {
      await response.body?.cancel()
    } catch {
      // A response status is authoritative even if its body cannot be discarded.
    }

    if (response.status === 200) return { kind: 'delivered', status: 200 }
    if (response.status === 429 || response.status >= 500) {
      return {
        kind: 'retry',
        status: response.status,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      }
    }
    return { kind: 'rejected', status: response.status }
  } catch {
    return { kind: 'retry', status: null }
  }
}
