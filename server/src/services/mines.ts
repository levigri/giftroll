import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma.js'
import { GameError } from './game.js'
import { processWagering } from './deposit.js'
import { logTransaction } from './transaction.js'
import {
  FINAL_DAY_LUCK_MULTIPLIER,
  isFinalDayPromoActive,
  notifyWinterTopFiveDisplacements,
  recordWinterMinesBet,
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

/**
 * «Мины»: поле N×N. Позиции мин не задаются заранее: при каждом открытии клетки
 * сервер случайно решает, мина это или пусто по текущему шансу.
 *
 * Шанс пустой клетки при k уже открытых безопасных клетках:
 *   natural(k) = (N - M - k) / (N - k)   — обычный риск мин
 *   factor(k)  = max(0.01, 1 - 0.25 * (M / N)) ^ k  — доп. давление
 *   p(k)       = max(0.01, natural(k) * factor(k))
 * где N — число клеток, M — число мин. Чем больше мин, тем ниже шанс и тем
 * сильнее он падает с каждой открытой клеткой. Множитель = 0.95 / Π p(k),
 * поэтому возврат всегда 95% при любых настройках.
 */

export const MIN_BOARD_DIMENSION = 3
export const MAX_BOARD_DIMENSION = 8
export const MIN_MINE_COUNT = 1
export const MIN_BET_STARS = 10
export const MAX_BET_STARS = 25_000
export const PAYOUT_PERCENT = 95
/** Доля от доли мин: при 5 минах из 25 шанс падает на 5% за клетку, при 10 из 25 — на 10%. */
export const CELL_CHANCE_DECAY = 0.25
const MIN_SAFE_CHANCE = 0.01
const MIN_STEP_FACTOR = 0.01

export type MinesRoundStatus = 'active' | 'lost' | 'cashed'

export interface MinesRoundView {
  id: string
  status: MinesRoundStatus
  currency: GameCurrency
  bet: number
  boardDimension: number
  mineCount: number
  revealed: number[]
  /** Позиции мин: только у завершённого раунда. */
  mines: number[] | null
  multiplier: number
  /** Текущий выигрыш при кэшауте (в валюте раунда). */
  payout: number
  /** Баланс в валюте раунда после операции. */
  newBalance: number
}

/** Относительное уменьшение шанса за одну открытую клетку (0.05 = −5%). */
export function minesStepDecay(totalCells: number, mineCount: number): number {
  return Math.min(1 - MIN_STEP_FACTOR, CELL_CHANCE_DECAY * (mineCount / totalCells))
}

/** Шанс, что следующая клетка пустая, если уже открыто safeOpened безопасных клеток. */
export function minesSafeChance(totalCells: number, mineCount: number, safeOpened: number): number {
  const natural = (totalCells - mineCount - safeOpened) / (totalCells - safeOpened)
  if (natural <= 0) return 0
  const stepFactor = 1 - minesStepDecay(totalCells, mineCount)
  return Math.max(MIN_SAFE_CHANCE, natural * Math.pow(stepFactor, safeOpened))
}

export function minesMultiplier(totalCells: number, mineCount: number, safeOpened: number): number {
  if (safeOpened <= 0) {
    return PAYOUT_PERCENT / 100
  }
  let survivalChance = 1
  for (let opened = 0; opened < safeOpened; opened += 1) {
    survivalChance *= minesSafeChance(totalCells, mineCount, opened)
  }
  return PAYOUT_PERCENT / 100 / survivalChance
}

function payoutOf(betStars: number, multiplier: number): number {
  return Math.floor(betStars * multiplier)
}

interface RoundRecord {
  id: string
  userId: bigint
  status: string
  currency: string
  bet: number
  betStars: number
  boardDimension: number
  mineCount: number
  mines: number[]
  revealed: number[]
  multiplier: number
  payout: number
  isBetaMode: boolean
}

function toView(round: RoundRecord, newBalance: number): MinesRoundView {
  const status = round.status as MinesRoundStatus
  return {
    id: round.id,
    status,
    currency: round.currency as GameCurrency,
    bet: round.bet,
    boardDimension: round.boardDimension,
    mineCount: round.mineCount,
    revealed: round.revealed,
    mines: status === 'active' ? null : round.mines,
    multiplier: round.multiplier,
    payout: round.payout,
    newBalance,
  }
}

type LockedUser = {
  id: bigint
  balance: number
  gramBalance: number
  cryptoBalance: number
  isBetaMode: boolean
}

/**
 * Пустой активный раунд (ни одна клетка не открыта) отменяется с возвратом ставки:
 * он не даёт информации о поле и не должен блокировать игрока.
 */
async function cancelEmptyRound(
  tx: Prisma.TransactionClient,
  userId: bigint,
  round: {
    id: string
    bet: number
    currency: string
    isBetaMode: boolean
    revealed: number[]
    status: string
  },
): Promise<number | null> {
  if (round.status !== 'active' || round.revealed.length > 0) return null
  let newBalance: number | null = null
  if (!round.isBetaMode) {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { balance: true, gramBalance: true, cryptoBalance: true },
    })
    if (user) {
      const currency = round.currency as GameCurrency
      newBalance = balanceForCurrency(user, currency) + round.bet
      await tx.user.update({ where: { id: userId }, data: balanceUpdate(currency, newBalance) })
      await logTransaction(
        userId,
        'MINES',
        round.bet,
        `Возврат ставки в «Минах»: раунд отменён (${currencyLabel(currency)})`,
        tx,
        currency,
      )
    }
  }
  await tx.minesRound.update({
    where: { id: round.id },
    data: { status: 'cancelled', payout: 0, finishedAt: new Date() },
  })
  return newBalance
}

export async function startMinesRound(
  userId: bigint,
  bet: number,
  currency: GameCurrency,
  boardDimension: number,
  mineCount: number,
): Promise<MinesRoundView> {
  if (
    !Number.isInteger(boardDimension) ||
    boardDimension < MIN_BOARD_DIMENSION ||
    boardDimension > MAX_BOARD_DIMENSION
  ) {
    throw new GameError(
      'INVALID_BOARD',
      `Размер поля должен быть от ${MIN_BOARD_DIMENSION} до ${MAX_BOARD_DIMENSION}`,
      400,
    )
  }
  const totalCells = boardDimension * boardDimension
  if (!Number.isInteger(mineCount) || mineCount < MIN_MINE_COUNT || mineCount >= totalCells) {
    throw new GameError('INVALID_MINES', `Число мин должно быть от ${MIN_MINE_COUNT} до ${totalCells - 1}`, 400)
  }

  const factor = await getCurrencyFactor(currency)
  if (!Number.isFinite(bet) || bet <= 0 || bet !== roundCurrencyAmount(bet, currency)) {
    throw new GameError('INVALID_BET', `Некорректная сумма в ${currencyLabel(currency)}`, 400)
  }
  const betStars = currencyToStarsAmount(bet, factor)
  if (betStars < MIN_BET_STARS || betStars > MAX_BET_STARS) {
    throw new GameError('INVALID_BET', `Ставка должна быть от ${MIN_BET_STARS} до ${MAX_BET_STARS} ⭐`, 400)
  }

  const result = await prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<LockedUser[]>`
        SELECT id, balance, "gramBalance", "cryptoBalance", "isBetaMode" FROM users WHERE id = ${userId} FOR UPDATE
      `
      let userRow = rows[0]
      if (!userRow) {
        throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)
      }

      const active = await tx.minesRound.findFirst({ where: { userId, status: 'active' } })
      if (active) {
        // Пустой раунд (без открытых клеток) закрываем с возвратом ставки.
        const closed = await cancelEmptyRound(tx, userId, active)
        if (closed === null) {
          throw new GameError('ROUND_ACTIVE', 'У вас уже есть активный раунд игры «Мины»', 409)
        }
        const rowsAfter = await tx.$queryRaw<LockedUser[]>`
          SELECT id, balance, "gramBalance", "cryptoBalance", "isBetaMode" FROM users WHERE id = ${userId} FOR UPDATE
        `
        if (!rowsAfter[0]) {
          throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)
        }
        userRow = rowsAfter[0]
      }

      const currentBalance = balanceForCurrency(userRow, currency)
      if (!userRow.isBetaMode && currentBalance < bet) {
        throw new GameError('INSUFFICIENT_FUNDS', 'Недостаточно средств для такой ставки', 400)
      }

      const newBalance = userRow.isBetaMode ? currentBalance : currentBalance - bet
      if (!userRow.isBetaMode) {
        await tx.user.update({ where: { id: userId }, data: balanceUpdate(currency, newBalance) })
        await logTransaction(
          userId,
          'MINES',
          -bet,
          `Мины: ставка ${boardDimension}×${boardDimension}, ${mineCount} 💣 (${currencyLabel(currency)})`,
          tx,
          currency,
        )
      }

      const round = await tx.minesRound.create({
        data: {
          userId,
          status: 'active',
          currency,
          bet,
          betStars,
          boardDimension,
          mineCount,
          // Мины не задаются заранее: в массиве только найденные мины.
          mines: [],
          revealed: [],
          multiplier: minesMultiplier(totalCells, mineCount, 0),
          payout: 0,
          isBetaMode: userRow.isBetaMode,
        },
      })

      return { round, newBalance, isBetaMode: userRow.isBetaMode }
    },
    { timeout: 10000 },
  )

  console.log(
    `[MINES] start user=${userId} bet=${bet} currency=${currency} board=${boardDimension} mines=${mineCount} id=${result.round.id}`,
  )

  return toView(result.round as RoundRecord, result.newBalance)
}

export async function openMinesCell(
  userId: bigint,
  roundId: string,
  cell: number,
): Promise<MinesRoundView> {
  const result = await prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<LockedUser[]>`
        SELECT id, balance, "gramBalance", "cryptoBalance", "isBetaMode" FROM users WHERE id = ${userId} FOR UPDATE
      `
      const userRow = rows[0]
      if (!userRow) {
        throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)
      }

      const round = await tx.minesRound.findFirst({ where: { id: roundId, userId } })
      if (!round) {
        throw new GameError('ROUND_NOT_FOUND', 'Раунд не найден', 404)
      }
      if (round.status !== 'active') {
        throw new GameError('ROUND_FINISHED', 'Раунд уже завершён', 409)
      }

      const totalCells = round.boardDimension * round.boardDimension
      if (!Number.isInteger(cell) || cell < 0 || cell >= totalCells) {
        throw new GameError('INVALID_CELL', 'Некорректная клетка', 400)
      }
      if (round.revealed.includes(cell)) {
        throw new GameError('CELL_OPENED', 'Клетка уже открыта', 400)
      }

      const revealed = [...round.revealed, cell]
      const currency = round.currency as GameCurrency
      const factor = await getCurrencyFactor(currency)
      const currentBalance = balanceForCurrency(userRow, currency)

      // Шанс пустой клетки падает с каждой открытой клеткой тем сильнее, чем больше мин.
      const safeOpenedBefore = round.revealed.filter((index) => !round.mines.includes(index)).length
      const remainingMines = round.mineCount - round.mines.length
      // В финальный день турнира удача игроков +5%: шанс безопасной клетки выше.
      const safeChance = minesSafeChance(totalCells, round.mineCount, safeOpenedBefore)
      const adjustedSafeChance = isFinalDayPromoActive()
        ? Math.min(1, safeChance * FINAL_DAY_LUCK_MULTIPLIER)
        : safeChance
      const isMine = remainingMines > 0
        && Math.random() >= adjustedSafeChance

      // Мина: раунд проигран, ставка уже списана на старте.
      if (isMine) {
        const updated = await tx.minesRound.update({
          where: { id: round.id },
          data: {
            status: 'lost',
            revealed,
            mines: [...round.mines, cell],
            multiplier: 0,
            payout: 0,
            finishedAt: new Date(),
          },
        })
        return { round: updated, newBalance: currentBalance, cashed: false, currency, betStars: round.betStars, winterDisplacements: [] }
      }

      const safeOpened = revealed.length - round.mines.length
      const multiplier = minesMultiplier(totalCells, round.mineCount, safeOpened)
      const allSafeOpened = safeOpened === totalCells - round.mineCount
      const payoutStars = allSafeOpened ? payoutOf(round.betStars, multiplier) : 0
      const payout = allSafeOpened ? starsToCurrencyAmount(payoutStars, currency, factor) : 0

      let newBalance = currentBalance
      if (allSafeOpened && !userRow.isBetaMode) {
        newBalance = currentBalance + payout
        await tx.user.update({ where: { id: userId }, data: balanceUpdate(currency, newBalance) })
        await logTransaction(
          userId,
          'MINES',
          payout,
          `Выигрыш в «Минах» (${currencyLabel(currency)})`,
          tx,
          currency,
        )
      }

      const updated = await tx.minesRound.update({
        where: { id: round.id },
        data: {
          status: allSafeOpened ? 'cashed' : 'active',
          revealed,
          multiplier,
          payout: allSafeOpened ? payout : 0,
          finishedAt: allSafeOpened ? new Date() : null,
        },
      })
      const winterDisplacements = allSafeOpened && !userRow.isBetaMode
        ? await recordWinterMinesBet(tx, userId, round.id, round.betStars, multiplier)
        : []

      return { round: updated, newBalance, cashed: allSafeOpened, currency, betStars: round.betStars, winterDisplacements }
    },
    { timeout: 10000 },
  )

  await notifyWinterTopFiveDisplacements(result.winterDisplacements)

  if (result.cashed && result.round.isBetaMode === false && result.currency === 'STARS') {
    processWagering(userId, result.betStars, 'mines', result.round.id).catch(console.error)
  }

  return toView(result.round as RoundRecord, result.newBalance)
}

export async function cashoutMines(
  userId: bigint,
  roundId: string,
): Promise<MinesRoundView> {
  const result = await prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<LockedUser[]>`
        SELECT id, balance, "gramBalance", "cryptoBalance", "isBetaMode" FROM users WHERE id = ${userId} FOR UPDATE
      `
      const userRow = rows[0]
      if (!userRow) {
        throw new GameError('USER_NOT_FOUND', 'Пользователь не найден', 404)
      }

      const round = await tx.minesRound.findFirst({ where: { id: roundId, userId } })
      if (!round) {
        throw new GameError('ROUND_NOT_FOUND', 'Раунд не найден', 404)
      }
      if (round.status !== 'active') {
        throw new GameError('ROUND_FINISHED', 'Раунд уже завершён', 409)
      }

      const currency = round.currency as GameCurrency
      const totalCells = round.boardDimension * round.boardDimension
      const safeOpened = round.revealed.filter((index) => !round.mines.includes(index)).length
      if (safeOpened === 0) {
        throw new GameError('NOTHING_TO_CASHOUT', 'Откройте хотя бы одну безопасную клетку', 400)
      }

      const factor = await getCurrencyFactor(currency)
      const multiplier = minesMultiplier(totalCells, round.mineCount, safeOpened)
      const payoutStars = payoutOf(round.betStars, multiplier)
      const payout = starsToCurrencyAmount(payoutStars, currency, factor)
      const currentBalance = balanceForCurrency(userRow, currency)

      let newBalance = currentBalance
      if (!userRow.isBetaMode) {
        newBalance = currentBalance + payout
        await tx.user.update({ where: { id: userId }, data: balanceUpdate(currency, newBalance) })
        await logTransaction(
          userId,
          'MINES',
          payout,
          `Выигрыш в «Минах» (${currencyLabel(currency)})`,
          tx,
          currency,
        )
      }

      const updated = await tx.minesRound.update({
        where: { id: round.id },
        data: {
          status: 'cashed',
          multiplier,
          payout,
          finishedAt: new Date(),
        },
      })
      const winterDisplacements = !userRow.isBetaMode
        ? await recordWinterMinesBet(tx, userId, round.id, round.betStars, multiplier)
        : []

      return { round: updated, newBalance, isBetaMode: round.isBetaMode, currency, betStars: round.betStars, winterDisplacements }
    },
    { timeout: 10000 },
  )

  await notifyWinterTopFiveDisplacements(result.winterDisplacements)

  if (!result.isBetaMode && result.currency === 'STARS') {
    processWagering(userId, result.betStars, 'mines', result.round.id).catch(console.error)
  }

  console.log(`[MINES] cashout user=${userId} id=${roundId} payout=${result.round.payout}`)

  return toView(result.round as RoundRecord, result.newBalance)
}

export async function getActiveMinesRound(userId: bigint): Promise<MinesRoundView | null> {
  // Пустой активный раунд закрываем с возвратом ставки, чтобы он не блокировал игру.
  const round = await prisma.$transaction(async (tx) => {
    const active = await tx.minesRound.findFirst({
      where: { userId, status: 'active' },
      orderBy: { createdAt: 'desc' },
    })
    if (!active) return null
    if (active.revealed.length === 0) {
      await cancelEmptyRound(tx, userId, active)
      return null
    }
    return active
  })
  if (!round) {
    return null
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { balance: true, gramBalance: true, cryptoBalance: true },
  })
  if (!user) {
    return null
  }
  const currency = round.currency as GameCurrency
  const totalCells = round.boardDimension * round.boardDimension
  const safeOpened = round.revealed.filter((index) => !round.mines.includes(index)).length
  const multiplier = minesMultiplier(totalCells, round.mineCount, safeOpened)
  const factor = await getCurrencyFactor(currency)
  const payout = safeOpened > 0
    ? starsToCurrencyAmount(payoutOf(round.betStars, multiplier), currency, factor)
    : 0

  return toView(
    { ...round, multiplier, payout } as RoundRecord,
    balanceForCurrency(user, currency),
  )
}
