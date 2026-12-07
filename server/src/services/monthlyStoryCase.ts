import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma.js'
import { GameError } from './game.js'

// Даем сутки на открытие обычного бесплатного кейса, если игрок поделился
// Историей в конце текущего 24-часового кулдауна.
const SHARE_PREPARATION_TTL_MS = 48 * 60 * 60 * 1000

export interface MonthlyStoryCaseState {
  available: boolean
  nextAvailableAt: Date | null
  sharePrepared: boolean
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
    await tx.monthlyStoryCaseProgress.update({
      where: { userId },
      data: { sharePreparedAt: now },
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
