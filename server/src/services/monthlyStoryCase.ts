import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma.js'
import {
  DAILY_BONUS_NO_DEPOSIT_LIMIT,
  DAILY_BONUS_NO_DEPOSIT_LOW_PRIZE,
  DAILY_BONUS_NO_DEPOSIT_PRIZE,
  dailyBonusPrizes,
  type DailyBonusPrize,
} from '../data/dailyBonus.js'
import { pickDailyBonusPrize } from '../utils/prize.js'
import { GameError } from './game.js'
import { logTransaction } from './transaction.js'

const SHARE_PREPARATION_TTL_MS = 2 * 60 * 60 * 1000
const STORY_CASE_TRANSACTION_DETAILS = 'Ежемесячный кейс из Stories'

export interface MonthlyStoryCaseState {
  available: boolean
  nextAvailableAt: Date | null
  sharePrepared: boolean
}

export interface MonthlyStoryCasePrize {
  id: string
  label: string
  emoji: string
  amount: number
  type: 'BALANCE' | 'NFT'
}

function addCalendarMonth(date: Date): Date {
  const next = new Date(date)
  const originalDay = next.getUTCDate()
  next.setUTCDate(1)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const lastDayOfTargetMonth = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
  ).getUTCDate()
  next.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth))
  return next
}

function stateFromProgress(
  progress: { lastOpenedAt: Date | null; sharePreparedAt: Date | null } | null,
  now: Date,
): MonthlyStoryCaseState {
  const nextAvailableAt = progress?.lastOpenedAt ? addCalendarMonth(progress.lastOpenedAt) : null
  const available = nextAvailableAt === null || now >= nextAvailableAt
  const preparedAt = progress?.sharePreparedAt
  const sharePrepared = Boolean(
    available &&
      preparedAt &&
      now.getTime() >= preparedAt.getTime() &&
      now.getTime() - preparedAt.getTime() <= SHARE_PREPARATION_TTL_MS,
  )

  return { available, nextAvailableAt, sharePrepared }
}

export async function getMonthlyStoryCaseState(userId: bigint): Promise<MonthlyStoryCaseState> {
  const progress = await prisma.monthlyStoryCaseProgress.findUnique({
    where: { userId },
    select: { lastOpenedAt: true, sharePreparedAt: true },
  })
  return stateFromProgress(progress, new Date())
}

async function lockProgress(
  tx: Prisma.TransactionClient,
  userId: bigint,
): Promise<{ lastOpenedAt: Date | null; sharePreparedAt: Date | null }> {
  await tx.monthlyStoryCaseProgress.upsert({
    where: { userId },
    update: {},
    create: { userId },
  })
  await tx.$queryRaw<{ userId: bigint }[]>`
    SELECT "userId" FROM monthly_story_case_progress WHERE "userId" = ${userId} FOR UPDATE
  `
  const progress = await tx.monthlyStoryCaseProgress.findUnique({
    where: { userId },
    select: { lastOpenedAt: true, sharePreparedAt: true },
  })
  if (!progress) {
    throw new GameError('TASK_STATE_NOT_FOUND', 'Не удалось подготовить ежемесячный кейс', 500)
  }
  return progress
}

export async function prepareMonthlyStoryCase(userId: bigint): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const progress = await lockProgress(tx, userId)
    const now = new Date()
    if (!stateFromProgress(progress, now).available) {
      throw new GameError('MONTHLY_CASE_NOT_READY', 'Ежемесячный кейс ещё не доступен', 400)
    }
    await tx.monthlyStoryCaseProgress.update({
      where: { userId },
      data: { sharePreparedAt: now },
    })
  })
}

export async function claimMonthlyStoryCase(userId: bigint): Promise<{
  newBalance: number
  prize: MonthlyStoryCasePrize
}> {
  return prisma.$transaction(async (tx) => {
    const progress = await lockProgress(tx, userId)
    const now = new Date()
    const state = stateFromProgress(progress, now)
    if (!state.available) {
      throw new GameError('MONTHLY_CASE_NOT_READY', 'Ежемесячный кейс ещё не доступен', 400)
    }
    if (!state.sharePrepared) {
      throw new GameError('STORY_SHARE_REQUIRED', 'Сначала открой редактор Истории', 403)
    }

    const userRows = await tx.$queryRaw<{ balance: number; isBetaMode: boolean }[]>`
      SELECT balance, "isBetaMode" FROM users WHERE id = ${userId} FOR UPDATE
    `
    const user = userRows[0]
    if (!user) throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)
    if (user.isBetaMode) {
      throw new GameError('BETA_RESTRICTED', 'Ежемесячный кейс недоступен в бета-режиме', 403)
    }

    const completedDeposits = await tx.deposit.count({
      where: { userId, status: 'completed' },
    })
    const previousNoDepositClaims = completedDeposits === 0
      ? await tx.transaction.count({
          where: { userId, type: 'DAILY_BONUS', details: STORY_CASE_TRANSACTION_DETAILS },
        })
      : 0

    const prize: DailyBonusPrize = completedDeposits === 0
      ? previousNoDepositClaims >= DAILY_BONUS_NO_DEPOSIT_LIMIT
        ? DAILY_BONUS_NO_DEPOSIT_LOW_PRIZE
        : DAILY_BONUS_NO_DEPOSIT_PRIZE
      : pickDailyBonusPrize(dailyBonusPrizes)
    const updatedUser = await tx.user.update({
      where: { id: userId },
      data: { balance: { increment: prize.amount } },
      select: { balance: true },
    })
    await tx.monthlyStoryCaseProgress.update({
      where: { userId },
      data: { lastOpenedAt: now, sharePreparedAt: null },
    })
    await logTransaction(
      userId,
      'DAILY_BONUS',
      prize.amount,
      STORY_CASE_TRANSACTION_DETAILS,
      tx,
    )

    return {
      newBalance: updatedUser.balance,
      prize: {
        id: prize.id,
        label: prize.label,
        emoji: prize.emoji,
        amount: prize.amount,
        type: prize.type,
      },
    }
  })
}
