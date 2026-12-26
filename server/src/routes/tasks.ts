import type { FastifyPluginAsync } from 'fastify'
import { authenticateTelegram } from '../middleware/auth.js'
import { prisma } from '../db/prisma.js'
import type { TaskDefinition } from '../data/tasks.js'
import { checkChannelSubscription } from '../services/bot.js'
import { getTaskDefinition, getTaskDefinitions } from '../services/taskDefinitions.js'
import { checkNicknameTask, NICKNAME_CLAIM_WINDOW_MS, NICKNAME_REWARD_INTERVAL_MS, nicknameRewardForLevel } from '../services/nickname.js'
import { GameError } from '../services/game.js'
import { logTransaction } from '../services/transaction.js'
import { notifyWinterTopFiveDisplacements, recordWinterAdminGrant } from '../services/winterEvent.js'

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
  rewardExpiresAt?: string | null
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
  }
}

export const tasksRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/api/tasks', { preHandler: authenticateTelegram }, async (request, reply) => {
    const user = request.telegramUser
    if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })

    const taskRows = await prisma.userTask.findMany({
      where: { userId: user.id },
      select: { taskId: true, claimed: true },
    })
    const claimedIds = new Set(taskRows.filter((row) => row.claimed).map((row) => row.taskId))
    const openedIds = new Set(taskRows.map((row) => row.taskId))
    const topOrder: Record<string, number> = { 'task-nickname': 0, 'task-chat': 1, 'task-channel': 2 }
    const rank = (id: string) => topOrder[id] ?? 3
    const availableTasks = (await getTaskDefinitions())
      .filter((task) => task.active !== false)
      .sort((left, right) => rank(left.id) - rank(right.id))

    return {
      tasks: await Promise.all(
        availableTasks.map(async (task) => {
          const completion = await checkTaskCompletion(user.id, task, false)
          const completedByCount = await prisma.userTask.count({ where: { taskId: task.id, claimed: true } })
          const available = task.maxCompletions == null || completedByCount < task.maxCompletions
          return {
            id: task.id,
            title: task.title,
            description: task.description,
            reward: completion.reward ?? task.reward,
            snowballsReward: task.snowballsReward ?? 0,
            emoji: task.emoji,
            completed: completion.completed,
            claimed: task.type === 'nickname_streak' ? false : claimedIds.has(task.id),
            opened: task.type === 'channel_subscription' ? openedIds.has(task.id) : false,
            progressCurrent: completion.progressCurrent,
            progressTarget: completion.progressTarget,
            completedByCount,
            maxCompletions: task.maxCompletions ?? null,
            available,
            type: task.type,
            channelUsername: task.channelUsername ?? null,
            link: task.link ?? null,
            nicknameHasProfile: completion.nicknameHasProfile,
            nicknameVerificationUnavailable: completion.nicknameVerificationUnavailable,
            telegramLevel: completion.telegramLevel,
            nextRewardAt: completion.nextRewardAt,
            rewardExpiresAt: completion.rewardExpiresAt,
          }
        }),
      ),
    }
  })

  fastify.post<{ Params: { id: string } }>(
    '/api/tasks/:id/open',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      const task = await getTaskDefinition(request.params.id)
      if (!task) return reply.code(404).send({ error: 'Задание не найдено', code: 'TASK_NOT_FOUND' })
      if (task.type !== 'channel_subscription') {
        return reply.code(400).send({ error: 'Это задание не требует перехода', code: 'TASK_NOT_LINK' })
      }
      if (task.active === false) {
        return reply.code(403).send({ error: 'Задание больше недоступно', code: 'TASK_INACTIVE' })
      }
      await prisma.userTask.upsert({
        where: { userId_taskId: { userId: user.id, taskId: task.id } },
        create: { userId: user.id, taskId: task.id, claimed: false },
        update: {},
      })
      return { ok: true }
    },
  )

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

        const completion = await checkTaskCompletion(user.id, task, true)
        if (!completion.completed) {
          throw new GameError('TASK_NOT_COMPLETED', 'Задание ещё не выполнено', 403)
        }

        const claimResult = await prisma.$transaction(async (tx) => {
          if (task.maxCompletions != null) {
            await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM managed_tasks WHERE id = ${task.id} FOR UPDATE
            `
            const completedCount = await tx.userTask.count({ where: { taskId: task.id, claimed: true } })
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

            // Recalculate from the current Telegram rating so a stale pendingReward
            // cannot pay the old, higher amount after the reward rules change.
            const reward = nicknameRewardForLevel(progress.telegramLevel ?? 0)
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
            return { newBalance: updated.balance, reward, snowballsReward: 0, displacements: [] }
          }

          if (task.type === 'channel_subscription' && task.link) {
            const opened = await tx.userTask.findUnique({
              where: { userId_taskId: { userId: user.id, taskId: task.id } },
            })
            if (!opened) {
              throw new GameError('TASK_LINK_NOT_OPENED', 'Сначала нажми «Перейти»', 403)
            }
            if (opened.claimed) {
              throw new GameError('ALREADY_CLAIMED', 'Награда уже получена', 400)
            }
            await tx.userTask.update({
              where: { id: opened.id },
              data: { claimed: true, claimedAt: new Date() },
            })
          } else {
            try {
              await tx.userTask.create({ data: { userId: user.id, taskId: task.id } })
            } catch (err) {
              if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002') {
                throw new GameError('ALREADY_CLAIMED', 'Награда уже получена', 400)
              }
              throw err
            }
          }

          const updated = await tx.user.update({
            where: { id: user.id },
            data: { balance: { increment: task.reward } },
            select: { balance: true },
          })
          await logTransaction(user.id, 'TASK_REWARD', task.reward, `Задание: ${task.title}`, tx)
          const snowballsReward = task.snowballsReward ?? 0
          const displacements = snowballsReward > 0
            ? await recordWinterAdminGrant(tx, user.id, task.id, snowballsReward, 'TASK')
            : []
          return { newBalance: updated.balance, reward: task.reward, snowballsReward, displacements }
        })

        await notifyWinterTopFiveDisplacements(claimResult.displacements)
        const { displacements: _displacements, ...claimResponse } = claimResult
        return { ok: true, ...claimResponse }
      } catch (err) {
        if (err instanceof GameError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code })
        }
        throw err
      }
    },
  )
}
