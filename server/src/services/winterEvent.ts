import type { Prisma } from '@prisma/client'
import { env } from '../config/env.js'
import { prisma } from '../db/prisma.js'
import { WINTER_EVENT_END_AT } from '../data/cases.js'
import { notifyUser } from './bot.js'
import { logTransaction } from './transaction.js'

export const WINTER_EVENT_ID = 'winter-2026'

const CASE_MILESTONES = [
  { stars: 100, totalSnowballs: 3 },
  { stars: 250, totalSnowballs: 5 },
  { stars: 500, totalSnowballs: 8 },
  { stars: 1_000, totalSnowballs: 15 },
  { stars: 2_000, totalSnowballs: 20 },
  { stars: 5_000, totalSnowballs: 30 },
] as const

const WINTER_PRIZES = [
  { kind: 'NFT', name: 'Love Potion', emoji: '🧪', price: 1_480 },
  { kind: 'NFT', name: 'Top Hat', emoji: '🎩', price: 1_040 },
  { kind: 'NFT', name: 'Xmas Stocking', emoji: '🎅', price: 350 },
  { kind: 'STARS', name: '+100 ⭐', emoji: '⭐', price: 100 },
  { kind: 'STARS', name: '+50 ⭐', emoji: '⭐', price: 50 },
] as const

export function isWinterEventActive(now = Date.now()): boolean {
  return now < WINTER_EVENT_END_AT.getTime()
}

function isWinterEventAdmin(userId: bigint): boolean {
  return env.ADMIN_ID !== undefined && userId === env.ADMIN_ID
}

function eventDateString(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Qyzylorda',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = new Map(parts.map((part) => [part.type, part.value]))
  return `${values.get('year')}-${values.get('month')}-${values.get('day')}`
}

function previousDateString(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10)
}

async function lockProgress(
  tx: Prisma.TransactionClient,
  userId: bigint,
) {
  await tx.winterEventProgress.upsert({
    where: { userId },
    create: { userId },
    update: {},
  })
  await tx.$queryRaw`
    SELECT "userId" FROM winter_event_progress WHERE "userId" = ${userId} FOR UPDATE
  `
  const progress = await tx.winterEventProgress.findUnique({ where: { userId } })
  if (!progress) throw new Error('Winter event progress row was not created')
  return progress
}

async function hasLedgerEntry(
  tx: Prisma.TransactionClient,
  userId: bigint,
  sourceType: string,
  sourceId: string,
): Promise<boolean> {
  return (
    (await tx.winterEventLedger.findUnique({
      where: { userId_sourceType_sourceId: { userId, sourceType, sourceId } },
      select: { id: true },
    })) !== null
  )
}

/** A confirmed deposit gives one snowball per 10 paid Stars-equivalent, excluding bonuses. */
export async function recordWinterDeposit(
  tx: Prisma.TransactionClient,
  userId: bigint,
  depositId: string,
  paidStarsEquivalent: number,
): Promise<void> {
  if (isWinterEventAdmin(userId) || !isWinterEventActive() || !Number.isFinite(paidStarsEquivalent) || paidStarsEquivalent <= 0) return

  await lockProgress(tx, userId)
  if (await hasLedgerEntry(tx, userId, 'DEPOSIT', depositId)) return

  const snowballs = Math.floor(paidStarsEquivalent / 10)
  await tx.winterEventLedger.create({
    data: { userId, sourceType: 'DEPOSIT', sourceId: depositId, snowballs, starsAmount: paidStarsEquivalent },
  })
  if (snowballs > 0) {
    await tx.winterEventProgress.update({
      where: { userId },
      data: { snowballs: { increment: snowballs } },
    })
  }
}

/** Case milestones grant cumulative totals 3 / 5 / 8 / 15 / 20 / 30. */
export async function recordWinterCaseSpend(
  tx: Prisma.TransactionClient,
  userId: bigint,
  caseOpenId: string,
  paidStarsEquivalent: number,
): Promise<void> {
  if (isWinterEventAdmin(userId) || !isWinterEventActive() || paidStarsEquivalent <= 0) return

  const progress = await lockProgress(tx, userId)
  if (await hasLedgerEntry(tx, userId, 'CASE', caseOpenId)) return

  const totalSpend = progress.caseSpendStars + paidStarsEquivalent
  let tier = progress.caseMilestoneTier
  let nextMilestone = CASE_MILESTONES[tier]
  while (nextMilestone && totalSpend >= nextMilestone.stars) {
    tier += 1
    nextMilestone = CASE_MILESTONES[tier]
  }
  const totalAwarded = CASE_MILESTONES[tier - 1]?.totalSnowballs ?? 0
  const alreadyAwarded = CASE_MILESTONES[progress.caseMilestoneTier - 1]?.totalSnowballs ?? 0
  const snowballs = totalAwarded - alreadyAwarded

  await tx.winterEventLedger.create({
    data: { userId, sourceType: 'CASE', sourceId: caseOpenId, snowballs, starsAmount: paidStarsEquivalent },
  })
  await tx.winterEventProgress.update({
    where: { userId },
    data: {
      caseSpendStars: totalSpend,
      caseMilestoneTier: tier,
      ...(snowballs > 0 ? { snowballs: { increment: snowballs } } : {}),
    },
  })
}

/** PvP only counts real net profit after the player's stake and the house rake. */
export async function recordWinterPvpProfit(
  tx: Prisma.TransactionClient,
  userId: bigint,
  roundId: string,
  profitStars: number,
): Promise<void> {
  if (isWinterEventAdmin(userId) || !isWinterEventActive() || !Number.isFinite(profitStars) || profitStars <= 0) return

  const progress = await lockProgress(tx, userId)
  if (await hasLedgerEntry(tx, userId, 'PVP', roundId)) return

  const combined = progress.pvpRemainderStars + profitStars
  const snowballs = Math.floor(combined / 10)
  const remainder = Math.round((combined - snowballs * 10) * 1_000_000) / 1_000_000
  await tx.winterEventLedger.create({
    data: { userId, sourceType: 'PVP', sourceId: roundId, snowballs, starsAmount: profitStars },
  })
  await tx.winterEventProgress.update({
    where: { userId },
    data: {
      pvpRemainderStars: remainder,
      ...(snowballs > 0 ? { snowballs: { increment: snowballs } } : {}),
    },
  })
}

export async function claimWinterDaily(userId: bigint): Promise<{
  snowballs: number
  streakDay: number
  alreadyClaimed: boolean
  requiresDeposit: boolean
}> {
  if (isWinterEventAdmin(userId) || !isWinterEventActive()) {
    return { snowballs: 0, streakDay: 0, alreadyClaimed: true, requiresDeposit: false }
  }

  return prisma.$transaction(async (tx) => {
    const completedDeposits = await tx.deposit.count({ where: { userId, status: 'completed' } })
    if (completedDeposits === 0) {
      return { snowballs: 0, streakDay: 0, alreadyClaimed: false, requiresDeposit: true }
    }

    const progress = await lockProgress(tx, userId)
    const today = eventDateString(new Date())
    if (progress.lastStreakDate === today) {
      return { snowballs: 0, streakDay: progress.streakDay, alreadyClaimed: true, requiresDeposit: false }
    }

    const streakDay = progress.lastStreakDate === previousDateString(today)
      ? Math.min(progress.streakDay + 1, 5)
      : 1
    await tx.winterEventLedger.create({
      data: { userId, sourceType: 'DAILY', sourceId: today, snowballs: streakDay, starsAmount: 0 },
    })
    await tx.winterEventProgress.update({
      where: { userId },
      data: {
        snowballs: { increment: streakDay },
        streakDay,
        lastStreakDate: today,
      },
    })
    return { snowballs: streakDay, streakDay, alreadyClaimed: false, requiresDeposit: false }
  })
}

export async function getWinterEventState(userId: bigint) {
  const adminExcluded = isWinterEventAdmin(userId)
  const publicUserFilter = env.ADMIN_ID !== undefined ? { userId: { not: env.ADMIN_ID } } : {}
  const leaderboardUserFilter = adminExcluded ? {} : publicUserFilter
  const [progress, leaderboardRows, settlement, completedDepositCount, participantCount, adminUser] = await Promise.all([
    prisma.winterEventProgress.findUnique({
      where: { userId },
      include: { user: { select: { username: true, firstName: true, photoUrl: true } } },
    }),
    prisma.winterEventProgress.findMany({
      where: { snowballs: { gt: 0 }, ...leaderboardUserFilter },
      orderBy: [{ snowballs: 'desc' }, { updatedAt: 'asc' }, { userId: 'asc' }],
      take: 10,
      include: { user: { select: { username: true, firstName: true, photoUrl: true } } },
    }),
    prisma.winterEventSettlement.findUnique({ where: { eventId: WINTER_EVENT_ID } }),
    prisma.deposit.count({ where: { userId, status: 'completed' } }),
    prisma.winterEventProgress.count({ where: { snowballs: { gt: 0 }, ...publicUserFilter } }),
    adminExcluded ? prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, firstName: true, photoUrl: true },
    }) : Promise.resolve(null),
  ])
  const hasCompletedDeposit = completedDepositCount > 0
  const leaderboard = leaderboardRows.map((row, index) => ({
    rank: index + 1,
    username: row.user.username,
    firstName: row.user.firstName,
    photoUrl: row.user.photoUrl,
    snowballs: row.snowballs,
    isMe: row.userId === userId,
  }))
  const today = eventDateString(new Date())
  const yesterday = previousDateString(today)
  const rank = progress && progress.snowballs > 0
    ? (await prisma.winterEventProgress.count({
        where: {
          ...leaderboardUserFilter,
          OR: [
            { snowballs: { gt: progress.snowballs } },
            { snowballs: progress.snowballs, updatedAt: { lt: progress.updatedAt } },
            { snowballs: progress.snowballs, updatedAt: progress.updatedAt, userId: { lt: userId } },
          ],
        },
      })) + 1
    : null
  if (adminExcluded && !leaderboard.some((entry) => entry.isMe)) {
    leaderboard.push({
      rank: rank ?? participantCount + 1,
      username: progress?.user.username ?? adminUser?.username ?? null,
      firstName: progress?.user.firstName ?? adminUser?.firstName ?? 'Администратор',
      photoUrl: progress?.user.photoUrl ?? adminUser?.photoUrl ?? null,
      snowballs: progress?.snowballs ?? 0,
      isMe: true,
    })
  }
  const streakIsCurrent = progress?.lastStreakDate === today || progress?.lastStreakDate === yesterday
  let results: unknown[] = []
  if (settlement) {
    try {
      const parsed: unknown = JSON.parse(settlement.results)
      if (Array.isArray(parsed)) results = parsed
    } catch {
      results = []
    }
  }

  return {
    eventId: WINTER_EVENT_ID,
    eventEndsAt: WINTER_EVENT_END_AT.toISOString(),
    active: isWinterEventActive(),
    settled: settlement !== null,
    participantCount,
    current: {
      snowballs: progress?.snowballs ?? 0,
      streakDay: streakIsCurrent ? progress?.streakDay ?? 0 : 0,
      hasCompletedDeposit,
      dailyClaimAvailable:
        !adminExcluded && isWinterEventActive() && hasCompletedDeposit && progress?.lastStreakDate !== today,
      dailyClaimLocked: !adminExcluded && isWinterEventActive() && !hasCompletedDeposit,
      pvpRemainderStars: progress?.pvpRemainderStars ?? 0,
      caseSpendStars: progress?.caseSpendStars ?? 0,
      nextCaseMilestoneStars: CASE_MILESTONES[progress?.caseMilestoneTier ?? 0]?.stars ?? null,
      rank,
    },
    leaderboard,
    prizes: WINTER_PRIZES.map((prize, index) => ({ place: index + 1, ...prize })),
    results,
  }
}

/** Award final leaderboard prizes once, at the event cutoff. Safe to call on every server boot. */
export async function settleWinterEventIfDue(): Promise<boolean> {
  if (isWinterEventActive()) return false

  const settlement = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(2026120201)`
    if (await tx.winterEventSettlement.findUnique({ where: { eventId: WINTER_EVENT_ID } })) return null

    const winners = await tx.winterEventProgress.findMany({
      where: {
        snowballs: { gt: 0 },
        ...(env.ADMIN_ID !== undefined ? { userId: { not: env.ADMIN_ID } } : {}),
      },
      orderBy: [{ snowballs: 'desc' }, { updatedAt: 'asc' }, { userId: 'asc' }],
      take: WINTER_PRIZES.length,
      include: { user: { select: { id: true, username: true, firstName: true } } },
    })
    const results: Array<{ place: number; userId: string; username: string | null; firstName: string; prize: string }> = []

    for (const [index, winner] of winners.entries()) {
      const prize = WINTER_PRIZES[index]
      if (prize.kind === 'NFT') {
        await tx.inventoryItem.create({
          data: {
            userId: winner.userId,
            prizeId: `winter-tournament-${index + 1}`,
            prizeName: prize.name,
            prizeEmoji: prize.emoji,
            prizePrice: prize.price,
            isExternal: false,
            lockUntil: null,
            status: 'PENDING',
          },
        })
      } else {
        await tx.user.update({
          where: { id: winner.userId },
          data: { balance: { increment: prize.price } },
        })
        await logTransaction(
          winner.userId,
          'WINTER_TOURNAMENT',
          prize.price,
          `Награда новогоднего турнира: ${index + 1} место`,
          tx,
        )
      }
      results.push({
        place: index + 1,
        userId: winner.userId.toString(),
        username: winner.user.username,
        firstName: winner.user.firstName,
        prize: prize.name,
      })
    }

    await tx.winterEventSettlement.create({
      data: { eventId: WINTER_EVENT_ID, results: JSON.stringify(results) },
    })
    return results
  })

  if (!settlement) return false
  for (const result of settlement) {
    void notifyUser(
      BigInt(result.userId),
      `🏆 Новогодний турнир завершён! Вы заняли ${result.place} место. Приз: ${result.prize}.`,
    ).catch((error: unknown) => console.warn(`[WinterEvent] notify failed for ${result.userId}:`, error))
  }
  console.info(`[WinterEvent] settled with ${settlement.length} prize winners`)
  return true
}
