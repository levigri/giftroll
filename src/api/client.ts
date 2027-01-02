import type {
  AdminBanUser,
  AdminHistoryResponse,
  AdminTask,
  AdminTransaction,
  AdminUserDetails,
  AdminUserSummary,
  CasesResponse,
  ClaimDepositBonusResponse,
  ClaimDailyResponse,
  ClaimNftResponse,
  DropEvent,
  GameCurrency,
  InventoryItem,
  MeResponse,
  MinesRoundView,
  MonthlyStoryCaseState,
  MultiCaseOpenResponse,
  OpenCaseResponse,
  PvpCurrentResponse,
  PvpGame,
  PvpHistoryEntry,
  PvpJoinResponse,
  PvpRoundView,
  PromoCheckResponse,
  PromoOpenResponse,
  RaidRoundView,
  ReferralStats,
  SellNftResponse,
  SlotSpinView,
  SlotStateView,
  TransactionEntry,
  TasksResponse,
  ClaimTaskResponse,
  ClaimWinterDailyResponse,
  UpgraderResult,
  WinterEventState,
} from './types'
import { getInitData, getStoredRefCode } from '../telegram'

// Keep Vite's local /api proxy in development, but never let production API
// requests fall through to Vercel's SPA rewrite when VITE_API_URL is unset.
const configuredApiBase = import.meta.env.VITE_API_URL?.trim()
const API_BASE = (configuredApiBase || (import.meta.env.PROD ? 'https://giftroll.onrender.com' : '')).replace(/\/+$/, '')

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/**
 * Реферальный код из start_param (localStorage['ref_code']).
 * Прикрепляем его к каждому запросу — сервер сам решает, привязывать ли реферера.
 */
function refHeaders(): Record<string, string> {
  const refCode = getStoredRefCode()
  return refCode ? { 'X-Ref-Code': refCode } : {}
}

export function authHeaders(): Record<string, string> {
  const initData = getInitData().trim()
  if (initData) {
    return { Authorization: `tma ${initData}` }
  }

  if (import.meta.env.DEV) {
    const devId = (import.meta.env.VITE_DEV_TELEGRAM_ID as string | undefined) || '11111111'
    return { 'X-Dev-Telegram-Id': devId }
  }

  return {}
}

async function request<T>(path: string, init?: RequestInit, auth = true): Promise<T> {
  const headers: Record<string, string> = {
    // Telegram WebView кэширует ответы API — гоняем кэш при каждой загрузке.
    'Cache-Control': 'no-cache',
    ...(auth ? authHeaders() : {}),
    ...refHeaders(),
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  }

  if (init?.body !== undefined && init.body !== null) {
    headers['Content-Type'] = 'application/json'
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  })

  if (!res.ok) {
    let errorCode = 'UNKNOWN_ERROR'
    let errorMessage = `HTTP error ${res.status}`

    try {
      const body = await res.json()
      if (body && typeof body === 'object') {
        if (body.code) errorCode = String(body.code)
        if (body.error) errorMessage = String(body.error)
      }
    } catch {
      // not JSON
    }

    throw new ApiError(errorCode, errorMessage, res.status)
  }

  return res.json() as Promise<T>
}

export async function getMe(): Promise<MeResponse> {
  // ref_code НЕ удаляем: он нужен как для повторных запросов, так и для
  // блока диагностики на странице «Друзья». Повторные попытки привязки
  // сервер дедуплицирует кэшем.
  return request<MeResponse>('/api/me')
}

export async function adminSearchUsers(
  q: string,
  sort: 'balance_desc' | 'balance_asc' | 'username_asc' = 'balance_desc',
): Promise<AdminUserSummary[]> {
  return request<AdminUserSummary[]>(`/api/admin/users/search?q=${encodeURIComponent(q)}&sort=${sort}`)
}

export async function adminGetUser(id: string): Promise<AdminUserDetails> {
  return request<AdminUserDetails>(`/api/admin/users/${encodeURIComponent(id)}`)
}

export async function adminGetBans(): Promise<AdminBanUser[]> {
  return request<AdminBanUser[]>('/api/admin/bans')
}

export async function adminSearchUsersForBan(q: string): Promise<AdminBanUser[]> {
  return request<AdminBanUser[]>(`/api/admin/users/ban-search?q=${encodeURIComponent(q)}`)
}

export async function adminBanUser(id: string, reason: string): Promise<AdminBanUser> {
  return request<AdminBanUser>(`/api/admin/users/${encodeURIComponent(id)}/ban`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

export async function adminUnbanUser(id: string): Promise<{ ok: boolean; id: string }> {
  return request<{ ok: boolean; id: string }>(`/api/admin/users/${encodeURIComponent(id)}/unban`, {
    method: 'POST',
  })
}

export async function adminGetRecentTransactions(): Promise<AdminTransaction[]> {
  return request<AdminTransaction[]>('/api/admin/transactions')
}

export async function adminGetHistory(): Promise<AdminHistoryResponse> {
  return request<AdminHistoryResponse>('/api/admin/history')
}

export async function adminGetTasks(): Promise<AdminTask[]> {
  return request<AdminTask[]>('/api/admin/tasks')
}

export async function adminCreateChannelTask(input: {
  channelUsername: string
  reward: number
  maxCompletions: number
  title?: string
}): Promise<AdminTask> {
  return request<AdminTask>('/api/admin/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function adminUpdateTask(
  id: string,
  input: { reward?: number; maxCompletions?: number | null; active?: boolean },
): Promise<AdminTask> {
  return request<AdminTask>(`/api/admin/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export async function toggleBetaMode(enabled: boolean): Promise<{ ok: boolean; isBetaMode: boolean }> {
  return request<{ ok: boolean; isBetaMode: boolean }>('/api/user/beta', {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })
}

export async function getCases(): Promise<CasesResponse> {
  return request<CasesResponse>('/api/cases')
}

export async function openCase(caseId: string, currency: GameCurrency = 'STARS'): Promise<OpenCaseResponse> {
  return request<OpenCaseResponse>('/api/open-case', {
    method: 'POST',
    body: JSON.stringify({ caseId, currency }),
  })
}

export async function openMultiCase(
  caseId: string,
  count: 2 | 5,
  currency: GameCurrency = 'STARS',
): Promise<MultiCaseOpenResponse> {
  return request<MultiCaseOpenResponse>('/api/open-multi-case', {
    method: 'POST',
    body: JSON.stringify({ caseId, count, currency }),
  })
}

/** Публичная лента дропов — без auth-заголовков. */
export async function getDropsFeed(limit = 30): Promise<DropEvent[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
  return request<DropEvent[]>(`/api/drops/feed?limit=${safeLimit}`, undefined, false)
}

export async function getInventory(): Promise<{ items: InventoryItem[] }> {
  return request<{ items: InventoryItem[] }>('/api/inventory')
}

export async function sellNft(id: string): Promise<SellNftResponse> {
  return request<SellNftResponse>(`/api/nft/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export async function claimNft(id: string): Promise<ClaimNftResponse> {
  return request<ClaimNftResponse>(`/api/nft/${encodeURIComponent(id)}/claim`, {
    method: 'POST',
  })
}

export async function claimDaily(): Promise<ClaimDailyResponse> {
  return request<ClaimDailyResponse>('/api/daily-bonus/claim', {
    method: 'POST',
  })
}

export async function getMonthlyStoryCase(): Promise<MonthlyStoryCaseState> {
  return request<MonthlyStoryCaseState>('/api/daily-bonus/monthly-story-case')
}

export async function prepareMonthlyStoryCase(): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/daily-bonus/monthly-story-case/prepare-story', {
    method: 'POST',
  })
}

export async function resetMonthlyStoryTask(): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/daily-bonus/monthly-story-case/reset-story', {
    method: 'POST',
  })
}

/** Подписан ли игрок на канал @NewsGiftRoll (условие бесплатного кейса). */
export async function checkSubscription(): Promise<{ subscribed: boolean }> {
  return request<{ subscribed: boolean }>('/api/daily-bonus/check-subscription', {
    method: 'GET',
  })
}

/** Подготавливает inline-сообщение с баннером для Telegram WebApp.shareMessage. */
export async function prepareTelegramShare(): Promise<{ preparedMessageId: string }> {
  return request<{ preparedMessageId: string }>('/api/telegram/prepare-share', {
    method: 'POST',
  })
}

/** Бонусный кейс за депозит от 200 ⭐: выдаёт приз и списывает одну единицу. */
export async function claimFreeCase(): Promise<ClaimDepositBonusResponse> {
  return request<ClaimDepositBonusResponse>(
    '/api/daily-bonus/claim-deposit',
    {
      method: 'POST',
    },
  )
}

export async function checkPromoCode(code: string): Promise<PromoCheckResponse> {
  return request<PromoCheckResponse>('/api/promo/check', {
    method: 'POST',
    body: JSON.stringify({ code }),
  })
}

export async function openPromoCase(code: string): Promise<PromoOpenResponse> {
  return request<PromoOpenResponse>('/api/promo/open', {
    method: 'POST',
    body: JSON.stringify({ code }),
  })
}

/* ---------- PvP «Рулетка на толпу» ---------- */

/** Текущее лобби (polling раз в секунду). game='ice' — «Айс Арена». */
export async function pvpGetCurrent(
  currency: GameCurrency = 'STARS',
  game: PvpGame = 'pvp',
): Promise<PvpCurrentResponse> {
  return request<PvpCurrentResponse>(`/api/pvp/current?currency=${currency}&game=${game}`)
}

/** Войти в общее лобби со ставкой stars. */
export async function pvpJoin(
  stars: number,
  currency: GameCurrency = 'STARS',
  game: PvpGame = 'pvp',
): Promise<PvpJoinResponse> {
  return request<PvpJoinResponse>('/api/pvp/join', {
    method: 'POST',
    body: JSON.stringify({ stars, currency, game }),
  })
}

/** Докинуть ⭐ к своей ставке, пока раунд открыт. */
export async function pvpAddBet(
  roundId: string,
  extraStars: number,
): Promise<{ ok: boolean; round?: PvpRoundView }> {
  return request<{ ok: boolean; round?: PvpRoundView }>('/api/pvp/add-bet', {
    method: 'POST',
    body: JSON.stringify({ roundId, extraStars }),
  })
}

/** Отменить ожидание соперника и получить обратно свою ставку. */
export async function pvpLeave(
  roundId: string,
): Promise<{ ok: true; currency: GameCurrency; refundedAmount: number; newBalance: number }> {
  return request<{ ok: true; currency: GameCurrency; refundedAmount: number; newBalance: number }>(
    '/api/pvp/leave',
    { method: 'POST', body: JSON.stringify({ roundId }) },
  )
}

/** Последние сыгранные раунды игрока. */
export async function pvpGetHistory(): Promise<PvpHistoryEntry[]> {
  return request<PvpHistoryEntry[]>('/api/pvp/history')
}

/** Общая лента последних PvP-игр всех игроков. */
export async function pvpGetRecent(): Promise<PvpHistoryEntry[]> {
  return request<PvpHistoryEntry[]>('/api/pvp/recent')
}

/* ---------- Апгрейдер ---------- */

/** Ставка ⭐ + NFT на выбранный шанс (1–80%) с целью в виде NFT из кейсов. */
export async function upgraderUpgrade(
  nftIds: string[],
  starsBet: number,
  chance: number,
  targetNftId: string,
  currency: GameCurrency = 'STARS',
): Promise<UpgraderResult> {
  return request<UpgraderResult>('/api/upgrader/upgrade', {
    method: 'POST',
    body: JSON.stringify({ nftIds, starsBet, chance, targetNftId, currency }),
  })
}

/* ---------- «Мины» ---------- */

/** Начать раунд «Мины»: ставка списывается сразу, поле генерирует сервер. */
export async function minesStart(
  bet: number,
  boardDimension: number,
  mineCount: number,
  currency: GameCurrency = 'STARS',
): Promise<MinesRoundView> {
  return request<MinesRoundView>('/api/mines/start', {
    method: 'POST',
    body: JSON.stringify({ bet, boardDimension, mineCount, currency }),
  })
}

/** Открыть клетку в активном раунде. */
export async function minesOpen(roundId: string, cell: number): Promise<MinesRoundView> {
  return request<MinesRoundView>('/api/mines/open', {
    method: 'POST',
    body: JSON.stringify({ roundId, cell }),
  })
}

/** Забрать выигрыш в активном раунде. */
export async function minesCashout(roundId: string): Promise<MinesRoundView> {
  return request<MinesRoundView>('/api/mines/cashout', {
    method: 'POST',
    body: JSON.stringify({ roundId }),
  })
}

/** Незавершённый раунд игрока (если есть). */
export async function minesGetActive(): Promise<{ round: MinesRoundView | null }> {
  return request<{ round: MinesRoundView | null }>('/api/mines/active')
}

/* ---------- «Слоты» ---------- */

/** Состояние слотов: бесплатные спины, общий множитель и таблица выплат. */
export async function slotsGetState(): Promise<SlotStateView> {
  return request<SlotStateView>('/api/slots/state')
}

/** Один спин (или бесплатный спин, если они остались). */
export async function slotsSpin(bet: number, currency: GameCurrency = 'STARS'): Promise<SlotSpinView> {
  return request<SlotSpinView>('/api/slots/spin', {
    method: 'POST',
    body: JSON.stringify({ bet, currency }),
  })
}

/* ---------- «Рейд» ---------- */

/** Текущий рейд (polling). */
export async function raidGetCurrent(currency: GameCurrency = 'STARS'): Promise<{ round: RaidRoundView | null }> {
  return request<{ round: RaidRoundView | null }>(`/api/raid/current?currency=${currency}`)
}

/** Сделать взнос в общий банк рейда. */
export async function raidJoin(
  amount: number,
  currency: GameCurrency = 'STARS',
): Promise<{ ok: true; roundId: string; round: RaidRoundView; newBalance: number }> {
  return request<{ ok: true; roundId: string; round: RaidRoundView; newBalance: number }>('/api/raid/join', {
    method: 'POST',
    body: JSON.stringify({ amount, currency }),
  })
}

/* ---------- Пополнение баланса ---------- */

/** Создаёт инвойс Telegram Stars на amount ⭐. */
export async function depositCreateInvoice(
  amount: number,
): Promise<{ invoiceLink: string; depositId: string; bonusPercent: number }> {
  return request<{ invoiceLink: string; depositId: string; bonusPercent: number }>('/api/deposit/invoice', {
    method: 'POST',
    body: JSON.stringify({ amount }),
  })
}

/** Счёт @CryptoBot (Crypto Pay) на amount ⭐ — открывается в Telegram. */
export async function depositCryptoInvoice(
  amount: number,
): Promise<{ invoiceLink: string; bonusPercent: number }> {
  return request<{ invoiceLink: string; bonusPercent: number }>('/api/deposit/crypto/invoice', {
    method: 'POST',
    body: JSON.stringify({ amount }),
  })
}

/**
 * Депозит в Grams: игрок фиксирует сумму при вводе (`gramsAmount`),
 * сервер принимает её без пересчёта курса.
 */
export async function depositGramsInvoice(
  starsAmount: number,
  gramsAmount: number,
): Promise<{
  depositId: string
  gramsAmount: number
  starsAmount: number
  bonusPercent: number
  receiverAddress: string
}> {
  return request<{
    depositId: string
    gramsAmount: number
    starsAmount: number
    bonusPercent: number
    receiverAddress: string
  }>('/api/deposit/grams/invoice', {
    method: 'POST',
    body: JSON.stringify({ starsAmount, gramsAmount }),
  })
}

/** Точная серверная сумма TON — курс фиксируется на 2 минуты (expiresAt). */
export async function depositGramsQuote(starsAmount: number): Promise<{
  gramsAmount: number
  starsAmount: number
  bonusPercent: number
  expiresAt: string
}> {
  const query = new URLSearchParams({ stars: String(starsAmount) })
  return request<{ gramsAmount: number; starsAmount: number; bonusPercent: number; expiresAt: string }>(
    `/api/deposit/grams/quote?${query.toString()}`,
    { method: 'GET' },
  )
}

/** Базовый курс звёзд ($1.40 за 100 ⭐) и живой курс TON в USD. */
export async function getDepositRates(): Promise<{ starsUsd: number; tonUsd: number }> {
  return request<{ starsUsd: number; tonUsd: number }>('/api/deposit/rates', { method: 'GET' })
}

export async function depositGramsConfirm(
  depositId: string,
  transactionBoc: string,
): Promise<{ ok: boolean; gramsAmount: number }> {
  return request<{ ok: boolean; gramsAmount: number }>('/api/deposit/grams/confirm', {
    method: 'POST',
    body: JSON.stringify({ depositId, transactionBoc }),
  })
}

/** ⚠️ DEV ONLY — мгновенное пополнение без оплаты (только дев-аккаунт). */
export async function depositDevCredit(
  amount: number,
): Promise<{ ok: boolean; amount: number }> {
  return request<{ ok: boolean; amount: number }>('/api/deposit/dev-credit', {
    method: 'POST',
    body: JSON.stringify({ amount }),
  })
}

// TEMPORARY MOCK FOR TESTING - REMOVE BEFORE RELEASE
export async function depositMock50(): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/deposit/mock-50', {
    method: 'POST',
  })
}

export async function withdrawNft(id: string): Promise<{ invoiceLink: string }> {
  return request<{ invoiceLink: string }>(
    `/api/nft/${encodeURIComponent(id)}/withdraw`,
    { method: 'POST' },
  )
}

/* ---------- Рефералка ---------- */

export async function getReferralStats(): Promise<ReferralStats> {
  return request<ReferralStats>('/api/referral/stats')
}

/** История операций по балансу: новые сверху, пачками по `limit`. */
export async function getTransactions(limit = 30): Promise<TransactionEntry[]> {
  return request<TransactionEntry[]>(`/api/transactions?limit=${limit}`)
}

export async function getTasks(): Promise<TasksResponse> {
  return request<TasksResponse>('/api/tasks')
}

export async function checkTask(taskId: string): Promise<void> {
  await request(`/api/tasks/${encodeURIComponent(taskId)}/check`, { method: 'POST' })
}

export async function openTask(taskId: string): Promise<void> {
  await request(`/api/tasks/${encodeURIComponent(taskId)}/open`, { method: 'POST' })
}

export async function getWinterEvent(): Promise<WinterEventState> {
  return request<WinterEventState>('/api/winter-event')
}

export async function claimWinterDaily(): Promise<ClaimWinterDailyResponse> {
  return request<ClaimWinterDailyResponse>('/api/winter-event/daily-claim', { method: 'POST' })
}

export async function claimTask(taskId: string): Promise<ClaimTaskResponse> {
  return request<ClaimTaskResponse>(`/api/tasks/${encodeURIComponent(taskId)}/claim`, {
    method: 'POST',
  })
}

