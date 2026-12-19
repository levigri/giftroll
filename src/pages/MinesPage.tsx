import { useEffect, useRef, useState } from 'react'
import { Bomb, Minus, Plus, RotateCcw } from 'lucide-react'
import type { GameCurrency, MinesRoundView } from '../api/types'
import {
  ApiError,
  minesCashout,
  minesGetActive,
  minesOpen,
  minesStart,
} from '../api/client'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'
import { formatCurrency, roundCurrency, toCurrencyAmount } from '../utils/gameCurrency'

const BOARD_DIMENSIONS = [3, 4, 5, 6, 7, 8] as const
const RETURN_FACTOR = 0.95
const MIN_BET_STARS = 10
const MAX_BET_STARS = 25_000
const DEFAULT_BET_BY_CURRENCY: Record<GameCurrency, number> = {
  STARS: 100,
  GRAMS: 1,
  CRYPTO: 1,
}

type PlayMode = 'real' | 'demo'
type DemoRoundState = 'idle' | 'playing' | 'hit' | 'cleared' | 'stopped'

function getMultiplier(totalCells: number, mineCount: number, safeOpens: number): number {
  if (safeOpens <= 0) return RETURN_FACTOR
  let survivalChance = 1
  for (let opened = 0; opened < safeOpens; opened += 1) {
    survivalChance *= (totalCells - mineCount - opened) / (totalCells - opened)
  }
  return RETURN_FACTOR / survivalChance
}

function formatMultiplier(value: number): string {
  return value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatError(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Не удалось выполнить действие'
}

export interface MinesPageProps {
  balance: number
  currency: GameCurrency
  conversionFactor: number
  isBetaMode?: boolean
  onRefreshMe: () => Promise<void> | void
  onBalanceChange?: (newBalance: number) => void
  onCurrencyChange?: (currency: GameCurrency) => void
  onCurrencyLockChange?: (locked: boolean) => void
}

export default function MinesPage({
  balance,
  currency,
  conversionFactor,
  isBetaMode = false,
  onRefreshMe,
  onBalanceChange,
  onCurrencyChange,
  onCurrencyLockChange,
}: MinesPageProps) {
  const [mode, setMode] = useState<PlayMode>('real')
  const [boardDimension, setBoardDimension] = useState<number>(5)
  const [mineCount, setMineCount] = useState<number>(5)

  // Демо-режим: полностью локальный, без баланса. Мины не заданы заранее —
  // в demoMines только уже найденные мины, остальное решает случай при клике.
  const [demoMines, setDemoMines] = useState<Set<number>>(() => new Set())
  const [demoRevealed, setDemoRevealed] = useState<Set<number>>(() => new Set())
  const [demoState, setDemoState] = useState<DemoRoundState>('idle')

  // Реальный режим: раунд и поле хранит сервер.
  const [realRound, setRealRound] = useState<MinesRoundView | null>(null)
  const [betDraft, setBetDraft] = useState(() => String(DEFAULT_BET_BY_CURRENCY[currency]))
  const [busy, setBusy] = useState(false)
  const [busyCell, setBusyCell] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const onCurrencyLockChangeRef = useRef(onCurrencyLockChange)
  onCurrencyLockChangeRef.current = onCurrencyLockChange
  const onCurrencyChangeRef = useRef(onCurrencyChange)
  onCurrencyChangeRef.current = onCurrencyChange

  const totalCells = boardDimension * boardDimension
  const maxSafeOpens = Math.min(totalCells - 1, totalCells - mineCount)
  const realStatus = realRound?.status ?? 'idle'
  const isRealPlaying = mode === 'real' && realStatus === 'active'
  const isDemoPlaying = mode === 'demo' && demoState === 'playing'
  const isPlaying = isRealPlaying || isDemoPlaying

  const safeOpened = mode === 'real'
    ? realRound
      ? realRound.status === 'active'
        ? realRound.revealed.length
        : realRound.revealed.filter((index) => !(realRound.mines ?? []).includes(index)).length
      : 0
    : demoRevealed.size - demoMines.size

  const featuredStep = isPlaying
    ? Math.min(safeOpened + 1, maxSafeOpens)
    : Math.max(1, Math.min(safeOpened, maxSafeOpens))
  const featuredMultiplier = getMultiplier(totalCells, mineCount, featuredStep)
  const isFinished = mode === 'real'
    ? realStatus === 'lost' || realStatus === 'cashed'
    : demoState === 'hit' || demoState === 'cleared' || demoState === 'stopped'
  const ladderLength = Math.min(6, maxSafeOpens)
  const featuredLabel = isPlaying
    ? safeOpened > 0 ? 'СЛЕДУЮЩАЯ КЛЕТКА ДАЁТ' : 'ПЕРВАЯ КЛЕТКА ДАЁТ'
    : mode === 'demo' ? 'ДЕМО-КОЭФФИЦИЕНТ' : 'КОЭФФИЦИЕНТ'

  const activeCurrency = mode === 'real' && realRound ? realRound.currency : currency
  const minBet = toCurrencyAmount(MIN_BET_STARS, currency, conversionFactor)
  const maxBet = toCurrencyAmount(MAX_BET_STARS, currency, conversionFactor)

  const currentPayout = (() => {
    if (mode !== 'real' || !realRound || realRound.status !== 'active' || safeOpened < 1) return 0
    const betStars = realRound.bet / conversionFactor
    const multiplier = getMultiplier(totalCells, mineCount, safeOpened)
    return toCurrencyAmount(Math.floor(betStars * multiplier), realRound.currency, conversionFactor)
  })()

  const showError = (message: string) => {
    setError(message)
    errorFeedback()
    setTimeout(() => {
      setError((current) => (current === message ? null : current))
    }, 3500)
  }

  useEffect(() => {
    let cancelled = false
    void minesGetActive()
      .then((res) => {
        if (cancelled || !res.round || res.round.status !== 'active') return
        setRealRound(res.round)
        setBoardDimension(res.round.boardDimension)
        setMineCount(res.round.mineCount)
        if (res.round.currency !== currency) {
          onCurrencyChangeRef.current?.(res.round.currency)
        }
        onCurrencyLockChangeRef.current?.(true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      onCurrencyLockChangeRef.current?.(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (mode === 'real' && realStatus !== 'active') {
      setBetDraft(String(DEFAULT_BET_BY_CURRENCY[currency]))
    }
  }, [currency, mode, realStatus])

  const resetDemo = () => {
    setDemoMines(new Set())
    setDemoRevealed(new Set())
    setDemoState('idle')
  }

  const switchMode = (next: PlayMode) => {
    if (next === mode || isPlaying || busy) return
    tapFeedback('light')
    setError(null)
    if (next === 'demo') {
      if (realStatus !== 'active') setRealRound(null)
      resetDemo()
    } else {
      resetDemo()
    }
    setMode(next)
  }

  const chooseBoard = (dimension: number) => {
    setBoardDimension(dimension)
    setMineCount((current) => Math.max(3, Math.min(current, dimension * dimension - 1)))
    if (mode === 'demo') resetDemo()
  }

  const changeMineCount = (amount: number) => {
    setMineCount((current) => Math.max(3, Math.min(totalCells - 1, current + amount)))
    if (mode === 'demo') resetDemo()
  }

  const updateBetDraft = (raw: string) => {
    if (/^\d*[.,]?\d*$/.test(raw)) setBetDraft(raw.replace(',', '.'))
  }

  const setBetTo = (amount: number) => {
    setBetDraft(String(roundCurrency(amount, currency)))
  }

  const parseBet = (): number => {
    const parsed = Number(betDraft)
    if (!Number.isFinite(parsed) || parsed <= 0) return NaN
    return roundCurrency(parsed, currency)
  }

  const applyRealRound = (round: MinesRoundView) => {
    setRealRound(round)
    onBalanceChange?.(round.newBalance)
    if (round.status !== 'active') {
      onCurrencyLockChange?.(false)
    }
  }

  const startRound = async () => {
    tapFeedback('medium')
    if (mode === 'demo') {
      setDemoMines(new Set())
      setDemoRevealed(new Set())
      setDemoState('playing')
      return
    }

    const bet = parseBet()
    if (!Number.isFinite(bet) || bet <= 0) {
      showError('Введите корректную ставку')
      return
    }
    if (bet < minBet && MIN_BET_STARS * conversionFactor > 0) {
      if (bet / conversionFactor < MIN_BET_STARS) {
        showError(`Минимальная ставка — ${formatCurrency(minBet, currency)}`)
        return
      }
    }
    if (bet / conversionFactor > MAX_BET_STARS) {
      showError(`Максимальная ставка — ${formatCurrency(maxBet, currency)}`)
      return
    }
    if (!isBetaMode && balance < bet) {
      showError('Недостаточно средств для такой ставки')
      return
    }

    setBusy(true)
    setError(null)
    try {
      const round = await minesStart(bet, boardDimension, mineCount, currency)
      setRealRound(round)
      onBalanceChange?.(round.newBalance)
      onCurrencyLockChange?.(true)
    } catch (err) {
      showError(formatError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleTileClick = async (index: number) => {
    if (mode === 'real') {
      const round = realRound
      if (!round || round.status !== 'active' || busy || busyCell !== null) return
      if (round.revealed.includes(index)) return
      setBusyCell(index)
      setError(null)
      tapFeedback('light')
      try {
        const updated = await minesOpen(round.id, index)
        applyRealRound(updated)
        if (updated.status === 'lost') {
          tapFeedback('rigid')
          errorFeedback()
        } else if (updated.status === 'cashed') {
          successFeedback()
          void onRefreshMe()
        }
      } catch (err) {
        showError(formatError(err))
      } finally {
        setBusyCell(null)
      }
      return
    }

    if (demoState !== 'playing' || demoRevealed.has(index)) return
    const nextRevealed = new Set(demoRevealed)
    nextRevealed.add(index)
    setDemoRevealed(nextRevealed)
    tapFeedback('light')

    const remainingCells = totalCells - demoRevealed.size
    const remainingMines = mineCount - demoMines.size
    if (remainingMines > 0 && Math.random() < remainingMines / remainingCells) {
      const nextMines = new Set(demoMines)
      nextMines.add(index)
      setDemoMines(nextMines)
      setDemoState('hit')
      tapFeedback('rigid')
      return
    }
    if (safeOpened + 1 === maxSafeOpens) setDemoState('cleared')
  }

  const cashout = async () => {
    if (mode === 'demo') {
      setDemoState('stopped')
      return
    }
    const round = realRound
    if (!round || round.status !== 'active' || busy) return
    if (safeOpened < 1) {
      showError('Откройте хотя бы одну безопасную клетку')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const updated = await minesCashout(round.id)
      applyRealRound(updated)
      successFeedback()
      tapFeedback('medium')
      void onRefreshMe()
    } catch (err) {
      showError(formatError(err))
    } finally {
      setBusy(false)
    }
  }

  const revealedCells: Set<number> = mode === 'real'
    ? new Set(realRound?.revealed ?? [])
    : demoRevealed
  const mineCells: Set<number> = mode === 'real'
    ? new Set(realRound?.mines ?? [])
    : demoMines

  // Шанс, что следующая клетка пустая: падает с каждой открытой клеткой.
  const safeChancePercent = Math.floor(
    ((totalCells - mineCount - safeOpened) / Math.max(1, totalCells - safeOpened)) * 100,
  )

  let statusText = mode === 'real'
    ? 'Сделай ставку и начни раунд.'
    : 'Настрой поле и начни демо-раунд.'
  if (isPlaying) {
    statusText = `Открыто безопасных клеток: ${safeOpened}`
  } else if (mode === 'real' && realStatus === 'lost') {
    statusText = '💣 Мина! Раунд проигран.'
  } else if (mode === 'real' && realStatus === 'cashed' && realRound) {
    statusText = `✨ Выигрыш ${formatCurrency(realRound.payout, realRound.currency)} зачислен на баланс.`
  } else if (mode === 'demo' && demoState === 'hit') {
    statusText = '💣 Мина! Демо-раунд завершён.'
  } else if (mode === 'demo' && demoState === 'cleared') {
    statusText = '✨ Все безопасные клетки открыты!'
  } else if (mode === 'demo' && demoState === 'stopped') {
    statusText = 'Демо-раунд завершён.'
  }

  const canCashout = mode === 'real' && isPlaying && safeOpened >= 1

  return (
    <section className="relative isolate overflow-hidden rounded-3xl border border-emerald-300/10 bg-[radial-gradient(ellipse_at_50%_45%,rgba(12,50,31,.38),transparent_65%),linear-gradient(160deg,#090e0c,#080b0a_65%,#0d1510)] p-4 shadow-[0_16px_40px_rgba(0,0,0,.28)]">
      <span aria-hidden="true" className="pointer-events-none absolute left-[14%] top-[22%] text-xs text-emerald-300/15">❄</span>
      <span aria-hidden="true" className="pointer-events-none absolute right-[16%] top-[38%] text-sm text-emerald-300/20">❄</span>
      <span aria-hidden="true" className="pointer-events-none absolute bottom-[30%] left-[8%] text-sm text-emerald-300/15">❄</span>

      <header className="relative mb-4 flex items-center justify-between gap-2">
        <h2 className="m-0 text-lg font-extrabold text-white">Мины</h2>
        <div
          className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/5 p-1"
          role="tablist"
          aria-label="Режим игры"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'real'}
            disabled={isPlaying || busy}
            onClick={() => switchMode('real')}
            className={`rounded-lg px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${
              mode === 'real'
                ? 'bg-emerald-400/20 text-emerald-100'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Реальная
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'demo'}
            disabled={isPlaying || busy}
            onClick={() => switchMode('demo')}
            className={`rounded-lg px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${
              mode === 'demo'
                ? 'bg-emerald-400/20 text-emerald-100'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Демо
          </button>
        </div>
      </header>

      {mode === 'real' && (
        <div className="relative mb-4 rounded-2xl border border-white/[0.08] bg-black/25 p-2.5">
          <div className="mb-2 flex items-baseline justify-between">
            <p className="m-0 text-[10px] font-bold uppercase tracking-wide text-gray-500">Ставка</p>
            <p className="m-0 text-[10px] font-bold text-gray-400">
              Баланс: <span className="text-white">{formatCurrency(balance, currency)}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              inputMode="decimal"
              aria-label="Сумма ставки"
              value={betDraft}
              disabled={isPlaying || busy}
              onChange={(event) => updateBetDraft(event.target.value)}
              className="h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.05] px-3 text-sm font-extrabold text-white outline-none disabled:opacity-50"
            />
            <span className="shrink-0 text-xs font-extrabold text-gray-300">
              {currency === 'STARS' ? '⭐' : currency === 'GRAMS' ? 'Gram' : '$'}
            </span>
          </div>
          <div className="mt-2 flex gap-1.5">
            {[
              { label: 'Мин', action: () => setBetTo(minBet) },
              { label: '½', action: () => setBetTo((parseBet() || 0) / 2) },
              { label: '×2', action: () => setBetTo((parseBet() || 0) * 2) },
              { label: 'Макс', action: () => setBetTo(Math.min(maxBet, balance > 0 ? balance : maxBet)) },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={isPlaying || busy}
                onClick={item.action}
                className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-extrabold text-gray-300 transition active:scale-95 disabled:opacity-40"
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="mb-0 mt-2 text-[10px] text-gray-500">
            Мин. ставка {formatCurrency(minBet, currency)}, макс. {formatCurrency(maxBet, currency)}.
            {isBetaMode ? ' Бета-режим: ставки не списываются.' : ''}
          </p>
        </div>
      )}

      <div className="relative mb-4 text-center">
        <p className="mb-0 mt-0 text-[10px] font-bold uppercase tracking-[.2em] text-gray-500">{featuredLabel}</p>
        <p className="mb-0 mt-0 text-4xl font-black leading-none tracking-tight text-white">
          {formatMultiplier(featuredMultiplier)}<span className="ml-1 text-2xl text-gray-300">×</span>
        </p>
        <p className="mb-0 mt-1 text-xs font-bold text-gray-500">{safeOpened} / {maxSafeOpens} безопасных</p>
        {!isFinished && (
          <p className="mb-0 mt-1 text-xs font-bold text-emerald-200/80">
            Шанс пустой клетки: {safeChancePercent}%
          </p>
        )}
        {isRealPlaying && safeOpened >= 1 && (
          <p className="mb-0 mt-1 text-xs font-extrabold text-emerald-300">
            Выигрыш сейчас: {formatCurrency(currentPayout, activeCurrency)}
          </p>
        )}
      </div>

      <div
        className="relative mx-auto mb-4 grid w-full max-w-[340px] gap-1.5 rounded-2xl border border-emerald-100/10 bg-black/25 p-2.5 shadow-[inset_0_0_24px_rgba(0,0,0,.35)]"
        style={{ gridTemplateColumns: `repeat(${boardDimension}, minmax(0, 1fr))` }}
        role="group"
        aria-label={`Поле игры ${boardDimension} на ${boardDimension}`}
      >
        {Array.from({ length: totalCells }, (_, index) => {
          const isRevealed = revealedCells.has(index)
          const isMine = mineCells.has(index)
          const finishedShowMines = mode === 'real'
            ? realStatus === 'lost'
            : demoState === 'hit' || demoState === 'cleared'
          const showMine = isMine && finishedShowMines
          const showSafe = isRevealed && !isMine
          const cellBusy = busyCell === index

          return (
            <button
              key={index}
              type="button"
              aria-label={showMine ? `Мина, клетка ${index + 1}` : `Клетка ${index + 1}`}
              disabled={!isPlaying || isRevealed || busy || cellBusy}
              onClick={() => void handleTileClick(index)}
              className={`aspect-square min-w-0 rounded-lg border text-sm font-extrabold transition active:scale-95 disabled:cursor-default sm:rounded-xl sm:text-lg ${
                showMine
                  ? 'border-rose-400/30 bg-rose-500/20 text-rose-200'
                  : showSafe
                    ? 'border-emerald-300/40 bg-emerald-400/15 text-emerald-200 shadow-[0_0_14px_rgba(52,211,153,.16)]'
                    : 'border-white/[0.07] bg-white/[0.035] text-gray-700 hover:border-emerald-300/25 hover:bg-emerald-300/[0.06]'
              }`}
            >
              {showMine ? '💣' : showSafe ? '◆' : '·'}
            </button>
          )
        })}
      </div>

      <div className="relative mb-3 rounded-2xl border border-white/[0.08] bg-black/25 p-2.5">
        <p className="mb-2 mt-0 text-[10px] font-bold uppercase tracking-wide text-gray-500">Размер поля</p>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {BOARD_DIMENSIONS.map((dimension) => (
            <button
              key={dimension}
              type="button"
              disabled={isPlaying || busy}
              onClick={() => chooseBoard(dimension)}
              className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                boardDimension === dimension
                  ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200'
                  : 'border-white/10 bg-white/[0.04] text-gray-400'
              }`}
            >
              {dimension}×{dimension}
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            aria-label="Уменьшить число мин"
            disabled={isPlaying || busy || mineCount <= 3}
            onClick={() => changeMineCount(-1)}
            className="flex h-9 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-gray-200 disabled:opacity-35"
          >
            <Minus size={16} />
          </button>
          <div className="flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/[0.035] text-sm font-extrabold text-white">
            {mineCount}<span className="text-base">💣</span>
          </div>
          <button
            type="button"
            aria-label="Увеличить число мин"
            disabled={isPlaying || busy || mineCount >= totalCells - 1}
            onClick={() => changeMineCount(1)}
            className="flex h-9 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-gray-200 disabled:opacity-35"
          >
            <Plus size={16} />
          </button>
          <span className="ml-1 shrink-0 text-[10px] text-gray-500">3–{totalCells - 1}</span>
        </div>
      </div>

      <div className="relative mb-3 flex gap-1.5 overflow-x-auto pb-1" aria-label="Таблица коэффициентов">
        {Array.from({ length: ladderLength }, (_, index) => {
          const step = index + 1
          const active = isPlaying && step === safeOpened + 1
          return (
            <div
              key={step}
              className={`min-w-[54px] shrink-0 rounded-xl border px-2 py-1.5 text-center ${
                active
                  ? 'border-emerald-300/60 bg-emerald-300/15 text-emerald-100 shadow-[0_0_12px_rgba(52,211,153,.15)]'
                  : 'border-white/[0.08] bg-white/[0.035] text-gray-300'
              }`}
            >
              <p className="m-0 text-[11px] font-extrabold">{formatMultiplier(getMultiplier(totalCells, mineCount, step))}×</p>
              <p className="m-0 text-[9px] text-gray-500">{step} кл.</p>
            </div>
          )
        })}
      </div>

      <p className="relative mb-3 mt-0 min-h-5 text-center text-xs font-bold text-gray-200" aria-live="polite">
        {statusText}
      </p>

      {error && (
        <p className="relative mb-3 mt-0 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-center text-xs font-bold text-rose-200" aria-live="assertive">
          {error}
        </p>
      )}

      {canCashout ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void cashout()}
          className="relative flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-400 to-emerald-400 px-4 py-3 text-sm font-extrabold text-[#06130b] shadow-[0_8px_24px_rgba(16,185,129,.16)] transition active:scale-[.98] disabled:opacity-60"
        >
          <RotateCcw size={16} />
          {busy ? 'Забираем…' : `Забрать ${formatCurrency(currentPayout, activeCurrency)}`}
        </button>
      ) : (
        <button
          type="button"
          disabled={isPlaying || busy}
          onClick={() => void startRound()}
          className="relative flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-400 px-4 py-3 text-sm font-extrabold text-[#06130b] shadow-[0_8px_24px_rgba(16,185,129,.16)] transition active:scale-[.98] disabled:opacity-60"
        >
          <Bomb size={16} />
          {busy
            ? 'Загрузка…'
            : isFinished
              ? 'Играть ещё раз'
              : mode === 'real'
                ? 'Начать раунд'
                : 'Начать демо-раунд'}
        </button>
      )}

      <p className="relative mb-0 mt-3 text-center text-[10px] leading-relaxed text-gray-500">
        {mode === 'real'
          ? 'Реальная игра: ставка списывается с баланса, поле генерирует сервер. Возврат 95%.'
          : 'Демо-режим: коэффициенты с возвратом 95%. Баланс и призы не используются.'}
      </p>
    </section>
  )
}
