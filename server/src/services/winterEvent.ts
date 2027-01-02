import type { Prisma } from '@prisma/client'
import { env } from '../config/env.js'
import { prisma } from '../db/prisma.js'
import { notifyUser } from './bot.js'
import { logTransaction } from './transaction.js'

export const WINTER_EVENT_ID = 'tournament-2027'
/** Новый турнир идёт 12 дней: до 15 января 2027, 00:00 по Кызылорде. */
export const TOURNAMENT_END_AT = new Date('2027-01-14T19:00:00.000Z')

export interface WinterTopFiveDisplacement {
  displacedUserId: bigint
  overtakerName: string
  newRank: number
}

interface WinterRankedUser {
  userId: bigint
  user: { username: string | null; firstName: string }
}

const CASE_SNOWBALL_TIERS = [
  { minStars: 100, snowballs: 3 },
  { minStars: 250, snowballs: 5 },
  { minStars: 500, snowballs: 8 },
  { minStars: 1_000, snowballs: 15 },
  { minStars: 2_000, snowballs: 20 },
  { minStars: 5_000, snowballs: 30 },
] as const

const MINES_SNOWBALL_TIERS = [
  { minStars: 10, snowballs: 1 },
  { minStars: 100, snowballs: 3 },
  { minStars: 250, snowballs: 5 },
  { minStars: 500, snowballs: 8 },
  { minStars: 1_000, snowballs: 15 },
  { minStars: 2_000, snowballs: 20 },
  { minStars: 5_000, snowballs: 30 },
] as const

const MINES_FIRST_BET_BONUS = 3
/** Снежинки за «Мины» даются только за раунд, доведённый до множителя от 1.2×. */
export const MINES_SNOWBALL_MIN_MULTIPLIER = 1.2

const WINTER_PRIZES = [
  { kind: 'NFT', name: 'Случайный NFT', emoji: '🎁', price: 0 },
  { kind: 'NFT', name: 'Алмаз', emoji: '💎', price: 100 },
  { kind: 'NFT', name: 'Ракета', emoji: '🚀', price: 50 },
  { kind: 'NFT', name: 'Мишка', emoji: '🧸', price: 15 },
  { kind: 'NFT', name: 'Мишка', emoji: '🧸', price: 15 },
] as const

/** Пул подарков для 1 места: победитель получает случайный NFT из списка. */
const RANDOM_NFT_POOL = [
  { name: 'Love Potion', emoji: '🧪', price: 1_480 },
  { name: 'Top Hat', emoji: '🎩', price: 1_040 },
  { name: 'Crystal Ball', emoji: '🔮', price: 1_250 },
  { name: 'Genie Lamp', emoji: '🪔', price: 3_460 },
  { name: 'Voodoo Doll', emoji: '🧸', price: 3_610 },
  { name: 'Record Player', emoji: '📻', price: 1_280 },
  { name: 'Jelly Bunny', emoji: '🐰', price: 744 },
  { name: 'Diamond Ring', emoji: '💍', price: 3_150 },
] as const

/** Случайный приз среди участников: 10 игроков получают по 10 ⭐. */
const RANDOM_STARS_WINNERS = 10
const RANDOM_STARS_PRIZE = 10

function progressKey(userId: bigint) {
  return { eventId_userId: { eventId: WINTER_EVENT_ID, userId } }
}

/** Снимок топ-3 на 30.12.2026: эти игроки уже были в топ-3 и получают NFT без 21-дневного удержания. */
const WINTER_TOP3_SNAPSHOT_USER_IDS = new Set(['8566507546', '5740406553', '7650680513'])
const DEPOSIT_HOLD_MS = 21 * 24 * 60 * 60 * 1000

export function isWinterEventActive(now = Date.now()): boolean {
  return now < TOURNAMENT_END_AT.getTime()
}

/** Финальный день турнира: усиления для игроков. */
export const FINAL_DAY_PROMO_START_AT = Date.parse('2026-12-30T00:00:00.000Z')
export const FINAL_DAY_DEPOSIT_BONUS_PERCENT = 15
/** Снежинки за игры (кейсы, «Мины», PvP) в финальный день удваиваются. */
export const FINAL_DAY_GAME_SNOWBALL_MULTIPLIER = 2
/** Удача в играх: шансы выигрыша/редких призов повышаются на 5%. */
export const FINAL_DAY_LUCK_MULTIPLIER = 1.05

export function isFinalDayPromoActive(now = Date.now()): boolean {
  return now >= FINAL_DAY_PROMO_START_AT && isWinterEventActive(now)
}

function isWinterEventAdmin(userId: bigint): boolean {
  return env.ADMIN_ID !== undefined && userId === env.ADMIN_ID
}

async function lockProgress(
  tx: Prisma.TransactionClient,
  userId: bigint,
) {
  await lockWinterLeaderboard(tx)
  await tx.winterEventProgress.upsert({
    where: progressKey(userId),
    create: { eventId: WINTER_EVENT_ID, userId },
    update: {},
  })
  await tx.$queryRaw`
    SELECT "userId" FROM winter_event_progress WHERE "eventId" = ${WINTER_EVENT_ID} AND "userId" = ${userId} FOR UPDATE
  `
  const progress = await tx.winterEventProgress.findUnique({ where: progressKey(userId) })
  if (!progress) throw new Error('Winter event progress row was not created')
  return progress
}

async function lockWinterLeaderboard(tx: Prisma.TransactionClient): Promise<void> {
  // Serialize score changes so concurrent deposits/cases cannot miss a displacement.
  // Функция возвращает void: Prisma не умеет читать колонку такого типа (P2010),
  // поэтому сравниваем результат с NULL и возвращаем boolean.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(2026120801) IS NULL AS locked`
}

async function getWinterTopRows(
  tx: Prisma.TransactionClient,
  take: number,
): Promise<WinterRankedUser[]> {
  const where: Prisma.WinterEventProgressWhereInput = {
    eventId: WINTER_EVENT_ID,
    snowballs: { gt: 0 },
    ...(env.ADMIN_ID !== undefined ? { userId: { not: env.ADMIN_ID } } : {}),
  }
  return tx.winterEventProgress.findMany({
    where,
    orderBy: [{ snowballs: 'desc' }, { updatedAt: 'asc' }, { userId: 'asc' }],
    take,
    include: { user: { select: { username: true, firstName: true } } },
  })
}

async function findTopFiveDisplacements(
  tx: Prisma.TransactionClient,
  previousTopFive: WinterRankedUser[],
  overtakerId: bigint,
): Promise<WinterTopFiveDisplacement[]> {
  if (isWinterEventAdmin(overtakerId) || previousTopFive.length === 0) return []

  const currentTopSix = await getWinterTopRows(tx, 6)
  const overtakerRank = currentTopSix.findIndex((entry) => entry.userId === overtakerId) + 1
  if (overtakerRank === 0) return []

  const previousOvertakerRank = previousTopFive.findIndex((entry) => entry.userId === overtakerId) + 1
  const overtaker = currentTopSix[overtakerRank - 1]
  const overtakerName = overtaker.user.username ? `@${overtaker.user.username}` : overtaker.user.firstName

  return previousTopFive.flatMap((entry, index) => {
    const previousRank = index + 1
    const newRank = currentTopSix.findIndex((candidate) => candidate.userId === entry.userId) + 1
    const wasBelowThisPlayer = previousOvertakerRank === 0 || previousOvertakerRank > previousRank
    if (newRank <= previousRank || overtakerRank >= newRank || !wasBelowThisPlayer) return []
    return [{ displacedUserId: entry.userId, overtakerName, newRank }]
  })
}

export async function notifyWinterTopFiveDisplacements(
  displacements: WinterTopFiveDisplacement[],
): Promise<void> {
  await Promise.all(displacements.map(({ displacedUserId, overtakerName, newRank }) =>
    notifyUser(
      displacedUserId,
      `❄️ В турнире по снежинкам вас сместил ${overtakerName}. Теперь вы на ${newRank}-м месте рейтинга.`,
    ),
  ))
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

export type WinterSnowflakeGiftClaimResult =
  | { status: 'CLAIMED'; snowballs: number }
  | { status: 'ALREADY_CLAIMED' | 'NOT_FOUND' | 'EXPIRED' }

/** Redeem a personal Telegram button exactly once for its assigned account. */
export async function claimWinterSnowflakeGift(
  userId: bigint,
  giftId: string,
): Promise<WinterSnowflakeGiftClaimResult> {
  const result = await prisma.$transaction(async (tx): Promise<{
    claim: WinterSnowflakeGiftClaimResult
    displacements: WinterTopFiveDisplacement[]
  }> => {
    await tx.$queryRaw`SELECT "id" FROM winter_snowflake_gifts WHERE "id" = ${giftId} FOR UPDATE`
    const gift = await tx.winterSnowflakeGift.findUnique({ where: { id: giftId } })
    if (!gift || gift.userId !== userId) {
      return { claim: { status: 'NOT_FOUND' }, displacements: [] }
    }
    if (gift.claimedAt) {
      return { claim: { status: 'ALREADY_CLAIMED' }, displacements: [] }
    }
    if (!isWinterEventActive()) {
      return { claim: { status: 'EXPIRED' }, displacements: [] }
    }

    await lockProgress(tx, userId)
    if (!isWinterEventActive()) {
      return { claim: { status: 'EXPIRED' }, displacements: [] }
    }

    const previousTopFive = isWinterEventAdmin(userId) ? [] : await getWinterTopRows(tx, 5)
    await tx.winterEventLedger.create({
      data: {
        userId,
        sourceType: 'GIFT',
        sourceId: gift.id,
        snowballs: gift.snowballs,
        starsAmount: 0,
      },
    })
    await tx.winterEventProgress.update({
      where: progressKey(userId),
      data: { snowballs: { increment: gift.snowballs } },
    })
    await tx.winterSnowflakeGift.update({
      where: { id: gift.id },
      data: { claimedAt: new Date() },
    })

    const displacements = isWinterEventAdmin(userId)
      ? []
      : await findTopFiveDisplacements(tx, previousTopFive, userId)
    return {
      claim: { status: 'CLAIMED', snowballs: gift.snowballs },
      displacements,
    }
  })

  await notifyWinterTopFiveDisplacements(result.displacements)
  return result.claim
}

/** A confirmed deposit gives one snowball per 10 paid Stars-equivalent, excluding bonuses. */
export async function recordWinterDeposit(
  tx: Prisma.TransactionClient,
  userId: bigint,
  depositId: string,
  paidStarsEquivalent: number,
): Promise<WinterTopFiveDisplacement[]> {
  if (!isWinterEventActive() || !Number.isFinite(paidStarsEquivalent) || paidStarsEquivalent <= 0) return []

  await lockProgress(tx, userId)
  if (!isWinterEventActive()) return []
  if (await hasLedgerEntry(tx, userId, 'DEPOSIT', depositId)) return []

  const snowballs = Math.floor(paidStarsEquivalent / 10)
  if (snowballs <= 0) {
    await tx.winterEventLedger.create({
      data: { userId, sourceType: 'DEPOSIT', sourceId: depositId, snowballs, starsAmount: paidStarsEquivalent },
    })
    return []
  }
  const previousTopFive = isWinterEventAdmin(userId) ? [] : await getWinterTopRows(tx, 5)
  await tx.winterEventLedger.create({
    data: { userId, sourceType: 'DEPOSIT', sourceId: depositId, snowballs, starsAmount: paidStarsEquivalent },
  })
  if (snowballs > 0) {
    await tx.winterEventProgress.update({
      where: progressKey(userId),
      data: { snowballs: { increment: snowballs } },
    })
  }
  return isWinterEventAdmin(userId) ? [] : findTopFiveDisplacements(tx, previousTopFive, userId)
}

/** Each paid case open grants snowballs from its own Stars-equivalent price tier. */
export async function recordWinterCaseSpend(
  tx: Prisma.TransactionClient,
  userId: bigint,
  caseOpenId: string,
  paidStarsEquivalent: number,
): Promise<WinterTopFiveDisplacement[]> {
  if (!isWinterEventActive() || !Number.isFinite(paidStarsEquivalent) || paidStarsEquivalent <= 0) return []

  await lockProgress(tx, userId)
  if (!isWinterEventActive()) return []
  if (await hasLedgerEntry(tx, userId, 'CASE', caseOpenId)) return []

  const baseSnowballs = CASE_SNOWBALL_TIERS.reduce(
    (reward, tier) => (paidStarsEquivalent >= tier.minStars ? tier.snowballs : reward),
    0,
  )
  const snowballs = baseSnowballs * (isFinalDayPromoActive() ? FINAL_DAY_GAME_SNOWBALL_MULTIPLIER : 1)

  if (snowballs <= 0) {
    await tx.winterEventLedger.create({
      data: { userId, sourceType: 'CASE', sourceId: caseOpenId, snowballs, starsAmount: paidStarsEquivalent },
    })
    await tx.winterEventProgress.update({
      where: progressKey(userId),
      data: { caseSpendStars: { increment: paidStarsEquivalent } },
    })
    return []
  }
  const previousTopFive = isWinterEventAdmin(userId) ? [] : await getWinterTopRows(tx, 5)

  await tx.winterEventLedger.create({
    data: { userId, sourceType: 'CASE', sourceId: caseOpenId, snowballs, starsAmount: paidStarsEquivalent },
  })
  await tx.winterEventProgress.update({
    where: progressKey(userId),
    data: {
      caseSpendStars: { increment: paidStarsEquivalent },
      ...(snowballs > 0 ? { snowballs: { increment: snowballs } } : {}),
    },
  })
  return isWinterEventAdmin(userId) ? [] : findTopFiveDisplacements(tx, previousTopFive, userId)
}

/** Реальный раунд в «Минах» с множителем от 1.2×: снежинки по уровню ставки + 3 ❄️ за первую ставку. */
export async function recordWinterMinesBet(
  tx: Prisma.TransactionClient,
  userId: bigint,
  roundId: string,
  betStars: number,
  multiplier: number,
): Promise<WinterTopFiveDisplacement[]> {
  if (!isWinterEventActive() || !Number.isFinite(betStars) || betStars <= 0) return []
  if (!Number.isFinite(multiplier) || multiplier < MINES_SNOWBALL_MIN_MULTIPLIER) return []

  await lockProgress(tx, userId)
  if (!isWinterEventActive()) return []
  if (await hasLedgerEntry(tx, userId, 'MINES', roundId)) return []

  const tierSnowballs = MINES_SNOWBALL_TIERS.reduce(
    (reward, tier) => (betStars >= tier.minStars ? tier.snowballs : reward),
    0,
  )
  const firstBonus = (await hasLedgerEntry(tx, userId, 'MINES_BONUS', `${WINTER_EVENT_ID}:first`))
    ? 0
    : MINES_FIRST_BET_BONUS
  const snowballs = (tierSnowballs + firstBonus) * (isFinalDayPromoActive() ? FINAL_DAY_GAME_SNOWBALL_MULTIPLIER : 1)
  const previousTopFive = snowballs > 0 && !isWinterEventAdmin(userId)
    ? await getWinterTopRows(tx, 5)
    : []

  await tx.winterEventLedger.create({
    data: { userId, sourceType: 'MINES', sourceId: roundId, snowballs: tierSnowballs, starsAmount: betStars },
  })
  if (firstBonus > 0) {
    await tx.winterEventLedger.create({
      data: { userId, sourceType: 'MINES_BONUS', sourceId: `${WINTER_EVENT_ID}:first`, snowballs: firstBonus, starsAmount: 0 },
    })
  }
  if (snowballs > 0) {
    await tx.winterEventProgress.update({
      where: progressKey(userId),
      data: { snowballs: { increment: snowballs } },
    })
  }
  return snowballs > 0 && !isWinterEventAdmin(userId)
    ? findTopFiveDisplacements(tx, previousTopFive, userId)
    : []
}

/** Снежинки за ставку в новых играх («Слоты», «Айс Арена») по уровням, как в «Минах». */
export async function recordWinterGameBet(
  tx: Prisma.TransactionClient,
  userId: bigint,
  sourceType: 'SLOTS' | 'ICE',
  sourceId: string,
  betStars: number,
  qualified: boolean,
): Promise<WinterTopFiveDisplacement[]> {
  if (!isWinterEventActive() || !Number.isFinite(betStars) || betStars <= 0 || !qualified) return []

  await lockProgress(tx, userId)
  if (!isWinterEventActive()) return []
  if (await hasLedgerEntry(tx, userId, sourceType, sourceId)) return []

  const tierSnowballs = MINES_SNOWBALL_TIERS.reduce(
    (reward, tier) => (betStars >= tier.minStars ? tier.snowballs : reward),
    0,
  )
  const snowballs = tierSnowballs * (isFinalDayPromoActive() ? FINAL_DAY_GAME_SNOWBALL_MULTIPLIER : 1)
  const previousTopFive = snowballs > 0 && !isWinterEventAdmin(userId)
    ? await getWinterTopRows(tx, 5)
    : []

  await tx.winterEventLedger.create({
    data: { userId, sourceType, sourceId, snowballs, starsAmount: betStars },
  })
  if (snowballs > 0) {
    await tx.winterEventProgress.update({
      where: progressKey(userId),
      data: { snowballs: { increment: snowballs } },
    })
  }
  return snowballs > 0 && !isWinterEventAdmin(userId)
    ? findTopFiveDisplacements(tx, previousTopFive, userId)
    : []
}

/** Adds admin-granted snowballs and returns any public top-five displacement messages. */
export async function recordWinterAdminGrant(
  tx: Prisma.TransactionClient,
  userId: bigint,
  sourceId: string,
  snowballs: number,
  sourceType = 'ADMIN',
): Promise<WinterTopFiveDisplacement[]> {
  if (snowballs <= 0) return []

  await lockProgress(tx, userId)
  const previousTopFive = isWinterEventAdmin(userId) ? [] : await getWinterTopRows(tx, 5)
  await tx.winterEventLedger.create({
    data: { userId, sourceType, sourceId, snowballs, starsAmount: 0 },
  })
  await tx.winterEventProgress.update({
    where: progressKey(userId),
    data: { snowballs: { increment: snowballs } },
  })
  return isWinterEventAdmin(userId) ? [] : findTopFiveDisplacements(tx, previousTopFive, userId)
}

/** PvP only counts real net profit after the player's stake and the house rake. */
export async function recordWinterPvpProfit(
  tx: Prisma.TransactionClient,
  userId: bigint,
  roundId: string,
  profitStars: number,
): Promise<WinterTopFiveDisplacement[]> {
  if (!isWinterEventActive() || !Number.isFinite(profitStars) || profitStars <= 0) return []

  const progress = await lockProgress(tx, userId)
  if (!isWinterEventActive()) return []
  if (await hasLedgerEntry(tx, userId, 'PVP', roundId)) return []

  const combined = progress.pvpRemainderStars + profitStars
  const snowballs = Math.floor(combined / 10) * (isFinalDayPromoActive() ? FINAL_DAY_GAME_SNOWBALL_MULTIPLIER : 1)
  const remainder = Math.round((combined - snowballs * 10) * 1_000_000) / 1_000_000
  const previousTopFive = snowballs > 0 && !isWinterEventAdmin(userId)
    ? await getWinterTopRows(tx, 5)
    : []
  await tx.winterEventLedger.create({
    data: { userId, sourceType: 'PVP', sourceId: roundId, snowballs, starsAmount: profitStars },
  })
  await tx.winterEventProgress.update({
    where: progressKey(userId),
    data: {
      pvpRemainderStars: remainder,
      ...(snowballs > 0 ? { snowballs: { increment: snowballs } } : {}),
    },
  })
  return snowballs > 0 ? findTopFiveDisplacements(tx, previousTopFive, userId) : []
}

export async function getWinterEventState(userId: bigint) {
  const adminExcluded = isWinterEventAdmin(userId)
  const publicUserFilter = env.ADMIN_ID !== undefined ? { userId: { not: env.ADMIN_ID } } : {}
  const [progress, leaderboardRows, settlement, participantCount] = await Promise.all([
    prisma.winterEventProgress.findUnique({ where: progressKey(userId) }),
    prisma.winterEventProgress.findMany({
      where: { eventId: WINTER_EVENT_ID, snowballs: { gt: 0 }, ...publicUserFilter },
      orderBy: [{ snowballs: 'desc' }, { updatedAt: 'asc' }, { userId: 'asc' }],
      take: 10,
      include: { user: { select: { username: true, firstName: true, photoUrl: true } } },
    }),
    prisma.winterEventSettlement.findUnique({ where: { eventId: WINTER_EVENT_ID } }),
    prisma.winterEventProgress.count({ where: { eventId: WINTER_EVENT_ID, snowballs: { gt: 0 }, ...publicUserFilter } }),
  ])
  const leaderboard = leaderboardRows.map((row, index) => ({
    rank: index + 1,
    username: row.user.username,
    firstName: row.user.firstName,
    photoUrl: row.user.photoUrl,
    snowballs: row.snowballs,
    isMe: row.userId === userId,
  }))
  const rank = !adminExcluded && progress && progress.snowballs > 0
    ? (await prisma.winterEventProgress.count({
        where: {
          eventId: WINTER_EVENT_ID,
          ...publicUserFilter,
          OR: [
            { snowballs: { gt: progress.snowballs } },
            { snowballs: progress.snowballs, updatedAt: { lt: progress.updatedAt } },
            { snowballs: progress.snowballs, updatedAt: progress.updatedAt, userId: { lt: userId } },
          ],
        },
      })) + 1
    : null
  let results: unknown[] = []
  let bonusWinners: unknown[] = []
  if (settlement) {
    try {
      const parsed: unknown = JSON.parse(settlement.results)
      if (Array.isArray(parsed)) {
        results = parsed
      } else if (parsed && typeof parsed === 'object') {
        const stored = parsed as { winners?: unknown; bonusWinners?: unknown }
        if (Array.isArray(stored.winners)) results = stored.winners
        if (Array.isArray(stored.bonusWinners)) bonusWinners = stored.bonusWinners
      }
    } catch {
      results = []
    }
  }

  return {
    eventId: WINTER_EVENT_ID,
    eventEndsAt: TOURNAMENT_END_AT.toISOString(),
    active: isWinterEventActive(),
    settled: settlement !== null,
    participantCount,
    current: {
      snowballs: progress?.snowballs ?? 0,
      pvpRemainderStars: progress?.pvpRemainderStars ?? 0,
      caseSpendStars: progress?.caseSpendStars ?? 0,
      nextCaseMilestoneStars: null,
      rank,
    },
    leaderboard,
    prizes: WINTER_PRIZES.map((prize, index) => ({ place: index + 1, ...prize })),
    randomStars: { winners: RANDOM_STARS_WINNERS, amount: RANDOM_STARS_PRIZE },
    results,
    bonusWinners,
  }
}

/** Award final leaderboard prizes once, at the event cutoff. Safe to call on every server boot. */
export async function settleWinterEventIfDue(): Promise<boolean> {
  if (isWinterEventActive()) return false

  const settlement = await prisma.$transaction(async (tx) => {
    await lockWinterLeaderboard(tx)
    if (await tx.winterEventSettlement.findUnique({ where: { eventId: WINTER_EVENT_ID } })) return null

    const winners = await tx.winterEventProgress.findMany({
      where: {
        eventId: WINTER_EVENT_ID,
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
      // 1 место — случайный NFT из пула подарков.
      const prizeItem = index === 0
        ? RANDOM_NFT_POOL[Math.floor(Math.random() * RANDOM_NFT_POOL.length)]
        : { name: prize.name, emoji: prize.emoji, price: prize.price }
      if (prize.kind === 'NFT') {
        // Новый игрок в топ-3, который пополнял баланс звёздами, получает NFT с удержанием 21 день.
        const isTop3Place = index < 3
        const isNewTop3 = isTop3Place && !WINTER_TOP3_SNAPSHOT_USER_IDS.has(winner.userId.toString())
        let lockUntil: Date | null = null
        if (isNewTop3) {
          const starsDeposit = await tx.deposit.findFirst({
            where: { userId: winner.userId, status: 'completed', currency: 'STARS' },
            select: { id: true },
          })
          if (starsDeposit) {
            lockUntil = new Date(Date.now() + DEPOSIT_HOLD_MS)
          }
        }
        // Всем NFT-призёрам вывод открывается через 1 час; продажа без ограничений.
        const withdrawLockUntil = lockUntil ? null : new Date(Date.now() + 60 * 60 * 1000)
        await tx.inventoryItem.create({
          data: {
            userId: winner.userId,
            prizeId: `tournament-2027-${index + 1}`,
            prizeName: prizeItem.name,
            prizeEmoji: prizeItem.emoji,
            prizePrice: prizeItem.price,
            isExternal: false,
            lockUntil,
            withdrawLockUntil,
            status: 'PENDING',
          },
        })
      } else {
        await tx.user.update({
          where: { id: winner.userId },
          data: { balance: { increment: prizeItem.price } },
        })
        await logTransaction(
          winner.userId,
          'WINTER_TOURNAMENT',
          prizeItem.price,
          `Награда турнира: ${index + 1} место`,
          tx,
        )
      }
      results.push({
        place: index + 1,
        userId: winner.userId.toString(),
        username: winner.user.username,
        firstName: winner.user.firstName,
        prize: prizeItem.name,
      })
    }

    // Случайный приз среди участников: 10 случайных игроков получают по 10 ⭐.
    const participants = await tx.winterEventProgress.findMany({
      where: {
        eventId: WINTER_EVENT_ID,
        snowballs: { gt: 0 },
        ...(env.ADMIN_ID !== undefined ? { userId: { not: env.ADMIN_ID } } : {}),
      },
      select: { userId: true, user: { select: { username: true, firstName: true } } },
    })
    const shuffled = [...participants]
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    const bonusWinners: Array<{ userId: string; username: string | null; firstName: string; prize: string }> = []
    for (const lucky of shuffled.slice(0, RANDOM_STARS_WINNERS)) {
      await tx.user.update({
        where: { id: lucky.userId },
        data: { balance: { increment: RANDOM_STARS_PRIZE } },
      })
      await logTransaction(
        lucky.userId,
        'WINTER_TOURNAMENT',
        RANDOM_STARS_PRIZE,
        'Случайный приз турнира: +10 ⭐',
        tx,
      )
      bonusWinners.push({
        userId: lucky.userId.toString(),
        username: lucky.user.username,
        firstName: lucky.user.firstName,
        prize: `+${RANDOM_STARS_PRIZE} ⭐`,
      })
    }

    await tx.winterEventSettlement.create({
      data: { eventId: WINTER_EVENT_ID, results: JSON.stringify({ winners: results, bonusWinners }) },
    })
    return { winners: results, bonusWinners }
  })

  if (!settlement) return false
  for (const result of settlement.winners) {
    void notifyUser(
      BigInt(result.userId),
      `🏆 Турнир завершён! Вы заняли ${result.place} место. Приз: ${result.prize}.`,
    ).catch((error: unknown) => console.warn(`[WinterEvent] notify failed for ${result.userId}:`, error))
  }
  for (const lucky of settlement.bonusWinners) {
    void notifyUser(
      BigInt(lucky.userId),
      `🎁 Турнир завершён! Вам выпал случайный приз: ${lucky.prize}.`,
    ).catch((error: unknown) => console.warn(`[WinterEvent] notify failed for ${lucky.userId}:`, error))
  }
  console.info(`[WinterEvent] settled with ${settlement.winners.length} prize winners and ${settlement.bonusWinners.length} random stars winners`)
  return true
}
