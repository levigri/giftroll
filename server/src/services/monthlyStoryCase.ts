import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma.js'
import { GameError } from './game.js'

const SHARE_PREPARATION_DELAY_MS = 5 * 1000
const SHARE_PREPARATION_TTL_MS = 10 * 60 * 1000
const DAILY_CASE_COOLDOWN_MS = 24 * 60 * 60 * 1000

export interface MonthlyStoryCaseState {
  available: boolean
  nextAvailableAt: Date | null
  sharePrepared: boolean
  sharePending: boolean
  shareReadyAt: Date | null
  shareExpiresAt: Date | null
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
  const elapsedMs = preparedAt ? now.getTime() - preparedAt.getTime() : null
  const preparationIsFresh = elapsedMs !== null && elapsedMs >= 0 && elapsedMs <= SHARE_PREPARATION_TTL_MS
  const sharePending = Boolean(
    available && preparationIsFresh && elapsedMs !== null && elapsedMs < SHARE_PREPARATION_DELAY_MS,
  )
  const sharePrepared = Boolean(
    available && preparationIsFresh && elapsedMs !== null && elapsedMs >= SHARE_PREPARATION_DELAY_MS,
  )
  const shareReadyAt = sharePending && preparedAt
    ? new Date(preparedAt.getTime() + SHARE_PREPARATION_DELAY_MS)
    : null
  const shareExpiresAt = preparationIsFresh && preparedAt
    ? new Date(preparedAt.getTime() + SHARE_PREPARATION_TTL_MS)
    : null

  return { available, nextAvailableAt, sharePrepared, sharePending, shareReadyAt, shareExpiresAt }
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
    throw new GameError('TASK_STATE_NOT_FOUND', 'Не удалось подготовить задание', 500)
  }
  return progress
}

export async function prepareMonthlyStoryCase(userId: bigint): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const progress = await lockProgress(tx, userId)
    const now = new Date()
    if (!stateFromProgress(progress, now).available) {
      throw new GameError('STORY_TASK_NOT_READY', 'Задание пока недоступно', 400)
    }
    const dailyBonus = await tx.dailyBonus.findUnique({
      where: { userId },
      select: { lastClaimedAt: true },
    })
    if (dailyBonus && now.getTime() - dailyBonus.lastClaimedAt.getTime() < DAILY_CASE_COOLDOWN_MS) {
      throw new GameError('BONUS_NOT_READY', 'Сначала дождись доступности бесплатного кейса', 400)
    }
    await tx.monthlyStoryCaseProgress.update({
      where: { userId },
      data: { sharePreparedAt: now },
    })
  })
}

/** Сбрасывает невыполненную подготовку, если игрок закрыл бесплатный кейс. */
export async function resetMonthlyStoryTask(userId: bigint): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const progress = await lockProgress(tx, userId)
    if (!stateFromProgress(progress, new Date()).available || !progress.sharePreparedAt) return
    await tx.monthlyStoryCaseProgress.update({
      where: { userId },
      data: { sharePreparedAt: null },
    })
  })
}

/**
 * Выполняет ежемесячное условие Stories в рамках обычного открытия бесплатного
 * кейса. Отдельную награду это задание не выдает.
 */
export async function completeMonthlyStoryTaskIfRequired(
  tx: Prisma.TransactionClient,
  userId: bigint,
  now: Date,
): Promise<void> {
  const progress = await lockProgress(tx, userId)
  const state = stateFromProgress(progress, now)
  if (!state.available) return

  if (state.sharePending) {
    throw new GameError(
      'STORY_SHARE_PENDING',
      'Подожди 5 секунд после нажатия «Добавить в Историю»',
      425,
    )
  }

  if (!state.sharePrepared) {
    throw new GameError(
      'STORY_SHARE_REQUIRED',
      'Добавь баннер GiftRoll в Историю, чтобы открыть бесплатный кейс',
      403,
    )
  }

  await tx.monthlyStoryCaseProgress.update({
    where: { userId },
    data: { lastOpenedAt: now, sharePreparedAt: null },
  })
}
