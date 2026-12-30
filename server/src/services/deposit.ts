import { randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { Address, Cell, beginCell, loadMessage } from '@ton/core'
import { env } from '../config/env.js'
import { prisma } from '../db/prisma.js'
import { getGramRate, getStarsBasePriceUsd } from '../utils/rates.js'
import { logTransaction } from './transaction.js'
import { notifyUser } from './bot.js'
import {
  FINAL_DAY_DEPOSIT_BONUS_PERCENT,
  isFinalDayPromoActive,
  notifyWinterTopFiveDisplacements,
  recordWinterDeposit,
  type WinterTopFiveDisplacement,
} from './winterEvent.js'

/** Границы одного пополнения в ⭐. */
export const MIN_DEPOSIT_STARS = 10
export const MAX_DEPOSIT_STARS = 100_000
export const DEPOSIT_LOCK_MS = 21 * 24 * 60 * 60 * 1000
/** Bonus credited in the same currency as each deposit. */
export const DEPOSIT_BONUS_PERCENT = 10
export const DEPOSIT_BONUS_END_AT = Date.parse('2026-11-30T17:27:52.000Z')

export function getDepositBonusPercent(
  currency: 'STARS' | 'GRAMS' | 'CRYPTO',
  now = Date.now(),
): number {
  if (isFinalDayPromoActive(now)) return FINAL_DAY_DEPOSIT_BONUS_PERCENT
  if (now < DEPOSIT_BONUS_END_AT) return DEPOSIT_BONUS_PERCENT
  return currency === 'GRAMS' ? 5 : 0
}

/** Депозит от этой суммы (в ⭐) выдаёт право на бонусный кейс. */
export const FREE_CASE_DEPOSIT_STARS = 200

/**
 * Выдаёт единственный билет на бонусный кейс после успешного депозита от 200 ⭐.
 * После открытия (depositBonusOpened=true) повторно билет не выдаётся.
 */
export async function grantDepositBonusTicket(
  client: Prisma.TransactionClient | typeof prisma,
  userId: bigint,
  starsAmount: number,
): Promise<boolean> {
  if (starsAmount < FREE_CASE_DEPOSIT_STARS) {
    return false
  }

  const result = await client.user.updateMany({
    where: {
      id: userId,
      hasClaimedDepositBonus: true,
      depositBonusOpened: false,
    },
    data: { hasClaimedDepositBonus: false },
  })
  return result.count === 1
}

/** Реферер получает 10% от отыгранной части депозита приглашённого. */
export const REFERRAL_RATE_PERCENT = 10
const TONAPI_BASE_URL = 'https://tonapi.io/v2'
/** Фиксированный минимум допуска по сумме перевода: газ и округления (0.1 TON). */
const TON_AMOUNT_TOLERANCE_NANO = 100_000_000n
/** Допуск в процентах от ожидаемой суммы. */
const TON_AMOUNT_TOLERANCE_PERCENT = 5n
/** Насколько зафиксированная фронтом котировка может разойтись с текущей (10%). */
const GRAMS_QUOTE_DRIFT = 0.1

/** ⚠️ DEV ONLY — удалить этот блок при релизе */
const DEV_TELEGRAM_ID = 11111111n

/** Ошибка слоя пополнений: роуты превращают её в HTTP-ответ. */
export class DepositError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message)
    this.name = 'DepositError'
  }
}

type TonApiMessage = {
  destination?: string | { address?: string } | null
  value?: string | number | null
  bounced?: boolean
}

type TonApiTransaction = {
  hash?: string
  success?: boolean
  account?: string | { address?: string }
  out_msgs?: TonApiMessage[]
}

function addressString(address: string | { address?: string } | null | undefined): string | null {
  if (typeof address === 'string') return address
  return address?.address ?? null
}

function normalizeAddress(address: string | { address?: string } | null | undefined): string | null {
  const value = addressString(address)?.trim()
  if (!value) return null
  try {
    return Address.parse(value).toRawString().toLowerCase()
  } catch {
    return null
  }
}

/** TonConnect returns a signed external-message BOC, not the resulting tx hash. */
function getNormalizedMessageHash(transactionBoc: string): { hash: string; sender: Address } {
  try {
    const roots = Cell.fromBoc(Buffer.from(transactionBoc, 'base64'))
    if (roots.length !== 1) throw new Error('Expected one BOC root')

    const message = loadMessage(roots[0].beginParse())
    if (message.info.type !== 'external-in') throw new Error('Expected an external-in message')

    const normalized = beginCell()
      .storeUint(2, 2)
      .storeUint(0, 2)
      .storeAddress(message.info.dest)
      .storeUint(0, 4)
      .storeBit(false)
      .storeBit(true)
      .storeRef(message.body)
      .endCell()

    return { hash: normalized.hash().toString('hex'), sender: message.info.dest }
  } catch {
    // Ошибка разбора BOC не зависит от блокчейна: ретраи здесь бесполезны,
    // поэтому код отдельный — чтобы не выдавалась за «жду транзакцию».
    throw new DepositError('TX_PARSE_ERROR', 'Подписанная TON-транзакция некорректна', 400)
  }
}

/* ------------------------------ Telegram Bot API ------------------------------ */

interface TelegramApiResponse<T> {
  ok: boolean
  result?: T
  description?: string
}

interface TelegramPreCheckoutQuery {
  id: string
  invoice_payload: string
  from: { id: number }
  currency: string
  total_amount: number
}

interface TelegramSuccessfulPayment {
  invoice_payload: string
  telegram_payment_charge_id: string
  total_amount: number
  currency: string
  from?: { id: number }
}

/** Подмножество update, которое приходит на webhook. */
export interface TelegramUpdate {
  pre_checkout_query?: TelegramPreCheckoutQuery
  message?: {
    from?: { id: number }
    successful_payment?: TelegramSuccessfulPayment
  }
}

export async function callTelegramApi<T>(
  method: string,
  body: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  const data = (await res.json().catch(() => null)) as TelegramApiResponse<T> | null

  if (!res.ok || !data?.ok) {
    throw new DepositError(
      'TELEGRAM_API_ERROR',
      data?.description ?? `Telegram API ${method} failed with HTTP ${res.status}`,
      502,
    )
  }

  return data.result as T
}

/* -------------------------------- Пополнение Stars --------------------------------- */

function newPayload(userId: bigint): string {
  return `dep_${userId}_${Date.now()}_${randomBytes(4).toString('hex')}`
}

export async function createInvoice(
  userId: bigint,
  amount: number,
): Promise<{ invoiceLink: string; depositId: string; bonusPercent: number }> {
  if (!Number.isInteger(amount) || amount < MIN_DEPOSIT_STARS || amount > MAX_DEPOSIT_STARS) {
    throw new DepositError(
      'INVALID_AMOUNT',
      `Сумма должна быть целым числом от ${MIN_DEPOSIT_STARS} до ${MAX_DEPOSIT_STARS} ⭐`,
      400,
    )
  }

  const payload = newPayload(userId)
  const createdAt = new Date()
  const bonusPercent = getDepositBonusPercent('STARS')
  const deposit = await prisma.deposit.create({
    data: {
      userId,
      amount,
      status: 'pending',
      payload,
      currency: 'STARS',
      bonusPercent,
      createdAt,
    },
  })

  try {
    const invoiceLink = await callTelegramApi<string>('createInvoiceLink', {
      title: 'Пополнение GiftRoll',
      description: `${amount}⭐`,
      payload,
      currency: 'XTR',
      prices: [{ label: 'Пополнение', amount }],
    })

    return {
      invoiceLink,
      depositId: deposit.id,
      bonusPercent: deposit.bonusPercent,
    }
  } catch (error) {
    await prisma.deposit
      .update({ where: { id: deposit.id }, data: { status: 'failed' } })
      .catch((updateError: unknown) => {
        console.error('[DEPOSIT] failed to mark deposit as failed:', updateError)
      })
    throw error
  }
}

/* -------------------------------- Пополнение Grams -------------------------------- */

export async function createGramsInvoice(
  userId: bigint,
  starsAmount: number,
  lockedGramsAmount?: number,
): Promise<{
  depositId: string
  gramsAmount: number
  starsAmount: number
  bonusPercent: number
  receiverAddress: string
}> {
  if (!env.TON_RECEIVER_ADDRESS) {
    throw new DepositError('TON_RECEIVER_NOT_CONFIGURED', 'TON_RECEIVER_ADDRESS не настроен', 503)
  }

  const quote = await quoteGramsAmount(starsAmount)

  // Фронт фиксирует курс при вводе и присылает эту же сумму: не пересчитываем,
  // чтобы в кошелёк ушла ровно та цифра, что была на экране. Но проверяем,
  // что она не разошлась с текущим котированием больше чем на 10% —
  // иначе можно было бы «купить» звёзды по заведомо невыгодному курсу.
  let gramsAmount = quote.gramsAmount
  if (lockedGramsAmount !== undefined) {
    if (!Number.isFinite(lockedGramsAmount) || lockedGramsAmount <= 0) {
      throw new DepositError('INVALID_AMOUNT', 'Некорректная сумма в Gram', 400)
    }

    const drift = Math.abs(lockedGramsAmount - quote.gramsAmount)
    if (drift > quote.gramsAmount * GRAMS_QUOTE_DRIFT) {
      throw new DepositError(
        'QUOTE_MISMATCH',
        'Курс изменился — обнови сумму и попробуй ещё раз',
        400,
      )
    }

    gramsAmount = Math.round(lockedGramsAmount * 1_000_000) / 1_000_000
  }

  const payload = newPayload(userId)

  const deposit = await prisma.deposit.create({
    data: {
      userId,
      // Store the paid star-equivalent. Bonus is credited in Gram at confirmation.
      amount: starsAmount,
      gramsAmount,
      status: 'pending',
      payload,
      currency: 'GRAMS',
      bonusPercent: quote.bonusPercent,
    },
  })

  return {
    depositId: deposit.id,
    gramsAmount,
    starsAmount: quote.starsAmount,
    bonusPercent: quote.bonusPercent,
    receiverAddress: env.TON_RECEIVER_ADDRESS,
  }
}

export async function quoteGramsAmount(starsAmount: number): Promise<{
  gramsAmount: number
  starsAmount: number
  bonusPercent: number
}> {
  if (
    !Number.isInteger(starsAmount) ||
    starsAmount < MIN_DEPOSIT_STARS ||
    starsAmount > MAX_DEPOSIT_STARS
  ) {
    throw new DepositError(
      'INVALID_AMOUNT',
      `Сумма должна быть целым числом от ${MIN_DEPOSIT_STARS} до ${MAX_DEPOSIT_STARS} ⭐`,
      400,
    )
  }

  const bonusPercent = getDepositBonusPercent('GRAMS')
  const multiplier = 1 + bonusPercent / 100
  const creditedStarsAmount = Math.round(starsAmount * multiplier)
  const usdAmount = getStarsBasePriceUsd(starsAmount)
  const tonRate = await getGramRate()
  const baseGrams = usdAmount / tonRate
  const gramsAmount = Math.round(baseGrams * 1_000_000) / 1_000_000
  return { gramsAmount, starsAmount: creditedStarsAmount, bonusPercent }
}

export async function confirmGramsDeposit(
  userId: bigint,
  depositId: string,
  transactionBoc: string,
): Promise<{ ok: boolean; gramsAmount: number }> {
  const startTime = Date.now()
  console.log(`[DEPOSIT] Start confirming deposit ${depositId} for user ${userId}`)

  try {
    const result = await confirmGramsDepositInner(userId, depositId, transactionBoc)
    console.log(
      `[DEPOSIT] End confirming deposit ${depositId}. Elapsed: ${Date.now() - startTime} ms`,
    )
    return result
  } catch (error) {
    console.log(
      `[DEPOSIT] End confirming deposit ${depositId} after ${Date.now() - startTime} ms ` +
        `(error: ${error instanceof DepositError ? error.code : 'UNKNOWN'})`,
    )
    // Уведомляем ТОЛЬКО когда ошибка пришла после ретраев TonAPI
    // (таймаут ожидания или итоговая проверка). Ошибки разбора BOC
    // и прочие мгновенные — не трогаем, их видно фронту.
    if (
      error instanceof DepositError &&
      (error.code === 'TONAPI_TIMEOUT' ||
        error.code === 'TONAPI_ERROR' ||
        error.code === 'INVALID_TX')
    ) {
      void notifyUser(userId, '❌ Не удалось проверить транзакцию. Обратитесь в поддержку.')
    }
    throw error
  }
}

async function confirmGramsDepositInner(
  userId: bigint,
  depositId: string,
  transactionBoc: string,
): Promise<{ ok: boolean; gramsAmount: number }> {
  const deposit = await prisma.deposit.findUnique({
    where: { id: depositId },
  })

  if (!deposit || deposit.userId !== userId) {
    throw new DepositError('DEPOSIT_NOT_FOUND', 'Депозит не найден', 404)
  }

  if (deposit.currency !== 'GRAMS' || !deposit.gramsAmount) {
    throw new DepositError('INVALID_DEPOSIT', 'Это не депозит в Grams', 400)
  }

  if (deposit.status === 'completed') {
    return {
      ok: true,
      gramsAmount: Math.round((deposit.gramsAmount ?? 0) * (1 + deposit.bonusPercent / 100) * 1_000_000) / 1_000_000,
    }
  }

  if (deposit.status !== 'pending') {
    throw new DepositError('INVALID_DEPOSIT_STATUS', 'Депозит уже обработан', 400)
  }
  if (!env.TON_RECEIVER_ADDRESS) {
    throw new DepositError('TON_RECEIVER_NOT_CONFIGURED', 'TON_RECEIVER_ADDRESS не настроен', 503)
  }

  let receiver: Address
  try {
    receiver = Address.parse(env.TON_RECEIVER_ADDRESS)
  } catch {
    throw new DepositError('TON_RECEIVER_NOT_CONFIGURED', 'TON_RECEIVER_ADDRESS некорректен', 503)
  }

  const { hash: messageHash, sender } = getNormalizedMessageHash(transactionBoc)
  const senderRaw = sender.toRawString().toLowerCase()
  const messageUrl = `${TONAPI_BASE_URL}/blockchain/messages/${encodeURIComponent(messageHash)}/transaction`

  // Блокчейн может не успеть обработать перевод к моменту запроса:
  // пробуем достать транзакцию до 5 раз с паузой 3 сек (~15 секунд суммарно).
  // 404 от TonAPI — это НЕ ошибка: перевод ещё не виден, идём на следующую попытку.
  const TONAPI_ATTEMPTS = 5
  const TONAPI_RETRY_DELAY_MS = 3000

  let transactionHash: string | null = null
  let transaction: TonApiTransaction | null = null

  for (let attempt = 0; attempt < TONAPI_ATTEMPTS; attempt += 1) {
    try {
      const messageResponse = await fetch(messageUrl, { signal: AbortSignal.timeout(20_000) })
      if (messageResponse.ok) {
        const resolved = (await messageResponse.json()) as TonApiTransaction
        if (resolved.hash) {
          const response = await fetch(
            `${TONAPI_BASE_URL}/blockchain/transactions/${encodeURIComponent(resolved.hash)}`,
            { signal: AbortSignal.timeout(20_000) },
          )
          if (response.ok) {
            const found = (await response.json()) as TonApiTransaction
            if (found.hash) {
              transactionHash = resolved.hash
              transaction = found
              console.log(
                `[DEPOSIT] TonAPI ready on attempt ${attempt + 1}/${TONAPI_ATTEMPTS} ` +
                  `(deposit ${depositId})`,
              )
              break
            }
          }
          console.log(
            `[DEPOSIT] TonAPI attempt ${attempt + 1}/${TONAPI_ATTEMPTS}: ` +
              `transactions HTTP ${response.status} (deposit ${depositId})`,
          )
        }
      } else {
        console.log(
          `[DEPOSIT] TonAPI attempt ${attempt + 1}/${TONAPI_ATTEMPTS}: ` +
            `messages HTTP ${messageResponse.status} (deposit ${depositId})`,
        )
      }
    } catch (err) {
      // Сетевая ошибка или таймаут — повторяем после паузы.
      console.log(
        `[DEPOSIT] TonAPI attempt ${attempt + 1}/${TONAPI_ATTEMPTS} failed: ` +
          `${err instanceof Error ? err.message : String(err)} (deposit ${depositId})`,
      )
    }

    if (attempt < TONAPI_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, TONAPI_RETRY_DELAY_MS))
    }
  }

  if (!transaction || !transactionHash) {
    throw new DepositError(
      'TONAPI_TIMEOUT',
      'Транзакция не найдена в блокчейне (таймаут 15 сек)',
      400,
    )
  }

  const accountRaw = normalizeAddress(transaction.account)
  if (transaction.success !== true || accountRaw !== senderRaw) {
    throw new DepositError('INVALID_TX', 'TON-транзакция неуспешна или отправлена другим кошельком', 400)
  }

  const expectedNano = BigInt(Math.round(deposit.gramsAmount * 1_000_000_000))
  // Допуск: 5% от ожидаемой суммы или фиксированные 0.1 TON — что больше.
  // Комиссия сети и округления не должны валить уже оплаченный перевод
  // (например, 0.0985 TON вместо ожидаемых 0.0985+за газ).
  const percentNano = (expectedNano * TON_AMOUNT_TOLERANCE_PERCENT) / 100n
  const allowedNano =
    percentNano > TON_AMOUNT_TOLERANCE_NANO ? percentNano : TON_AMOUNT_TOLERANCE_NANO

  const matchingPayment = (transaction.out_msgs ?? []).some((message) => {
    if (message.bounced) return false
    const destinationRaw = normalizeAddress(message.destination)
    if (destinationRaw !== receiver.toRawString().toLowerCase()) return false
    try {
      const value = BigInt(String(message.value))
      // Платёж заметно меньше ожидаемого не принимаем (защита от «пылевых» переводов).
      if (value * 100n < expectedNano * 95n) return false
      const difference = value > expectedNano ? value - expectedNano : expectedNano - value
      return difference <= allowedNano
    } catch {
      return false
    }
  })

  if (!matchingPayment) {
    throw new DepositError('INVALID_TX', 'Получатель или сумма TON-перевода не совпадают', 400)
  }

  const reusedTransaction = await prisma.deposit.findFirst({ where: { txHash: transactionHash } })
  if (reusedTransaction && reusedTransaction.id !== deposit.id) {
    throw new DepositError('TX_ALREADY_USED', 'Эта TON-транзакция уже была использована', 400)
  }

  const appliedBonusPercent = getDepositBonusPercent('GRAMS')

  let claimResult: { claimed: boolean; displacements: WinterTopFiveDisplacement[] }
  try {
    claimResult = await prisma.$transaction(
      async (tx) => {
        const completedAt = new Date()
        const result = await tx.deposit.updateMany({
          where: { id: deposit.id, status: 'pending' },
          data: {
            status: 'completed',
            txHash: transactionHash,
            completedAt,
            bonusPercent: appliedBonusPercent,
          },
        })

        if (result.count === 0) return { claimed: false, displacements: [] }

        await tx.user.update({
          where: { id: deposit.userId },
          data: {
            gramBalance: {
              increment:
                Math.round(
                  deposit.gramsAmount! * (1 + appliedBonusPercent / 100) * 1_000_000,
                ) / 1_000_000,
            },
          },
        })

        // Успешное пополнение от 200 ⭐ выдаёт билет на бонусный кейс.
        await grantDepositBonusTicket(tx, deposit.userId, deposit.amount)
        const displacements = await recordWinterDeposit(tx, deposit.userId, deposit.id, deposit.amount)

        const creditedGrams =
          Math.round(deposit.gramsAmount! * (1 + appliedBonusPercent / 100) * 1_000_000) /
          1_000_000

        // История операций: зачисление Gram на отдельный Gram-баланс.
        await logTransaction(
          deposit.userId,
          'DEPOSIT',
          creditedGrams,
          `Пополнение (Gram${appliedBonusPercent > 0 ? `, бонус +${appliedBonusPercent}%` : ''})`,
          tx,
          'GRAMS',
        )
        return { claimed: true, displacements }
      },
      { timeout: 10000 },
    )
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      throw new DepositError('TX_ALREADY_USED', 'Эта TON-транзакция уже была использована', 400)
    }
    throw error
  }

  if (!claimResult.claimed) {
    throw new DepositError('INVALID_DEPOSIT_STATUS', 'Депозит уже обработан', 400)
  }

  await notifyWinterTopFiveDisplacements(claimResult.displacements)

  // Уведомление в бота: Gram-депозит зачислен.
  const creditedGrams =
    Math.round(deposit.gramsAmount * (1 + appliedBonusPercent / 100) * 1_000_000) / 1_000_000
  await notifyUser(
    deposit.userId,
    `✅ На Gram-баланс зачислено ${creditedGrams.toFixed(6)} Gram${appliedBonusPercent > 0 ? ` (бонус +${appliedBonusPercent}%)` : ''}!`,
  )

  return { ok: true, gramsAmount: creditedGrams }
}

/* ------------------------------- Обработка Webhook ------------------------------- */

export async function handleWebhook(update: TelegramUpdate): Promise<void> {
  const query = update.pre_checkout_query
  if (query) {
    if (query.invoice_payload.startsWith('withdraw_')) {
      const itemId = query.invoice_payload.slice('withdraw_'.length)
      const item = await prisma.inventoryItem.findUnique({ where: { id: itemId } })
      const isLocked = Boolean(item?.lockUntil && item.lockUntil > new Date() && !item.isExternal)
      const ok = Boolean(
        item &&
          item.userId === BigInt(query.from.id) &&
          item.status === 'PENDING' &&
          !isLocked &&
          query.currency === 'XTR' &&
          query.total_amount === 25,
      )

      await callTelegramApi<boolean>('answerPreCheckoutQuery', {
        pre_checkout_query_id: query.id,
        ok,
        ...(ok ? {} : { error_message: 'NFT недоступен для вывода или параметры оплаты неверны' }),
      })
      return
    }

    const deposit = await prisma.deposit.findUnique({
      where: { payload: query.invoice_payload },
    })
    const ok =
      deposit !== null &&
      deposit.status === 'pending' &&
      query.currency === 'XTR' &&
      query.total_amount === deposit.amount &&
      query.from.id.toString() === deposit.userId.toString()

    if (!ok) {
      console.warn(`[DEPOSIT] pre_checkout rejected payload=${query.invoice_payload}`)
    }

    await callTelegramApi<boolean>('answerPreCheckoutQuery', {
      pre_checkout_query_id: query.id,
      ok,
      ...(ok ? {} : { error_message: 'Счёт не найден или уже оплачен' }),
    }).catch((error: unknown) => {
      console.error('[DEPOSIT] answerPreCheckoutQuery failed:', error)
    })
    return
  }

  const payment = update.message?.successful_payment
  if (!payment) {
    return
  }

  if (payment.invoice_payload.startsWith('withdraw_')) {
    await handleNftWithdrawalPayment(payment, update.message?.from?.id)
    return
  }

  const deposit = await prisma.deposit.findUnique({
    where: { payload: payment.invoice_payload },
  })

  if (!deposit) {
    console.error(`[DEPOSIT] unknown invoice_payload=${payment.invoice_payload}`)
    return
  }

  if (deposit.status === 'completed') {
    return
  }

  if (deposit.currency !== 'STARS' || payment.currency !== 'XTR') {
    console.error(`[DEPOSIT] currency mismatch deposit=${deposit.id} currency=${deposit.currency} payment=${payment.currency}`)
    throw new DepositError('CURRENCY_MISMATCH', 'Неверная валюта платежа', 400)
  }

  if (payment.total_amount !== deposit.amount) {
    console.error(
      `[DEPOSIT] amount mismatch deposit=${deposit.id} expected=${deposit.amount} got=${payment.total_amount}`,
    )
    throw new DepositError(
      'AMOUNT_MISMATCH',
      `Сумма платежа ${payment.total_amount} не совпадает со счётом ${deposit.amount}`,
      400,
    )
  }

  const bonusPercent = getDepositBonusPercent('STARS')
  const bonusStars = Math.floor((deposit.amount * bonusPercent) / 100)
  const creditedStars = deposit.amount + bonusStars

  const displacements = await prisma.$transaction(
    async (tx) => {
      const completedAt = new Date()
      const claimed = await tx.deposit.updateMany({
        where: { id: deposit.id, status: 'pending' },
        data: {
          status: 'completed',
          telegramChargeId: payment.telegram_payment_charge_id,
          completedAt,
          lockUntil: new Date(completedAt.getTime() + DEPOSIT_LOCK_MS),
          bonusPercent,
        },
      })

      if (claimed.count === 0) {
        return [] as WinterTopFiveDisplacement[]
      }

      await tx.user.update({
        where: { id: deposit.userId },
        data: {
          balance: { increment: creditedStars },
          // Referral wagering stays capped to the amount actually paid.
          depositUnspent: { increment: deposit.amount },
        },
      })

      // Успешное пополнение от 200 ⭐ выдаёт билет на бонусный кейс.
      await grantDepositBonusTicket(tx, deposit.userId, deposit.amount)
      const winterDisplacements = await recordWinterDeposit(tx, deposit.userId, deposit.id, deposit.amount)

      // История операций: зачисление пополнения через Telegram Stars.
      await logTransaction(
        deposit.userId,
        'DEPOSIT',
        creditedStars,
        bonusStars > 0
          ? `Пополнение (Stars): ${deposit.amount} ⭐ + ${bonusStars} ⭐ бонус`
          : 'Пополнение (Stars)',
        tx,
        'STARS',
      )
      return winterDisplacements
    },
    { timeout: 10000 },
  )

  await notifyWinterTopFiveDisplacements(displacements)

  // Уведомление в бота: звёзды зачислены.
  void notifyUser(
    deposit.userId,
    `✅ Оплачено ${deposit.amount} ⭐, начислено ${creditedStars} ⭐${bonusStars > 0 ? ` (бонус +${bonusStars} ⭐)` : ''}!`,
  )
}

async function handleNftWithdrawalPayment(
  payment: TelegramSuccessfulPayment,
  payerId: number | undefined,
): Promise<void> {
  const itemId = payment.invoice_payload.slice('withdraw_'.length)
  const item = await prisma.inventoryItem.findUnique({
    where: { id: itemId },
    include: { user: true },
  })

  const validPayment =
    payment.currency === 'XTR' &&
    payment.total_amount === 25 &&
    payerId !== undefined &&
    item !== null &&
    item.userId === BigInt(payerId)

  if (!validPayment || !item) {
    await refundWithdrawalPayment(payment, payerId)
    console.warn(`[NFT_WITHDRAW] Invalid payment or owner for item ${itemId}; refund requested`)
    return
  }

  if (item.status !== 'PENDING') {
    // Telegram may redeliver the same update. Don't refund an already accepted charge.
    if (item.withdrawalChargeId === payment.telegram_payment_charge_id) return
    await refundWithdrawalPayment(payment, payerId)
    return
  }

  if (!item.isExternal && item.lockUntil && item.lockUntil > new Date()) {
    await refundWithdrawalPayment(payment, payerId)
    await notifyUser(item.userId, `❌ Вывод «${item.prizeName}» заблокирован до окончания срока удержания. Оплата возвращена.`)
    return
  }

  // Claim the item before calling MTProto: concurrent/retried updates cannot send it twice.
  const claimed = await prisma.inventoryItem.updateMany({
    where: { id: item.id, status: 'PENDING', withdrawalChargeId: null },
    data: {
      status: 'WITHDRAWAL_REQUESTED',
      withdrawalChargeId: payment.telegram_payment_charge_id,
    },
  })
  if (claimed.count === 0) {
    const current = await prisma.inventoryItem.findUnique({ where: { id: item.id } })
    if (current?.withdrawalChargeId === payment.telegram_payment_charge_id) return
    await refundWithdrawalPayment(payment, payerId)
    return
  }

  const username = item.user.username ? `@${item.user.username}` : `ID ${item.userId.toString()}`
  if (env.ADMIN_ID) {
    await notifyUser(
      env.ADMIN_ID,
      `📤 Нужна ручная отправка NFT «${item.prizeName}» для ${username}. ID заявки: ${item.id}.`,
    )
  }
}

async function refundWithdrawalPayment(
  payment: TelegramSuccessfulPayment,
  userId: number | undefined,
): Promise<void> {
  if (userId === undefined || !payment.telegram_payment_charge_id) return
  try {
    await callTelegramApi<boolean>('refundStarPayment', {
      user_id: userId,
      telegram_payment_charge_id: payment.telegram_payment_charge_id,
    })
  } catch (error) {
    console.error('[NFT_WITHDRAW] Telegram Stars refund failed:', error)
  }
}

/* ------------------------------- Wagering/рефы ------------------------------- */

export async function processWagering(
  userId: bigint,
  spentAmount: number,
  sourceType: string,
  sourceId?: string | null,
): Promise<void> {
  try {
    if (!Number.isFinite(spentAmount) || spentAmount <= 0) {
      return
    }

    await prisma.$transaction(
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { depositUnspent: true, referredBy: true },
        })

        if (!user) {
          return
        }

        const depositPortion = Math.min(Math.floor(spentAmount), user.depositUnspent)
        if (depositPortion <= 0) {
          return
        }

        await tx.user.update({
          where: { id: userId },
          data: { depositUnspent: { decrement: depositPortion } },
        })

        const referrerId = user.referredBy
        if (referrerId === null || referrerId === userId) {
          return
        }

        const bonus = Math.floor((depositPortion * REFERRAL_RATE_PERCENT) / 100)
        if (bonus < 1) {
          return
        }

        const credited = await tx.user.updateMany({
          where: { id: referrerId },
          data: {
            balance: { increment: bonus },
            refEarnings: { increment: bonus },
          },
        })

        if (credited.count === 0) {
          return
        }

        await tx.referralEarning.create({
          data: {
            referrerId,
            referredId: userId,
            amount: bonus,
            sourceType,
            sourceId: sourceId ?? null,
          },
        })

        // История операций: реферальный бонус пригласившему.
        await logTransaction(referrerId, 'REFERRAL', bonus, 'Реферальный бонус', tx)
      },
      { timeout: 10000 },
    )
  } catch (error) {
    console.error('[DEPOSIT] processWagering failed:', error)
  }
}

/* ----------------------------------- DEV ----------------------------------- */

export async function devCredit(
  userId: bigint,
  amount: number,
): Promise<{ ok: true; amount: number }> {
  if (env.NODE_ENV === 'production') {
    throw new DepositError('FORBIDDEN', 'Dev credit is disabled in production', 403)
  }

  if (userId !== DEV_TELEGRAM_ID) {
    throw new DepositError('FORBIDDEN', 'Доступно только дев-аккаунту', 403)
  }

  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_DEPOSIT_STARS) {
    throw new DepositError(
      'INVALID_AMOUNT',
      `Сумма должна быть целым числом от 1 до ${MAX_DEPOSIT_STARS} ⭐`,
      400,
    )
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      balance: { increment: amount },
      depositUnspent: { increment: amount },
    },
  })

  return { ok: true, amount }
}

/* --------------------------------- Webhook ---------------------------------- */

export async function setWebhook(publicUrl: string): Promise<boolean> {
  if (!env.WEBHOOK_SECRET) {
    throw new DepositError(
      'WEBHOOK_SECRET_MISSING',
      'WEBHOOK_SECRET не задан в .env сервера',
      500,
    )
  }

  const base = publicUrl.replace(/\/+$/, '')

  return callTelegramApi<boolean>('setWebhook', {
    url: `${base}/api/telegram/webhook`,
    secret_token: env.WEBHOOK_SECRET,
    // Inline keyboard presses are callback_query updates; Telegram will not
    // deliver broadcast confirmation clicks unless they are explicitly enabled.
    allowed_updates: ['message', 'callback_query', 'pre_checkout_query'],
  })
}
