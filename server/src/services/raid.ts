import type { Prisma, RaidParticipant, RaidRound } from '@prisma/client'
import { env } from '../config/env.js'
import { prisma } from '../db/prisma.js'
import { GameError } from './game.js'
import { processWagering } from './deposit.js'
import { logTransaction } from './transaction.js'
import { logDrop, getUsername } from './drops.js'
import {
  notifyWinterTopFiveDisplacements,
  recordWinterGameBet,
  type WinterTopFiveDisplacement,
} from './winterEvent.js'
import {
  balanceForCurrency,
  balanceUpdate,
  currencyLabel,
  currencyToStarsAmount,
  getCurrencyFactor,
  roundCurrencyAmount,
  type GameCurrency,
} from '../utils/gameCurrency.js'

export const RAID_MIN_BET_STARS = 25
export const RAID_MAX_BET_STARS = 100_000
/** Сколько длится сбор банка с момента первого взноса. */
export const RAID_DURATION_MS = 30_000
/** Минимальный и максимальный шанс зелёной зоны. */
const RAID_MIN_CHANCE = 0.02
const RAID_MAX_CHANCE = 0.95

export interface RaidPrize {
  prizeId: string
  name: string
  emoji: string
  price: number
}

export const RAID_PRIZES: RaidPrize[] = [
  { prizeId: 'raid-xmas-stocking', name: 'Xmas Stocking', emoji: '🎅', price: 350 },
  { prizeId: 'raid-heart-locket', name: 'Heart Locket', emoji: '💝', price: 500 },
  { prizeId: 'raid-top-hat', name: 'Top Hat', emoji: '🎩', price: 1040 },
  { prizeId: 'raid-love-potion', name: 'Love Potion', emoji: '🧪', price: 1480 },
]

const RAID_LOCK_KEY = 917234562
const STALE_SPIN_MS = 15_000

export type RaidRoundStatus = 'open' | 'spinning' | 'finished'

export interface RaidParticipantView {
  userId: string
  username: string | null
  stars: number
  isBot: boolean
  isMe: boolean
  chance: number
}

export interface RaidRoundView {
  id: string
  status: RaidRoundStatus
  currency: GameCurrency
  prize: RaidPrize
  totalStars: number
  greenChance: number
  endsAt: string | null
  participants: RaidParticipantView[]
  greenHit: boolean | null
  winnerId: string | null
  winnerName: string | null
  finishedAt: string | null
}

const spinTimers = new Map<string, ReturnType<typeof setTimeout>>()

function roundEndsAt(startedAt: Date | null): Date | null {
  return startedAt ? new Date(startedAt.getTime() + RAID_DURATION_MS) : null
}

function scheduleSpin(roundId: string, endsAt: Date | null): void {
  if (!endsAt || spinTimers.has(roundId)) return
  const delay = Math.max(0, endsAt.getTime() - Date.now())
  const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
    spinTimers.delete(roundId)
    void performRaidSpin(roundId).catch((error: unknown) => {
      console.error(`[RAID] spin failed for round=${roundId}:`, error)
    })
  }, delay)
  timer.unref?.()
  spinTimers.set(roundId, timer)
}

async function ensureRoundProgress(round: RaidRound): Promise<void> {
  const endsAt = roundEndsAt(round.startedAt)
  const now = Date.now()
  if (round.status === 'open') {
    if (!endsAt) return
    if (spinTimers.has(round.id)) return
    if (now >= endsAt.getTime()) {
      void performRaidSpin(round.id).catch((error: unknown) => {
        console.error(`[RAID] late spin failed for round=${round.id}:`, error)
      })
      return
    }
    scheduleSpin(round.id, endsAt)
    return
  }
  if (round.status === 'spinning' && endsAt && now - endsAt.getTime() > STALE_SPIN_MS && !spinTimers.has(round.id)) {
    void performRaidSpin(round.id).catch((error: unknown) => {
      console.error(`[RAID] recovery spin failed for round=${round.id}:`, error)
    })
  }
}

async function lockRaid(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${RAID_LOCK_KEY}) IS NULL AS locked`
}

function greenChanceFor(totalStars: number, prizePrice: number): number {
  if (totalStars <= 0 || prizePrice <= 0) return 0
  return Math.min(RAID_MAX_CHANCE, Math.max(RAID_MIN_CHANCE, totalStars / prizePrice))
}

function assertBetAmount(amount: number, currency: GameCurrency, factor: number): void {
  const starsEquivalent = currencyToStarsAmount(amount, factor)
  const roundedAmount = roundCurrencyAmount(amount, currency)
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount !== roundedAmount ||
    starsEquivalent < RAID_MIN_BET_STARS ||
    starsEquivalent > RAID_MAX_BET_STARS
  ) {
    throw new GameError(
      'INVALID_BET',
      `Ставка должна быть эквивалентна от ${RAID_MIN_BET_STARS} до ${RAID_MAX_BET_STARS} ⭐`,
      400,
    )
  }
}

function viewParticipants(
  participants: RaidParticipant[],
  totalStars: number,
  viewerId: bigint,
): RaidParticipantView[] {
  return [...participants]
    .sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime() || a.id.localeCompare(b.id))
    .map((participant) => ({
      userId: participant.userId.toString(),
      username: participant.username,
      stars: participant.stars,
      isBot: participant.isBot,
      isMe: participant.userId === viewerId,
      chance: totalStars > 0 ? participant.stars / totalStars : 0,
    }))
}

function viewOf(round: RaidRound, participants: RaidParticipant[], viewerId: bigint): RaidRoundView {
  const totalStars = participants.reduce((sum, participant) => sum + participant.stars, 0)
  const winner = round.winnerId !== null
    ? participants.find((participant) => participant.userId === round.winnerId)
    : undefined
  return {
    id: round.id,
    status: round.status as RaidRoundStatus,
    currency: round.currency as GameCurrency,
    prize: {
      prizeId: round.prizeId,
      name: round.prizeName,
      emoji: round.prizeEmoji,
      price: round.prizePrice,
    },
    totalStars,
    greenChance: greenChanceFor(totalStars, round.prizePrice),
    endsAt: roundEndsAt(round.startedAt)?.toISOString() ?? null,
    participants: viewParticipants(participants, totalStars, viewerId),
    greenHit: round.greenHit,
    winnerId: round.winnerId?.toString() ?? null,
    winnerName: winner?.username ?? null,
    finishedAt: round.finishedAt?.toISOString() ?? null,
  }
}

function randomPrize(): RaidPrize {
  return RAID_PRIZES[Math.floor(Math.random() * RAID_PRIZES.length)] ?? RAID_PRIZES[0]
}

/** Открытый раунд валюты; если его нет — создаёт новый с случайным призом. */
async function findOpenRound(tx: Prisma.TransactionClient | typeof prisma, currency: GameCurrency): Promise<RaidRound> {
  const existing = await tx.raidRound.findFirst({
    where: { status: 'open', currency },
    orderBy: { createdAt: 'desc' },
  })
  if (existing) return existing
  const prize = randomPrize()
  return tx.raidRound.create({
    data: {
      status: 'open',
      currency,
      prizeId: prize.prizeId,
      prizeName: prize.name,
      prizeEmoji: prize.emoji,
      prizePrice: prize.price,
    },
  })
}

export async function getCurrentRaid(
  viewerId: bigint,
  currency: GameCurrency = 'STARS',
): Promise<{ round: RaidRoundView | null }> {
  const open = await prisma.raidRound.findFirst({
    where: { status: { in: ['open', 'spinning'] }, currency },
    orderBy: { createdAt: 'desc' },
  })
  if (open) {
    await ensureRoundProgress(open)
    const fresh = await prisma.raidRound.findUnique({
      where: { id: open.id },
      include: { participants: true },
    })
    if (fresh) return { round: viewOf(fresh, fresh.participants, viewerId) }
  }

  const recentFinished = await prisma.raidRound.findFirst({
    where: {
      status: 'finished',
      currency,
      finishedAt: { gte: new Date(Date.now() - 5000) },
    },
    orderBy: { finishedAt: 'desc' },
    include: { participants: true },
  })
  if (recentFinished) {
    return { round: viewOf(recentFinished, recentFinished.participants, viewerId) }
  }

  const created = await findOpenRound(prisma, currency)
  return { round: viewOf(created, [], viewerId) }
}

export interface RaidJoinResult {
  ok: true
  roundId: string
  round: RaidRoundView
  newBalance: number
}

export async function joinRaid(
  userId: bigint,
  username: string | null,
  amount: number,
  currency: GameCurrency,
): Promise<RaidJoinResult> {
  const factor = await getCurrencyFactor(currency)
  assertBetAmount(amount, currency, factor)
  const betStars = currencyToStarsAmount(amount, factor)

  const result = await prisma.$transaction(
    async (tx) => {
      await lockRaid(tx)
      const rows = await tx.$queryRaw<
        { id: bigint; balance: number; gramBalance: number; cryptoBalance: number; isBetaMode: boolean }[]
      >`
        SELECT id, balance, "gramBalance", "cryptoBalance", "isBetaMode" FROM users WHERE id = ${userId} FOR UPDATE
      `
      const userRow = rows[0]
      if (!userRow) throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)
      if (userRow.isBetaMode) {
        throw new GameError('BETA_MODE_ON', 'Отключите бета-режим для игры в «Рейде»', 403)
      }
      const currentBalance = balanceForCurrency(userRow, currency)
      if (currentBalance < amount) {
        throw new GameError('INSUFFICIENT_FUNDS', 'Недостаточно средств для такой ставки', 400)
      }

      let round = await findOpenRound(tx, currency)
      const existing = await tx.raidParticipant.findUnique({
        where: { roundId_userId: { roundId: round.id, userId } },
      })
      // Общий банк не может превышать цену приза.
      const currentParticipants = await tx.raidParticipant.findMany({ where: { roundId: round.id } })
      const bankStarsBefore = currencyToStarsAmount(
        currentParticipants.reduce((sum, participant) => sum + participant.stars, 0),
        factor,
      )
      if (bankStarsBefore + betStars > round.prizePrice + 1e-6) {
        throw new GameError('RAID_BANK_FULL', 'Общий банк не может превышать цену приза', 400)
      }
      if (existing) {
        const nextStars = existing.stars + amount
        if (currencyToStarsAmount(nextStars, factor) > RAID_MAX_BET_STARS) {
          throw new GameError('INVALID_BET', `Взнос не может превышать ${RAID_MAX_BET_STARS} ⭐`, 400)
        }
        await tx.raidParticipant.update({
          where: { id: existing.id },
          data: { stars: nextStars },
        })
      } else {
        await tx.raidParticipant.create({
          data: { roundId: round.id, userId, username, stars: amount },
        })
      }

      await tx.user.update({
        where: { id: userId },
        data: balanceUpdate(currency, currentBalance - amount),
      })
      await logTransaction(
        userId,
        'RAID',
        -amount,
        `Взнос в «Рейд» (${currencyLabel(currency)})`,
        tx,
        currency,
      )

      const participants = await tx.raidParticipant.findMany({ where: { roundId: round.id } })
      const totalStars = participants.reduce((sum, participant) => sum + participant.stars, 0)
      const greenChance = greenChanceFor(currencyToStarsAmount(totalStars, factor), round.prizePrice)
      const startTimer = round.startedAt === null
      round = await tx.raidRound.update({
        where: { id: round.id },
        data: {
          totalStars,
          greenChance,
          ...(startTimer ? { startedAt: new Date() } : {}),
        },
      })
      // Снежинки за взнос начисляем как за ставку в игре (по уровню ставки).
      const winterDisplacements = await recordWinterGameBet(tx, userId, 'RAID', `${round.id}:${userId}`, betStars, true)
      return {
        round,
        participants,
        startTimer,
        newBalance: currentBalance - amount,
        winterDisplacements,
      }
    },
    { timeout: 10000 },
  )

  if (result.startTimer) {
    scheduleSpin(result.round.id, roundEndsAt(result.round.startedAt))
  }
  await notifyWinterTopFiveDisplacements(result.winterDisplacements)

  return {
    ok: true,
    roundId: result.round.id,
    round: viewOf(result.round, result.participants, userId),
    newBalance: result.newBalance,
  }
}

function pickRaidWinner(participants: RaidParticipant[], totalStars: number): RaidParticipant {
  let roll = Math.random() * totalStars
  for (const participant of participants) {
    roll -= participant.stars
    if (roll < 0) return participant
  }
  return participants[participants.length - 1]
}

export async function performRaidSpin(roundId: string): Promise<void> {
  const preview = await prisma.raidRound.findUnique({ where: { id: roundId } })
  if (!preview) return
  const factor = await getCurrencyFactor(preview.currency as GameCurrency)
  const result = await prisma.$transaction(
    async (tx) => {
      await lockRaid(tx)
      const round = await tx.raidRound.findUnique({ where: { id: roundId } })
      if (!round || round.status === 'finished') return null

      const participants = await tx.raidParticipant.findMany({ where: { roundId } })
      const totalStars = participants.reduce((sum, participant) => sum + participant.stars, 0)
      const greenChance = greenChanceFor(currencyToStarsAmount(totalStars, factor), round.prizePrice)
      const greenHit = participants.length > 0 && Math.random() < greenChance

      let winner: RaidParticipant | null = null
      if (greenHit) {
        winner = pickRaidWinner(participants, totalStars)
      }

      await tx.raidRound.update({
        where: { id: roundId },
        data: {
          status: 'finished',
          totalStars,
          greenChance,
          greenHit,
          winnerId: winner?.userId ?? null,
          finishedAt: new Date(),
        },
      })

      if (winner) {
        await tx.inventoryItem.create({
          data: {
            userId: winner.userId,
            prizeId: `${round.prizeId}:${roundId}`,
            prizeName: round.prizeName,
            prizeEmoji: round.prizeEmoji,
            prizePrice: Math.round(round.prizePrice),
            isExternal: false,
            lockUntil: null,
            status: 'PENDING',
          },
        })
        await logTransaction(
          winner.userId,
          'RAID',
          round.prizePrice,
          `Победа в «Рейде»: ${round.prizeName}`,
          tx,
        )
      }

      return { round, participants, winner, greenHit, totalStars }
    },
    { timeout: 10000 },
  )

  if (!result) return
  const { round, participants, winner, greenHit, totalStars } = result

  if (greenHit && winner && round.currency === 'STARS') {
    for (const participant of participants) {
      processWagering(participant.userId, participant.stars, 'raid', round.id).catch(console.error)
    }
  }

  if (winner && env.ADMIN_ID !== undefined && winner.userId === env.ADMIN_ID) return
  if (winner) {
    void getUsername(winner.userId)
      .then((username) =>
        logDrop({
          userId: winner.userId,
          username,
          eventType: 'raid',
          itemName: round.prizeName,
          itemType: 'NFT',
          itemEmoji: round.prizeEmoji,
          itemPrice: Math.round(round.prizePrice),
          sourceName: 'Рейд',
          sourceEmoji: '🎁',
        }),
      )
      .catch((error: unknown) => console.warn('[RAID] drop log failed:', error))
  }

  console.log(
    `[RAID] round=${round.id} total=${totalStars} chance=${round.greenChance} hit=${greenHit} winner=${winner?.userId.toString() ?? 'none'}`,
  )
}
