import type { FastifyReply, FastifyRequest, FastifyPluginAsync } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { env } from '../config/env.js'
import { authenticateTelegram } from '../middleware/auth.js'
import { prisma } from '../db/prisma.js'
import { allCases } from '../data/cases.js'
import { getTaskDefinition, getTaskDefinitions } from '../services/taskDefinitions.js'
import { notifyWinterTopFiveDisplacements, recordWinterAdminGrant } from '../services/winterEvent.js'
import type { GameCurrency } from '../utils/gameCurrency.js'

function formatMoney(amount: number, currency: GameCurrency): string {
  if (currency === 'CRYPTO') return `$${amount.toFixed(2)}`
  if (currency === 'GRAMS') return `${amount.toFixed(4)} Gram`
  return `${amount} ⭐`
}

function creditSourceLabel(type: string, details: string | null): string {
  switch (type) {
    case 'DEPOSIT': return 'Пополнение'
    case 'DEPOSIT_BONUS': return 'Бонус за пополнение'
    case 'DAILY_BONUS': return details?.startsWith('Промокод-кейс') ? 'Промокод-кейс' : 'Ежедневный бонус'
    case 'TASK_REWARD': return 'Награда за задание'
    case 'REFERRAL': return 'Реферальный бонус'
    case 'PVP_WIN': return 'Победа в PvP'
    case 'UPGRADE': return 'Выигрыш в апгрейдере'
    case 'MINES': return 'Игра «Мины»'
    case 'WINTER_TOURNAMENT': return 'Награда турнира'
    case 'SELL_NFT': return 'Продажа NFT'
    default: return type
  }
}

const channelTaskSchema = z.object({
  title: z.string().trim().min(3).max(80).optional(),
  channelUsername: z.string().trim().regex(/^@?[A-Za-z0-9_]{5,32}$/),
  reward: z.number().int().min(1).max(100_000),
  maxCompletions: z.number().int().min(1).max(100_000),
})

const taskUpdateSchema = z.object({
  reward: z.number().int().min(1).max(100_000).optional(),
  maxCompletions: z.number().int().min(1).max(100_000).nullable().optional(),
  active: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0)

const banSchema = z.object({ reason: z.string().trim().min(1).max(160) })
const winterGrantSchema = z.object({
  snowballs: z.number().int().min(0).max(100_000).default(0),
  unlockDailyStreak: z.boolean().default(false),
}).refine((value) => value.snowballs > 0 || value.unlockDailyStreak, {
  message: 'Укажи снежинки или разреши ежедневную серию',
})

async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const user = request.telegramUser
  if (!user) {
    reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
    return
  }
  if (!env.ADMIN_ID || user.id !== env.ADMIN_ID) {
    reply.code(403).send({ error: 'Forbidden', code: 'ADMIN_REQUIRED' })
  }
}

const adminPreHandler = [authenticateTelegram, requireAdmin]
const DEV_TELEGRAM_ID = 11111111n

function parseTelegramId(value: string): bigint | null {
  if (!/^\d+$/.test(value)) return null
  try {
    return BigInt(value)
  } catch {
    return null
  }
}

async function getDevUserIds(): Promise<bigint[]> {
  const devUsers = await prisma.user.findMany({
    where: { firstName: { equals: 'Dev User', mode: 'insensitive' } },
    select: { id: true },
  })
  return [...new Set([DEV_TELEGRAM_ID, ...devUsers.map((user) => user.id)])]
}

export const adminRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{ Params: { id: string }; Body: unknown }>(
    '/api/admin/winter-event/users/:id/grant',
    { preHandler: adminPreHandler },
    async (request, reply) => {
      const id = parseTelegramId(request.params.id)
      if (id === null) return reply.code(400).send({ error: 'Некорректный Telegram ID', code: 'INVALID_USER_ID' })
      const parsed = winterGrantSchema.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'Некорректная награда турнира', code: 'VALIDATION_ERROR' })
      const target = await prisma.user.findUnique({ where: { id }, select: { id: true, username: true } })
      if (!target) return reply.code(404).send({ error: 'Игрок не найден', code: 'USER_NOT_FOUND' })

      const { snowballs, unlockDailyStreak } = parsed.data
      const result = await prisma.$transaction(async (tx) => {
        if (snowballs === 0) {
          await tx.winterEventProgress.upsert({ where: { userId: id }, create: { userId: id }, update: {} })
        }
        const displacements = snowballs > 0
          ? await recordWinterAdminGrant(tx, id, `admin:${randomUUID()}`, snowballs)
          : []
        if (unlockDailyStreak) {
          await tx.winterEventProgress.update({
            where: { userId: id },
            data: { dailyStreakUnlocked: true },
          })
        }
        const progress = await tx.winterEventProgress.findUniqueOrThrow({
          where: { userId: id },
          select: { snowballs: true, dailyStreakUnlocked: true },
        })
        return { progress, displacements }
      })
      await notifyWinterTopFiveDisplacements(result.displacements)
      return { ok: true, userId: id.toString(), username: target.username, ...result.progress }
    },
  )

  fastify.get('/api/admin/bans', { preHandler: adminPreHandler }, async () => {
    const users = await prisma.user.findMany({
      where: { isBanned: true },
      select: {
        id: true,
        username: true,
        firstName: true,
        balance: true,
        isBanned: true,
        banReason: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    })

    return users.map((user) => ({ ...user, id: user.id.toString(), updatedAt: user.updatedAt.toISOString() }))
  })

  fastify.get<{ Querystring: { q?: string } }>(
    '/api/admin/users/ban-search',
    { preHandler: adminPreHandler },
    async (request) => {
      const query = request.query.q?.trim().replace(/^@/, '') ?? ''
      if (!query) return []

      const excludedIds = await getDevUserIds()
      const numericId = parseTelegramId(query)
      const users = await prisma.user.findMany({
        where: {
          id: { notIn: excludedIds },
          NOT: { firstName: { equals: 'Dev User', mode: 'insensitive' } },
          OR: [
            { username: { contains: query, mode: 'insensitive' } },
            { firstName: { contains: query, mode: 'insensitive' } },
            ...(numericId === null ? [] : [{ id: numericId }]),
          ],
        },
        select: {
          id: true,
          username: true,
          firstName: true,
          balance: true,
          isBanned: true,
          banReason: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 30,
      })

      return users.map((user) => ({ ...user, id: user.id.toString(), updatedAt: user.updatedAt.toISOString() }))
    },
  )

  fastify.post<{ Params: { id: string }; Body: unknown }>(
    '/api/admin/users/:id/ban',
    { preHandler: adminPreHandler },
    async (request, reply) => {
      const id = parseTelegramId(request.params.id)
      if (id === null) return reply.code(400).send({ error: 'Некорректный Telegram ID', code: 'INVALID_USER_ID' })
      if (id === env.ADMIN_ID) return reply.code(400).send({ error: 'Нельзя заблокировать администратора', code: 'ADMIN_BAN_FORBIDDEN' })

      const parsed = banSchema.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'Укажи причину блокировки (до 160 символов)', code: 'VALIDATION_ERROR' })

      const updated = await prisma.user.updateMany({
        where: { id },
        data: { isBanned: true, banReason: parsed.data.reason },
      })
      if (updated.count === 0) return reply.code(404).send({ error: 'Пользователь не найден', code: 'USER_NOT_FOUND' })

      const user = await prisma.user.findUniqueOrThrow({
        where: { id },
        select: { id: true, username: true, firstName: true, balance: true, isBanned: true, banReason: true, updatedAt: true },
      })
      return { ...user, id: user.id.toString(), updatedAt: user.updatedAt.toISOString() }
    },
  )

  fastify.post<{ Params: { id: string } }>(
    '/api/admin/users/:id/unban',
    { preHandler: adminPreHandler },
    async (request, reply) => {
      const id = parseTelegramId(request.params.id)
      if (id === null) return reply.code(400).send({ error: 'Некорректный Telegram ID', code: 'INVALID_USER_ID' })
      if (id === env.ADMIN_ID) return reply.code(400).send({ error: 'Нельзя менять статус администратора', code: 'ADMIN_BAN_FORBIDDEN' })

      const updated = await prisma.user.updateMany({
        where: { id },
        data: { isBanned: false, banReason: null },
      })
      if (updated.count === 0) return reply.code(404).send({ error: 'Пользователь не найден', code: 'USER_NOT_FOUND' })
      return { ok: true, id: id.toString() }
    },
  )

  fastify.get<{ Querystring: { q?: string; sort?: string } }>(
    '/api/admin/users/search',
    { preHandler: adminPreHandler },
    async (request) => {
      const excludedIds = await getDevUserIds()
      const query = request.query.q?.trim().replace(/^@/, '') ?? ''
      const sort = request.query.sort === 'balance_asc' || request.query.sort === 'username_asc'
        ? request.query.sort
        : 'balance_desc'
      const conditions: Array<{ username?: { contains: string; mode: 'insensitive' }; id?: bigint }> = []
      if (query) {
        conditions.push({ username: { contains: query, mode: 'insensitive' } })
        const numericId = parseTelegramId(query)
        if (numericId !== null) conditions.push({ id: numericId })
      }

      const users = await prisma.user.findMany({
        where: {
          id: { notIn: excludedIds },
          NOT: { firstName: { equals: 'Dev User', mode: 'insensitive' } },
          // Поиск по username/ID возвращает аккаунт независимо от баланса и NFT:
          // админ должен найти любого игрока приложения. Фильтр «от 50 ⭐ или есть NFT»
          // применяется только к общему списку без запроса.
          OR: conditions.length > 0
            ? conditions
            : [
              { balance: { gte: 50 } },
              { inventory: { some: { status: { in: ['PENDING', 'WITHDRAWAL_REQUESTED'] } } } },
            ],
        },
        select: {
          id: true,
          username: true,
          firstName: true,
          balance: true,
          isBetaMode: true,
          createdAt: true,
          inventory: {
            where: { status: { in: ['PENDING', 'WITHDRAWAL_REQUESTED'] } },
            select: { prizeName: true, prizeEmoji: true, prizePrice: true },
            orderBy: { createdAt: 'desc' },
            take: 3,
          },
        },
        take: 5000,
      })

      const inventoryAggregates = users.length > 0
        ? await prisma.inventoryItem.groupBy({
          by: ['userId'],
          where: { userId: { in: users.map((user) => user.id) }, status: { in: ['PENDING', 'WITHDRAWAL_REQUESTED'] } },
          _count: { _all: true },
          _sum: { prizePrice: true },
        })
        : []
      const inventoryByUserId = new Map(inventoryAggregates.map((entry) => [entry.userId.toString(), {
        count: entry._count._all,
        value: entry._sum.prizePrice ?? 0,
      }]))

      const results = users.map((user) => {
        const inventorySummary = inventoryByUserId.get(user.id.toString())
        const inventoryValue = inventorySummary?.value ?? 0
        return {
        id: user.id.toString(),
        username: user.username,
        firstName: user.firstName,
        balance: user.balance,
        inventoryValue,
        totalBalance: user.balance + inventoryValue,
        isBetaMode: user.isBetaMode,
        createdAt: user.createdAt.toISOString(),
        inventoryCount: inventorySummary?.count ?? 0,
        inventory: user.inventory,
        }
      })

      results.sort((left, right) => {
        if (sort === 'username_asc') {
          return (left.username ?? left.firstName).localeCompare(right.username ?? right.firstName, 'ru')
            || right.totalBalance - left.totalBalance
        }
        return sort === 'balance_asc'
          ? left.totalBalance - right.totalBalance
          : right.totalBalance - left.totalBalance
      })

      return results.slice(0, 500)
    },
  )

  fastify.get<{ Params: { id: string } }>(
    '/api/admin/users/:id',
    { preHandler: adminPreHandler },
    async (request, reply) => {
      const id = parseTelegramId(request.params.id)
      if (id === null) {
        return reply.code(400).send({ error: 'Некорректный Telegram ID', code: 'INVALID_USER_ID' })
      }
      if (id === DEV_TELEGRAM_ID) {
        return reply.code(404).send({ error: 'Пользователь не найден', code: 'USER_NOT_FOUND' })
      }

      const user = await prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          username: true,
          photoUrl: true,
          balance: true,
          gramBalance: true,
          cryptoBalance: true,
          depositUnspent: true,
          referredBy: true,
          isBetaMode: true,
          createdAt: true,
          updatedAt: true,
        },
      })
      if (!user) return reply.code(404).send({ error: 'Пользователь не найден', code: 'USER_NOT_FOUND' })
      if (user.firstName.trim().toLowerCase() === 'dev user') {
        return reply.code(404).send({ error: 'Пользователь не найден', code: 'USER_NOT_FOUND' })
      }

      const [inventory, deposits, transactions, caseOpens, upgraderAttempts] = await Promise.all([
        prisma.inventoryItem.findMany({
          where: { userId: id },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.deposit.findMany({
          where: { userId: id },
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            createdAt: true,
            txHash: true,
            gramsAmount: true,
            cryptoAmount: true,
            bonusPercent: true,
          },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.transaction.findMany({
          where: { userId: id, amount: { gt: 0 } },
          select: { id: true, type: true, amount: true, currency: true, details: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.caseOpen.findMany({
          where: { userId: id },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.upgraderAttempt.findMany({
          where: { userId: id },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
      ])

      return {
        user: {
          ...user,
          id: user.id.toString(),
          referredBy: user.referredBy?.toString() ?? null,
          refCode: `ref_${user.id.toString()}`,
          createdAt: user.createdAt.toISOString(),
          updatedAt: user.updatedAt.toISOString(),
        },
        inventory: inventory.map((item) => ({
          ...item,
          userId: item.userId.toString(),
          createdAt: item.createdAt.toISOString(),
          lockUntil: item.lockUntil?.toISOString() ?? null,
        })),
        deposits: deposits.map((deposit) => ({
          ...deposit,
          createdAt: deposit.createdAt.toISOString(),
        })),
        transactions: transactions.map((transaction) => ({
          ...transaction,
          currency: transaction.currency as GameCurrency,
          createdAt: transaction.createdAt.toISOString(),
        })),
        balanceCredits: [
          ...transactions.map((transaction) => ({
            id: `transaction-${transaction.id}`,
            source: creditSourceLabel(transaction.type, transaction.details),
            amount: transaction.amount,
            currency: transaction.currency as GameCurrency,
            details: transaction.details,
            createdAt: transaction.createdAt.toISOString(),
          })),
          ...caseOpens
            .filter((entry) => entry.prizeType === 'BALANCE' && !entry.isBetaMode)
            .map((entry) => {
              const caseItem = allCases.find((item) => item.id === entry.caseId)
              const prize = caseItem?.prizes.find((item) => item.id === entry.prizeId)
              const caseName = caseItem?.name ?? entry.caseId
              return {
                id: `case-open-${entry.id}`,
                source: entry.casePrice === 0 ? 'Бесплатный кейс' : 'Выигрыш в кейсе',
                amount: entry.prizePrice,
                currency: entry.currency as GameCurrency,
                details: `Кейс «${caseName}»: ${prize?.emoji ?? '⭐'} ${prize?.name ?? 'звёзды'}`,
                createdAt: entry.createdAt.toISOString(),
              }
            }),
        ].sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
        caseOpens: caseOpens.map((entry) => {
          const caseItem = allCases.find((item) => item.id === entry.caseId)
          const prize = caseItem?.prizes.find((item) => item.id === entry.prizeId)
          return {
            id: entry.id,
            caseId: entry.caseId,
            caseName: caseItem?.name ?? entry.caseId,
            prizeId: entry.prizeId,
            prizeName: prize?.name ?? entry.prizeId,
            prizeEmoji: prize?.emoji ?? '',
            prizeType: entry.prizeType,
            prizePrice: entry.prizePrice,
            currency: entry.currency as GameCurrency,
            casePrice: entry.casePrice,
            isBetaMode: entry.isBetaMode,
            createdAt: entry.createdAt.toISOString(),
          }
        }),
        upgraderAttempts: upgraderAttempts.map((attempt) => ({
          ...attempt,
          userId: attempt.userId.toString(),
          createdAt: attempt.createdAt.toISOString(),
        })),
      }
    },
  )

  fastify.get('/api/admin/transactions', { preHandler: adminPreHandler }, async () => {
    const excludedIds = await getDevUserIds()
    const transactions = await prisma.transaction.findMany({
      where: { type: 'DEPOSIT', amount: { gt: 0 }, userId: { notIn: excludedIds } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        user: { select: { id: true, username: true, firstName: true } },
      },
    })

    return transactions.map((transaction) => ({
      id: transaction.id,
      userId: transaction.user.id.toString(),
      username: transaction.user.username,
      firstName: transaction.user.firstName,
      type: transaction.type,
      amount: transaction.amount,
      currency: transaction.currency as GameCurrency,
      details: transaction.details,
      createdAt: transaction.createdAt.toISOString(),
    }))
  })

  fastify.get('/api/admin/history', { preHandler: adminPreHandler }, async () => {
    const excludedIds = await getDevUserIds()
    const [deposits, rounds, caseOpens, upgraderAttempts, minesRounds] = await Promise.all([
      prisma.deposit.findMany({
        where: { status: 'completed', userId: { notIn: excludedIds } },
        orderBy: { completedAt: 'desc' },
        take: 150,
      }),
      prisma.pvpRound.findMany({
        where: { status: 'finished' },
        orderBy: { finishedAt: 'desc' },
        take: 100,
        include: { participants: { where: { isBot: false, userId: { notIn: excludedIds } } } },
      }),
      prisma.caseOpen.findMany({
        where: { userId: { notIn: excludedIds } },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { user: { select: { id: true, username: true, firstName: true } } },
      }),
      prisma.upgraderAttempt.findMany({
        where: { userId: { notIn: excludedIds } },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { user: { select: { id: true, username: true, firstName: true } } },
      }),
      prisma.minesRound.findMany({
        where: { userId: { notIn: excludedIds } },
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: { user: { select: { id: true, username: true, firstName: true } } },
      }),
    ])

    const relatedUserIds = [...new Set([
      ...rounds.flatMap((round) => round.participants.map((participant) => participant.userId)),
      ...deposits.map((deposit) => deposit.userId),
    ])]
    const relatedUsers = await prisma.user.findMany({
      where: { id: { in: relatedUserIds } },
      select: { id: true, username: true, firstName: true },
    })
    const relatedUsersById = new Map(relatedUsers.map((user) => [user.id.toString(), user]))

    const depositEntries = deposits.flatMap((deposit) => {
      const user = relatedUsersById.get(deposit.userId.toString())
      if (!user) return []
      return [{
        id: deposit.id,
        userId: user.id.toString(),
        username: user.username,
        firstName: user.firstName,
        amount: deposit.currency === 'GRAMS'
          ? (deposit.gramsAmount ?? 0) * (1 + deposit.bonusPercent / 100)
          : deposit.currency === 'CRYPTO'
            ? (deposit.cryptoAmount ?? 0) * (1 + deposit.bonusPercent / 100)
            : deposit.amount + Math.floor((deposit.amount * deposit.bonusPercent) / 100),
        currency: deposit.currency,
        createdAt: (deposit.completedAt ?? deposit.createdAt).toISOString(),
      }]
    })

    const pvpEntries = rounds.flatMap((round) => round.participants.map((participant) => {
      const user = relatedUsersById.get(participant.userId.toString())
      const didWin = round.winnerId === participant.userId
      const refunded = round.winnerId === null
      const payout = didWin
        ? round.totalStars - round.rakeStars
        : refunded ? participant.stars : 0
      return {
        id: `${round.id}-${participant.id}`,
        roundId: round.id,
        userId: participant.userId.toString(),
        username: user?.username ?? participant.username,
        firstName: user?.firstName ?? (participant.isBot ? 'Бот' : 'Игрок'),
        currency: round.currency as GameCurrency,
        betAmount: participant.stars,
        payoutAmount: payout,
        totalPot: round.totalStars,
        rakeStars: round.rakeStars,
        result: refunded
          ? `ВОЗВРАТ · возвращено ${formatMoney(participant.stars, round.currency as GameCurrency)}`
          : didWin
            ? `ПОБЕДА · выплата ${formatMoney(payout, round.currency as GameCurrency)} · комиссия ${formatMoney(round.rakeStars, round.currency as GameCurrency)}`
            : `ПРОИГРЫШ · ставка ${formatMoney(participant.stars, round.currency as GameCurrency)}`,
        outcome: refunded ? 'REFUND' as const : didWin ? 'WIN' as const : 'LOSS' as const,
        createdAt: (round.finishedAt ?? round.createdAt).toISOString(),
      }
    }))

    const caseEntries = caseOpens.map((entry) => {
      const caseItem = allCases.find((item) => item.id === entry.caseId)
      const prize = caseItem?.prizes.find((item) => item.id === entry.prizeId)
      const prizeName = prize?.name ?? entry.prizeId
      const currency = entry.currency as GameCurrency
      const prizeLabel = entry.prizeType === 'BALANCE'
        ? `+${formatMoney(entry.prizePrice, currency)}`
        : `${prize?.emoji ?? '🎁'} ${prizeName} (${formatMoney(entry.prizePrice, currency)})`
      return {
        id: `case-${entry.id}`,
        kind: 'CASE_OPEN' as const,
        userId: entry.user.id.toString(),
        username: entry.user.username,
        firstName: entry.user.firstName,
        title: `Кейс «${caseItem?.name ?? entry.caseId}» открыт`,
        casePrice: entry.isBetaMode ? 0 : entry.casePrice ?? caseItem?.price ?? 0,
        currency,
        prizeName,
        prizeEmoji: prize?.emoji ?? '🎁',
        prizeType: entry.prizeType,
        prizePrice: entry.prizePrice,
        result: entry.isBetaMode ? `БЕТА · выпало бы: ${prizeLabel}` : `ВЫИГРАНО · ${prizeLabel}`,
        won: true,
        isBetaMode: entry.isBetaMode,
        createdAt: entry.createdAt.toISOString(),
      }
    })

    const upgradeEntries = upgraderAttempts.map((attempt) => ({
      id: `upgrade-${attempt.id}`,
      kind: 'UPGRADE' as const,
      userId: attempt.user.id.toString(),
      username: attempt.user.username,
      firstName: attempt.user.firstName,
      title: `Апгрейд · цель ${attempt.targetNftEmoji} ${attempt.targetNftName}`,
      betAmount: attempt.betAmount,
      targetNftName: attempt.targetNftName,
      targetNftEmoji: attempt.targetNftEmoji,
      targetNftPrice: attempt.targetNftPrice,
      currency: attempt.currency as GameCurrency,
      winAmount: attempt.winAmount,
      chance: attempt.chance,
      result: attempt.win
        ? attempt.isBetaMode
          ? `БЕТА · выпал бы NFT за ${formatMoney(attempt.targetNftPrice, attempt.currency as GameCurrency)}`
          : `ПОБЕДА · выпал NFT за ${formatMoney(attempt.targetNftPrice, attempt.currency as GameCurrency)}, выплата ${formatMoney(attempt.winAmount, attempt.currency as GameCurrency)}`
        : `${attempt.isBetaMode ? 'БЕТА · ' : ''}ПРОИГРЫШ · NFT не выпал`,
      won: attempt.win,
      isBetaMode: attempt.isBetaMode,
      createdAt: attempt.createdAt.toISOString(),
    }))

    const minesEntries = minesRounds.map((round) => ({
      id: round.id,
      kind: 'MINES' as const,
      userId: round.user.id.toString(),
      username: round.user.username,
      firstName: round.user.firstName,
      status: round.status,
      currency: round.currency as GameCurrency,
      bet: round.bet,
      betStars: round.betStars,
      boardDimension: round.boardDimension,
      mineCount: round.mineCount,
      mines: round.mines,
      revealed: round.revealed,
      multiplier: round.multiplier,
      payout: round.payout,
      isBetaMode: round.isBetaMode,
      createdAt: round.createdAt.toISOString(),
      finishedAt: round.finishedAt?.toISOString() ?? null,
    }))

    return {
      deposits: depositEntries,
      pvp: pvpEntries.sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 200),
      cases: caseEntries,
      upgrades: upgradeEntries,
      mines: minesEntries,
    }
  })

  fastify.get('/api/admin/tasks', { preHandler: adminPreHandler }, async () => {
    const definitions = await getTaskDefinitions()
    return Promise.all(definitions.map(async (task) => ({
      ...task,
      channelUsername: task.channelUsername ?? null,
      completedByCount: await prisma.userTask.count({ where: { taskId: task.id, claimed: true } }),
      maxCompletions: task.maxCompletions ?? null,
      active: task.active !== false,
    })))
  })

  fastify.post('/api/admin/tasks', { preHandler: adminPreHandler }, async (request, reply) => {
    const parsed = channelTaskSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Проверь канал, награду и лимит выполнений', code: 'VALIDATION_ERROR' })
    }

    const channelUsername = parsed.data.channelUsername.replace(/^@/, '')
    const id = `task-channel-${randomUUID()}`
    const title = parsed.data.title || `Подписка на @${channelUsername}`
    const task = await prisma.managedTask.create({
      data: {
        id,
        title,
        description: `Подпишись на @${channelUsername}`,
        reward: parsed.data.reward,
        emoji: '📢',
        type: 'channel_subscription',
        channelUsername,
        maxCompletions: parsed.data.maxCompletions,
        active: true,
      },
    })
    return reply.code(201).send({ ...task, completedByCount: 0 })
  })

  fastify.patch<{ Params: { id: string } }>(
    '/api/admin/tasks/:id',
    { preHandler: adminPreHandler },
    async (request, reply) => {
      const parsed = taskUpdateSchema.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Некорректные настройки задания', code: 'VALIDATION_ERROR' })
      }

      const current = await getTaskDefinition(request.params.id)
      if (!current) return reply.code(404).send({ error: 'Задание не найдено', code: 'TASK_NOT_FOUND' })

      const maxCompletions = 'maxCompletions' in parsed.data
        ? parsed.data.maxCompletions ?? null
        : current.maxCompletions ?? null
      const task = await prisma.managedTask.upsert({
        where: { id: current.id },
        create: {
          id: current.id,
          title: current.title,
          description: current.description,
          reward: parsed.data.reward ?? current.reward,
          snowballsReward: current.snowballsReward ?? 0,
          emoji: current.emoji,
          type: current.type,
          target: current.target ?? null,
          channelUsername: current.channelUsername ?? null,
          link: current.link ?? null,
          maxCompletions,
          active: parsed.data.active ?? current.active ?? true,
        },
        update: {
          ...(parsed.data.reward !== undefined ? { reward: parsed.data.reward } : {}),
          ...('maxCompletions' in parsed.data ? { maxCompletions } : {}),
          ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
        },
      })
      const completedByCount = await prisma.userTask.count({ where: { taskId: current.id, claimed: true } })
      return { ...task, completedByCount }
    },
  )
}
