import { prisma } from '../db/prisma.js'
import { getNicknameTaskProfile } from './userbot.js'

export const NICKNAME_REWARD_INTERVAL_MS = 24 * 60 * 60 * 1000
export const NICKNAME_CLAIM_WINDOW_MS = 10 * 60 * 60 * 1000

export interface NicknameTaskState {
  hasProfile: boolean
  verificationUnavailable: boolean
  streak: number
  telegramLevel: number | null
  reward: number
  canClaim: boolean
  nextRewardAt: string | null
  rewardExpiresAt: string | null
}

export function nicknameRewardForLevel(level: number): number {
  if (level >= 1) return 3
  return 1
}

function stateFromProgress(
  progress: {
    streakDays: number
    nextRewardAt: Date | null
    rewardExpiresAt: Date | null
    pendingReward: number | null
    telegramLevel: number | null
  },
  now: Date,
  hasProfile: boolean,
  verificationUnavailable = false,
): NicknameTaskState {
  const canClaim = Boolean(
    hasProfile &&
      progress.pendingReward !== null &&
      progress.nextRewardAt &&
      progress.rewardExpiresAt &&
      now >= progress.nextRewardAt &&
      now <= progress.rewardExpiresAt,
  )
  return {
    hasProfile,
    verificationUnavailable,
    streak: progress.streakDays,
    telegramLevel: progress.telegramLevel,
    // pendingReward can contain an older, higher amount from before the reward change.
    reward: nicknameRewardForLevel(progress.telegramLevel ?? 0),
    canClaim,
    nextRewardAt: progress.nextRewardAt?.toISOString() ?? null,
    rewardExpiresAt: progress.rewardExpiresAt?.toISOString() ?? null,
  }
}

/** Validates name+bio at most once per 24h on page load; explicit checks and claims refresh it. */
export async function checkNicknameTask(
  userId: bigint,
  forceFresh: boolean,
): Promise<NicknameTaskState> {
  const now = new Date()
  const progress = await prisma.nicknameTaskProgress.findUnique({ where: { userId } })

  if (
    !forceFresh &&
    progress?.lastProfileCheckAt &&
    now.getTime() - progress.lastProfileCheckAt.getTime() < NICKNAME_REWARD_INTERVAL_MS &&
    !(progress.rewardExpiresAt && now > progress.rewardExpiresAt && progress.pendingReward !== null)
  ) {
    return stateFromProgress(progress, now, progress.streakDays > 0)
  }

  const account = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } })
  const profile = await getNicknameTaskProfile(userId, account?.username)
  if (!profile) {
    return stateFromProgress(
      progress ?? {
        streakDays: 0,
        nextRewardAt: null,
        rewardExpiresAt: null,
        pendingReward: null,
        telegramLevel: null,
      },
      now,
      false,
      true,
    )
  }

  const hasProfile = profile.nameMatches && profile.bioMatches
  const reward = nicknameRewardForLevel(profile.telegramLevel)

  if (!hasProfile) {
    const reset = await prisma.nicknameTaskProgress.upsert({
      where: { userId },
      create: {
        userId,
        streakDays: 0,
        lastProfileCheckAt: now,
        telegramLevel: profile.telegramLevel,
      },
      update: {
        streakDays: 0,
        lastProfileCheckAt: now,
        nextRewardAt: null,
        rewardExpiresAt: null,
        pendingReward: null,
        telegramLevel: profile.telegramLevel,
      },
    })
    await prisma.user.update({
      where: { id: userId },
      data: { nicknameStreakDays: 0, nicknameCheckedAt: now },
    })
    return stateFromProgress(reset, now, false)
  }

  const missedWindow = Boolean(
    progress?.rewardExpiresAt &&
      now > progress.rewardExpiresAt &&
      progress.nextRewardAt &&
      (!progress.lastClaimedAt || progress.lastClaimedAt < progress.nextRewardAt),
  )
  const startsNewWait = !progress || progress.streakDays === 0 || missedWindow
  const nextRewardAt = startsNewWait ? new Date(now.getTime() + NICKNAME_REWARD_INTERVAL_MS) : progress.nextRewardAt
  const rewardExpiresAt = startsNewWait
    ? new Date(nextRewardAt!.getTime() + NICKNAME_CLAIM_WINDOW_MS)
    : progress.rewardExpiresAt
  const streakDays = startsNewWait ? 1 : progress.streakDays

  const updated = await prisma.nicknameTaskProgress.upsert({
    where: { userId },
    create: {
      userId,
      streakDays,
      lastProfileCheckAt: now,
      nextRewardAt,
      rewardExpiresAt,
      pendingReward: reward,
      telegramLevel: profile.telegramLevel,
    },
    update: {
      streakDays,
      lastProfileCheckAt: now,
      nextRewardAt,
      rewardExpiresAt,
      pendingReward: reward,
      telegramLevel: profile.telegramLevel,
    },
  })
  await prisma.user.update({
    where: { id: userId },
    data: { nicknameStreakDays: streakDays, nicknameCheckedAt: now },
  })
  return stateFromProgress(updated, now, true)
}
