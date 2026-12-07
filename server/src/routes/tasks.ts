import type { FastifyPluginAsync } from 'fastify'
import { authenticateTelegram } from '../middleware/auth.js'
import { prisma } from '../db/prisma.js'
import type { TaskDefinition } from '../data/tasks.js'
import { checkChannelSubscription } from '../services/bot.js'
import { getTaskDefinition, getTaskDefinitions } from '../services/taskDefinitions.js'
import { checkNicknameTask, NICKNAME_CLAIM_WINDOW_MS, NICKNAME_REWARD_INTERVAL_MS, nicknameRewardForLevel } from '../services/nickname.js'
import { GameError } from '../services/game.js'
import { logTransaction } from '../services/transaction.js'
import {
  claimMonthlyStoryCase,
  getMonthlyStoryCaseState,
  prepareMonthlyStoryCase,
} from '../services/monthlyStoryCase.js'

const DAILY_STREAK_TARGET = 7

interface TaskCompletion {
  completed: boolean
  progressCurrent?: number
  progressTarget?: number
  reward?: number
  nicknameHasProfile?: boolean
  nicknameVerificationUnavailable?: boolean
  telegramLevel?: number | null
  nextRewardAt?: string | null
  nextAvailableAt?: string | null
  rewardExpiresAt?: string | null
  monthlyAvailable?: boolean
  monthlySharePrepared?: boolean
}

async function getDailyStreak(userId: bigint): Promise<number> {
  const row = await prisma.dailyBonus.findUnique({ where: { userId }, select: { streak: true } })
  return row?.streak ?? 0
}

async function checkTaskCompletion(
  userId: bigint,
  task: TaskDefinition,
  forceFreshNickname: boolean,
): Promise<TaskCompletion> {
  switch (task.type) {
    case 'channel_subscription':
      return { completed: await checkChannelSubscription(userId, task.channelUsername ?? undefined) }
    case 'amateur_case': {
      const count = await prisma.caseOpen.count({
        where: { userId, caseId: 'case-amateur', isBetaMode: false },
      })
      return { completed: count > 0 }
    }
    case 'first_upgrade': {
      const count = await prisma.transaction.count({ where: { userId, type: 'UPGRADE' } })
      return { completed: count > 0 }
    }
    case 'first_pvp': {
      const count = await prisma.pvpParticipant.count({ where: { userId } })
      return { completed: count > 0 }
    }
    case 'daily_streak_7': {
      const streak = await getDailyStreak(userId)
      return {
        completed: streak >= DAILY_STREAK_TARGET,
        progressCurrent: Math.min(streak, DAILY_STREAK_TARGET),
        progressTarget: DAILY_STREAK_TARGET,
      }
    }
    case 'nickname_streak': {
      const nickname = await checkNicknameTask(userId, forceFreshNickname)
      return {
        completed: nickname.canClaim,
        progressCurrent: nickname.streak,
        reward: nickname.reward,
        nicknameHasProfile: nickname.hasProfile,
        nicknameVerificationUnavailable: nickname.verificationUnavailable,
        telegramLevel: nickname.telegramLevel,
        nextRewardAt: nickname.nextRewardAt,
        rewardExpiresAt: nickname.rewardExpiresAt,
      }
    }
    case 'active_referral': {
      const count = await prisma.user.count({
        where: {
          referredBy: userId,
          OR: [
            { caseOpens: { some: { isBetaMode: false } } },
            { dailyBonus: { isNot: null } },
          ],
        },
      })
      return { completed: count > 0 }
    }
    case 'monthly_story_case': {
      const state = await getMonthlyStoryCaseState(userId)
      return {
        completed: state.available && state.sharePrepared,
        monthlyAvailable: state.available,
        monthlySharePrepared: state.sharePrepared,
        nextAvailableAt: state.nextAvailableAt?.toISOString() ?? null,
      }
    }
  }
}

export const tasksRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/api/tasks', { preHandler: authenticateTelegram }, async (request, reply) => {
    const user = request.telegramUser
    if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })

    const claimedRows = await prisma.userTask.findMany({
      where: { userId: user.id, claimed: true },
      select: { taskId: true },
    })
    const claimedIds = new Set(claimedRows.map((row) => row.taskId))
    const availableTasks = (await getTaskDefinitions())
      .filter((task) => task.active !== false)
      .sort((left, right) => {
        const priority = (id: string) => id === 'task-nickname'
          ? 0
          : id === 'task-monthly-story-case'
            ? 1
            : 2
        return priority(left.id) - priority(right.id)
      })

    return {
      tasks: await Promise.all(
        availableTasks.map(async (task) => {
          const completion = await checkTaskCompletion(user.id, task, false)
          const completedByCount = await prisma.userTask.count({ where: { taskId: task.id } })
          const available = task.maxCompletions == null || completedByCount < task.maxCompletions
          return {
            id: task.id,
            title: task.title,
            description: task.description,
            reward: completion.reward ?? task.reward,
            emoji: task.emoji,
            completed: completion.completed,
            claimed: task.type === 'nickname_streak'
              ? false
              : task.type === 'monthly_story_case'
                ? !completion.monthlyAvailable
                : claimedIds.has(task.id),
            progressCurrent: completion.progressCurrent,
            progressTarget: completion.progressTarget,
            completedByCount,
            maxCompletions: task.maxCompletions ?? null,
            available: task.type === 'monthly_story_case'
              ? completion.monthlyAvailable ?? false
              : available,
            type: task.type,
            channelUsername: task.channelUsername ?? null,
            nicknameHasProfile: completion.nicknameHasProfile,
            nicknameVerificationUnavailable: completion.nicknameVerificationUnavailable,
            telegramLevel: completion.telegramLevel,
            nextRewardAt: completion.nextRewardAt,
            rewardExpiresAt: completion.rewardExpiresAt,
            nextAvailableAt: completion.nextAvailableAt,
            monthlySharePrepared: completion.monthlySharePrepared,
            referralCode: task.type === 'monthly_story_case' ? `ref_${user.id.toString()}` : undefined,
          }
        }),
      ),
    }
  })

  fastify.post<{ Params: { id: string } }>(
    '/api/tasks/:id/check',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      const task = await getTaskDefinition(request.params.id)
      if (!task) return reply.code(404).send({ error: 'Задание не найдено', code: 'TASK_NOT_FOUND' })
      const completion = await checkTaskCompletion(user.id, task, true)
      return {
        completed: completion.completed,
        reward: completion.reward ?? task.reward,
        nicknameHasProfile: completion.nicknameHasProfile,
        nicknameVerificationUnavailable: completion.nicknameVerificationUnavailable,
        telegramLevel: completion.telegramLevel,
        nextRewardAt: completion.nextRewardAt,
        rewardExpiresAt: completion.rewardExpiresAt,
        nextAvailableAt: completion.nextAvailableAt,
      }
    },
  )

  fastify.post(
    '/api/tasks/monthly-story-case/prepare-story',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })

      try {
        const task = await getTaskDefinition('task-monthly-story-case')
        if (!task || task.active === false) {
          throw new GameError('TASK_INACTIVE', 'Ежемесячное задание сейчас недоступно', 403)
        }
        await prepareMonthlyStoryCase(user.id)
        return { ok: true }
      } catch (err) {
        if (err instanceof GameError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code })
        }
        throw err
      }
    },
  )

  fastify.post<{ Params: { id: string } }>(
    '/api/tasks/:id/claim',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })

      try {
        const task = await getTaskDefinition(request.params.id)
        if (!task) throw new GameError('TASK_NOT_FOUND', 'Задание не найдено', 404)
        if (task.active === false) throw new GameError('TASK_INACTIVE', 'Задание больше недоступно', 403)

        if (task.type === 'monthly_story_case') {
          const result = await claimMonthlyStoryCase(user.id)
          return {
            ok: true,
            newBalance: result.newBalance,
            reward: result.prize.amount,
            prize: result.prize,
          }
        }

        const completion = await checkTaskCompletion(user.id, task, true)
        if (!completion.completed) {
          throw new GameError('TASK_NOT_COMPLETED', 'Задание ещё не выполнено', 403)
        }

        const claimResult = await prisma.$transaction(async (tx) => {
          if (task.maxCompletions != null) {
            await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM managed_tasks WHERE id = ${task.id} FOR UPDATE
            `
            const completedCount = await tx.userTask.count({ where: { taskId: task.id } })
            if (completedCount >= task.maxCompletions) {
              throw new GameError('TASK_LIMIT_REACHED', 'Лимит выполнений задания уже достигнут', 409)
            }
          }

          if (task.type === 'nickname_streak') {
            await tx.$queryRaw<{ userId: bigint }[]>`
              SELECT "userId" FROM nickname_task_progress WHERE "userId" = ${user.id} FOR UPDATE
            `
            const progress = await tx.nicknameTaskProgress.findUnique({ where: { userId: user.id } })
            const now = new Date()
            if (
              !progress?.pendingReward ||
              !progress.nextRewardAt ||
              !progress.rewardExpiresAt ||
              now < progress.nextRewardAt ||
              now > progress.rewardExpiresAt
            ) {
              throw new GameError('TASK_NOT_COMPLETED', 'Окно получения награды закрыто. Проверь профиль ещё раз.', 403)
            }

            const reward = progress.pendingReward
            await tx.nicknameTaskProgress.update({
              where: { userId: user.id },
              data: {
                streakDays: { increment: 1 },
                lastProfileCheckAt: now,
                lastClaimedAt: now,
                nextRewardAt: new Date(now.getTime() + NICKNAME_REWARD_INTERVAL_MS),
                rewardExpiresAt: new Date(now.getTime() + NICKNAME_REWARD_INTERVAL_MS + NICKNAME_CLAIM_WINDOW_MS),
                pendingReward: nicknameRewardForLevel(progress.telegramLevel ?? 0),
              },
            })
            const updated = await tx.user.update({
              where: { id: user.id },
              data: {
                balance: { increment: reward },
                nicknameStreakDays: { increment: 1 },
                nicknameCheckedAt: now,
              },
              select: { balance: true },
            })
            await logTransaction(user.id, 'TASK_REWARD', reward, `Ежедневное задание: ${task.title}`, tx)
            return { newBalance: updated.balance, reward }
          }

          try {
            await tx.userTask.create({ data: { userId: user.id, taskId: task.id } })
          } catch (err) {
            if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002') {
              throw new GameError('ALREADY_CLAIMED', 'Награда уже получена', 400)
            }
            throw err
          }

          const updated = await tx.user.update({
            where: { id: user.id },
            data: { balance: { increment: task.reward } },
            select: { balance: true },
          })
          await logTransaction(user.id, 'TASK_REWARD', task.reward, `Задание: ${task.title}`, tx)
          return { newBalance: updated.balance, reward: task.reward }
        })

        return { ok: true, ...claimResult }
      } catch (err) {
        if (err instanceof GameError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code })
        }
        throw err
      }
    },
  )
}
