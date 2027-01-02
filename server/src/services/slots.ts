import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma.js'
import { GameError } from './game.js'
import { processWagering } from './deposit.js'
import { logTransaction } from './transaction.js'
import { logDrop, getUsername } from './drops.js'
import {
  FINAL_DAY_LUCK_MULTIPLIER,
  isFinalDayPromoActive,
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
  starsToCurrencyAmount,
  type GameCurrency,
} from '../utils/gameCurrency.js'

export const SLOT_MIN_BET_STARS = 10
export const SLOT_MAX_BET_STARS = 25_000
export const SLOT_COLS = 4
export const SLOT_ROWS = 6
export const SLOT_CELLS = SLOT_COLS * SLOT_ROWS
export const SLOT_CLUSTER_MIN = 8
export const SLOT_FREE_SPINS_AWARD = 15
export const SLOT_MAX_WIN_MULTIPLIER = 5000
export const SLOT_MAX_WIN_GRAMS = 10_000

export interface SlotSymbol {
  id: string
  emoji: string
  multiplier: number
  weight: number
}

/** Подарки-символы: чем реже, тем больше платит. */
export const SLOT_SYMBOLS: SlotSymbol[] = [
  { id: 'bear', emoji: '🧸', multiplier: 10, weight: 1 },
  { id: 'dragon', emoji: '🐉', multiplier: 5, weight: 2 },
  { id: 'hat', emoji: '🎩', multiplier: 3, weight: 3 },
  { id: 'ring', emoji: '💍', multiplier: 2, weight: 4 },
  { id: 'diamond', emoji: '💎', multiplier: 1.5, weight: 5 },
  { id: 'peacock', emoji: '🦚', multiplier: 1, weight: 6 },
  { id: 'crown', emoji: '👑', multiplier: 0.8, weight: 8 },
  { id: 'flame', emoji: '🔥', multiplier: 0.5, weight: 9 },
  { id: 'ice', emoji: '❄️', multiplier: 0.25, weight: 9 },
]

const SYMBOL_BY_ID = new Map(SLOT_SYMBOLS.map((symbol) => [symbol.id, symbol]))
const TOTAL_WEIGHT = SLOT_SYMBOLS.reduce((sum, symbol) => sum + symbol.weight, 0)

export const SLOT_SPHERE_CHANCE = 0.045
export const SLOT_BONUS_CHANCE = 0.03
export const SLOT_SPHERES = [
  { value: 5, weight: 6 },
  { value: 10, weight: 3 },
  { value: 25, weight: 1 },
] as const
const SPHERE_TOTAL_WEIGHT = SLOT_SPHERES.reduce((sum, item) => sum + item.weight, 0)

/** Код клетки: id символа, 's5' | 's10' | 's25' (шар) или 'bonus'. */
export type SlotCellCode = string

export interface SlotCluster {
  symbolId: string
  emoji: string
  count: number
  multiplier: number
}

export interface SlotStep {
  grid: SlotCellCode[]
  winningCells: number[]
  clusters: SlotCluster[]
  multiplier: number
}

export interface SlotPaytableEntry {
  id: string
  emoji: string
  multiplier: number
}

export type SlotSpinStatus = 'idle' | 'lost' | 'won'

export interface SlotSpinView {
  id: string
  status: SlotSpinStatus
  currency: GameCurrency
  bet: number
  isFreeSpin: boolean
  steps: SlotStep[]
  finalGrid: SlotCellCode[]
  winMultiplier: number
  sphereSum: number
  bonusCount: number
  freeSpinsAwarded: number
  freeSpinsLeft: number
  freeSpinMultiplier: number
  payout: number
  newBalance: number
  /** Итоговый множитель, который применялся к ставке. */
  totalMultiplier: number
  isBetaMode: boolean
}

export interface SlotStateView {
  currency: GameCurrency
  freeSpinsLeft: number
  freeSpinMultiplier: number
  freeSpinBet: number
  freeSpinCurrency: GameCurrency
  newBalance: number
  paytable: SlotPaytableEntry[]
  symbols: Array<{ id: string; emoji: string; multiplier: number }>
  spheres: Array<{ code: string; value: number }>
  cols: number
  rows: number
  clusterMin: number
}

export function slotPaytable(): SlotPaytableEntry[] {
  return SLOT_SYMBOLS.map(({ id, emoji, multiplier }) => ({ id, emoji, multiplier }))
}

function weightedSymbol(): string {
  let roll = Math.random() * TOTAL_WEIGHT
  for (const symbol of SLOT_SYMBOLS) {
    roll -= symbol.weight
    if (roll < 0) return symbol.id
  }
  return SLOT_SYMBOLS[SLOT_SYMBOLS.length - 1].id
}

function weightedSphere(): number {
  let roll = Math.random() * SPHERE_TOTAL_WEIGHT
  for (const sphere of SLOT_SPHERES) {
    roll -= sphere.weight
    if (roll < 0) return sphere.value
  }
  return SLOT_SPHERES[0].value
}

function randomCell(): SlotCellCode {
  // В финальный день удача игроков +5%: чуть чаще выпадают шары и бонусы.
  const luck = isFinalDayPromoActive() ? FINAL_DAY_LUCK_MULTIPLIER : 1
  const roll = Math.random()
  if (roll < SLOT_BONUS_CHANCE * luck) return 'bonus'
  if (roll < (SLOT_BONUS_CHANCE + SLOT_SPHERE_CHANCE) * luck) return `s${weightedSphere()}`
  return weightedSymbol()
}

function isSymbolCell(code: SlotCellCode): boolean {
  return SYMBOL_BY_ID.has(code)
}

function sphereValueOf(code: SlotCellCode): number {
  if (!code.startsWith('s')) return 0
  const value = Number(code.slice(1))
  return Number.isFinite(value) ? value : 0
}

export interface SlotSpinCore {
  steps: SlotStep[]
  finalGrid: SlotCellCode[]
  baseMultiplier: number
  sphereSum: number
  bonusCount: number
  /** Множитель с учётом шаров: итоговый для обычного спина. */
  effectiveMultiplier: number
}

/**
 * Чистая механика спина: каскады по 8+ одинаковых, шары-множители и бонусы.
 * Не трогает БД — так её можно прогонять в симуляции RTP.
 */
export function playSlotSpin(): SlotSpinCore {
  let grid: SlotCellCode[] = Array.from({ length: SLOT_CELLS }, () => randomCell())
  const steps: SlotStep[] = []
  let baseMultiplier = 0
  let sphereSum = 0
  const countSpheres = (cells: SlotCellCode[]) => {
    let sum = 0
    for (const cell of cells) sum += sphereValueOf(cell)
    return sum
  }
  sphereSum = countSpheres(grid)

  for (let cascade = 0; cascade < 20; cascade += 1) {
    const counts = new Map<string, number[]>()
    grid.forEach((code, index) => {
      if (!isSymbolCell(code)) return
      const list = counts.get(code) ?? []
      list.push(index)
      counts.set(code, list)
    })

    const clusters: SlotCluster[] = []
    const winningCells: number[] = []
    for (const [symbolId, cells] of counts) {
      if (cells.length < SLOT_CLUSTER_MIN) continue
      const symbol = SYMBOL_BY_ID.get(symbolId)
      if (!symbol) continue
      const multiplier = symbol.multiplier * (cells.length / SLOT_CLUSTER_MIN)
      clusters.push({ symbolId, emoji: symbol.emoji, count: cells.length, multiplier })
      winningCells.push(...cells)
    }

    if (clusters.length === 0) break

    const stepMultiplier = clusters.reduce((sum, cluster) => sum + cluster.multiplier, 0)
    baseMultiplier += stepMultiplier
    steps.push({
      grid: [...grid],
      winningCells,
      clusters,
      multiplier: Math.round(stepMultiplier * 100) / 100,
    })

    const next = [...grid]
    for (const index of winningCells) next[index] = ''
    for (let index = 0; index < next.length; index += 1) {
      if (next[index] === '') next[index] = randomCell()
    }
    sphereSum += countSpheres(next.filter((code, index) => next[index] !== grid[index]))
    grid = next
  }

  const bonusCount = grid.filter((cell) => cell === 'bonus').length
  const effectiveMultiplier = baseMultiplier > 0
    ? baseMultiplier * Math.max(1, sphereSum)
    : 0

  return {
    steps,
    finalGrid: grid,
    baseMultiplier: Math.round(baseMultiplier * 100) / 100,
    sphereSum,
    bonusCount,
    effectiveMultiplier: Math.round(effectiveMultiplier * 100) / 100,
  }
}

function viewGridCodes(core: SlotSpinCore): SlotCellCode[] {
  return core.finalGrid
}

type LockedUser = {
  id: bigint
  balance: number
  gramBalance: number
  cryptoBalance: number
  isBetaMode: boolean
  username: string | null
}

export async function getSlotState(userId: bigint): Promise<SlotStateView> {
  const [user, state] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { balance: true, gramBalance: true, cryptoBalance: true },
    }),
    prisma.slotState.findUnique({ where: { userId } }),
  ])
  if (!user) throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)
  const currency = (state?.freeSpinCurrency as GameCurrency) ?? 'STARS'
  return {
    currency,
    freeSpinsLeft: state?.freeSpinsLeft ?? 0,
    freeSpinMultiplier: state?.freeSpinMultiplier ?? 0,
    freeSpinBet: state?.freeSpinBet ?? 0,
    freeSpinCurrency: currency,
    newBalance: balanceForCurrency(user, currency),
    paytable: slotPaytable(),
    symbols: SLOT_SYMBOLS.map(({ id, emoji, multiplier }) => ({ id, emoji, multiplier })),
    spheres: SLOT_SPHERES.map(({ value }) => ({ code: `s${value}`, value })),
    cols: SLOT_COLS,
    rows: SLOT_ROWS,
    clusterMin: SLOT_CLUSTER_MIN,
  }
}

export async function spinSlots(
  userId: bigint,
  betInput: number,
  currencyInput: GameCurrency,
): Promise<SlotSpinView> {
  const gramFactor = await getCurrencyFactor('GRAMS')
  const capStars = Math.min(
    SLOT_MAX_BET_STARS * SLOT_MAX_WIN_MULTIPLIER,
    SLOT_MAX_WIN_GRAMS / gramFactor,
  )

  const result = await prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<LockedUser[]>`
        SELECT id, balance, "gramBalance", "cryptoBalance", "isBetaMode", username FROM users WHERE id = ${userId} FOR UPDATE
      `
      const userRow = rows[0]
      if (!userRow) throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)

      const stateRow = await tx.slotState.findUnique({ where: { userId } })
      const isFreeSpin = (stateRow?.freeSpinsLeft ?? 0) > 0

      let currency: GameCurrency
      let bet: number
      let betStars: number
      let factor: number

      if (isFreeSpin && stateRow) {
        currency = stateRow.freeSpinCurrency as GameCurrency
        bet = stateRow.freeSpinBet
        betStars = stateRow.freeSpinBetStars
        factor = await getCurrencyFactor(currency)
      } else {
        currency = currencyInput
        factor = await getCurrencyFactor(currency)
        if (!Number.isFinite(betInput) || betInput <= 0 || betInput !== roundCurrencyAmount(betInput, currency)) {
          throw new GameError('INVALID_BET', `Некорректная сумма в ${currencyLabel(currency)}`, 400)
        }
        bet = betInput
        betStars = currencyToStarsAmount(bet, factor)
        if (betStars < SLOT_MIN_BET_STARS || betStars > SLOT_MAX_BET_STARS) {
          throw new GameError('INVALID_BET', `Ставка должна быть от ${SLOT_MIN_BET_STARS} до ${SLOT_MAX_BET_STARS} ⭐`, 400)
        }
      }

      const currentBalance = balanceForCurrency(userRow, currency)
      if (!userRow.isBetaMode && !isFreeSpin && currentBalance < bet) {
        throw new GameError('INSUFFICIENT_FUNDS', 'Недостаточно средств для такой ставки', 400)
      }

      const core = playSlotSpin()
      const freeSpinsAwarded = core.bonusCount >= 4 ? SLOT_FREE_SPINS_AWARD : 0

      // Общий множитель в бесплатных спинах копится от шаров и не сбрасывается до конца.
      let freeSpinMultiplier = isFreeSpin ? (stateRow?.freeSpinMultiplier ?? 0) : 0
      let totalMultiplier = core.effectiveMultiplier
      if (isFreeSpin && core.baseMultiplier > 0) {
        freeSpinMultiplier = freeSpinMultiplier + core.sphereSum
        totalMultiplier = Math.round(core.baseMultiplier * Math.max(1, freeSpinMultiplier) * 100) / 100
      }

      let payoutStars = 0
      if (totalMultiplier > 0) {
        payoutStars = Math.floor(Math.min(betStars * totalMultiplier, capStars))
      }
      const payout = payoutStars > 0 ? starsToCurrencyAmount(payoutStars, currency, factor) : 0

      let newFreeSpinsLeft = isFreeSpin ? Math.max(0, (stateRow?.freeSpinsLeft ?? 1) - 1) : 0
      newFreeSpinsLeft += freeSpinsAwarded

      let newFreeSpinMultiplier = freeSpinMultiplier
      let nextCurrency = currency
      let nextBet = bet
      let nextBetStars = betStars
      if (newFreeSpinsLeft > 0) {
        if (!isFreeSpin || freeSpinsAwarded > 0) {
          nextCurrency = currency
          nextBet = bet
          nextBetStars = betStars
        }
        if (!isFreeSpin) newFreeSpinMultiplier = 0
      } else {
        newFreeSpinMultiplier = 0
        nextCurrency = 'STARS'
        nextBet = 0
        nextBetStars = 0
      }

      let newBalance = currentBalance
      if (!userRow.isBetaMode) {
        if (!isFreeSpin) {
          newBalance -= bet
          await logTransaction(
            userId,
            'SLOTS',
            -bet,
            `Слоты: ставка (${currencyLabel(currency)})`,
            tx,
            currency,
          )
        }
        if (payout > 0) {
          newBalance += payout
          await logTransaction(
            userId,
            'SLOTS',
            payout,
            `Выигрыш в «Слотах» ×${totalMultiplier} (${currencyLabel(currency)})`,
            tx,
            currency,
          )
        }
        await tx.user.update({ where: { id: userId }, data: balanceUpdate(currency, newBalance) })
      }

      await tx.slotState.upsert({
        where: { userId },
        create: {
          userId,
          freeSpinsLeft: newFreeSpinsLeft,
          freeSpinMultiplier: newFreeSpinMultiplier,
          freeSpinBet: nextBet,
          freeSpinBetStars: nextBetStars,
          freeSpinCurrency: nextCurrency,
        },
        update: {
          freeSpinsLeft: newFreeSpinsLeft,
          freeSpinMultiplier: newFreeSpinMultiplier,
          freeSpinBet: nextBet,
          freeSpinBetStars: nextBetStars,
          freeSpinCurrency: nextCurrency,
        },
      })

      const spin = await tx.slotSpin.create({
        data: {
          userId,
          currency,
          bet,
          betStars,
          isFreeSpin,
          winMultiplier: totalMultiplier,
          payout,
          freeSpinsAwarded,
          isBetaMode: userRow.isBetaMode,
        },
      })

      let winterDisplacements: WinterTopFiveDisplacement[] = []
      if (!userRow.isBetaMode) {
        winterDisplacements = await recordWinterGameBet(
          tx,
          userId,
          'SLOTS',
          spin.id,
          betStars,
          payoutStars > betStars,
        )
      }

      return {
        spin,
        userRow,
        core,
        totalMultiplier,
        payout,
        payoutStars,
        newBalance,
        isFreeSpin,
        bet,
        betStars,
        currency,
        freeSpinsAwarded,
        freeSpinsLeft: newFreeSpinsLeft,
        freeSpinMultiplier: newFreeSpinMultiplier,
        winterDisplacements,
      }
    },
    { timeout: 15000 },
  )

  await notifyWinterTopFiveDisplacements(result.winterDisplacements)

  if (!result.userRow.isBetaMode && result.currency === 'STARS' && !result.isFreeSpin) {
    processWagering(userId, result.betStars, 'slots', result.spin.id).catch(console.error)
  }

  if (!result.userRow.isBetaMode && result.payoutStars >= 250) {
    void getUsername(userId)
      .then((username) =>
        logDrop({
          userId,
          username,
          eventType: 'slots',
          itemName: `Слоты ×${result.totalMultiplier}`,
          itemType: 'STARS',
          itemEmoji: '🎰',
          itemPrice: result.payoutStars,
          sourceName: 'Слоты',
          sourceEmoji: '🎰',
        }),
      )
      .catch((error: unknown) => console.warn('[Slots] drop log failed:', error))
  }

  const status: SlotSpinStatus = result.core.steps.length > 0 ? 'won' : 'lost'
  return {
    id: result.spin.id,
    status,
    currency: result.currency,
    bet: result.bet,
    isFreeSpin: result.isFreeSpin,
    steps: result.core.steps,
    finalGrid: viewGridCodes(result.core),
    winMultiplier: result.totalMultiplier,
    sphereSum: result.core.sphereSum,
    bonusCount: result.core.bonusCount,
    freeSpinsAwarded: result.freeSpinsAwarded,
    freeSpinsLeft: result.freeSpinsLeft,
    freeSpinMultiplier: result.freeSpinMultiplier,
    payout: result.payout,
    newBalance: result.newBalance,
    totalMultiplier: result.totalMultiplier,
    isBetaMode: result.userRow.isBetaMode,
  }
}

// Неиспользуемый импорт оставляем для типов Prisma в будущем.
export type SlotsTx = Prisma.TransactionClient
