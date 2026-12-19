import { useState } from 'react'
import { Bomb, Minus, Plus, RotateCcw } from 'lucide-react'
import { tapFeedback } from '../telegram'

const BOARD_DIMENSIONS = [3, 4, 5, 6, 7, 8] as const
const DEMO_RETURN_FACTOR = 0.95

type RoundState = 'idle' | 'playing' | 'hit' | 'cleared' | 'stopped'

function makeMinePositions(count: number, totalCells: number): Set<number> {
  const positions = new Set<number>()
  while (positions.size < count) {
    positions.add(Math.floor(Math.random() * totalCells))
  }
  return positions
}

function getMultiplier(totalCells: number, mineCount: number, safeOpens: number): number {
  let survivalChance = 1
  for (let opened = 0; opened < safeOpens; opened += 1) {
    survivalChance *= (totalCells - mineCount - opened) / (totalCells - opened)
  }
  return DEMO_RETURN_FACTOR / survivalChance
}

function formatMultiplier(value: number): string {
  return value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function MinesPage() {
  const [boardDimension, setBoardDimension] = useState<number>(5)
  const [mineCount, setMineCount] = useState<number>(5)
  const [minePositions, setMinePositions] = useState<Set<number>>(() => new Set())
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set())
  const [roundState, setRoundState] = useState<RoundState>('idle')

  const totalCells = boardDimension * boardDimension
  const maxSafeOpens = totalCells - mineCount
  const safeOpened = [...revealed].filter((index) => !minePositions.has(index)).length
  const featuredStep = roundState === 'playing'
    ? Math.min(safeOpened + 1, maxSafeOpens)
    : Math.max(1, Math.min(safeOpened, maxSafeOpens))
  const featuredMultiplier = getMultiplier(totalCells, mineCount, featuredStep)
  const isFinished = roundState === 'hit' || roundState === 'cleared' || roundState === 'stopped'
  const ladderLength = Math.min(6, maxSafeOpens)
  const featuredLabel = roundState === 'playing'
    ? safeOpened > 0 ? 'СЛЕДУЮЩАЯ КЛЕТКА ДАЁТ' : 'ПЕРВАЯ КЛЕТКА ДАЁТ'
    : 'ДЕМО-КОЭФФИЦИЕНТ'

  const resetRound = () => {
    setMinePositions(new Set())
    setRevealed(new Set())
    setRoundState('idle')
  }

  const chooseBoard = (dimension: number) => {
    setBoardDimension(dimension)
    setMineCount((current) => Math.min(current, dimension * dimension - 1))
    resetRound()
  }

  const changeMineCount = (amount: number) => {
    setMineCount((current) => Math.max(1, Math.min(totalCells - 1, current + amount)))
    resetRound()
  }

  const startRound = () => {
    setMinePositions(makeMinePositions(mineCount, totalCells))
    setRevealed(new Set())
    setRoundState('playing')
    tapFeedback('medium')
  }

  const handleTileClick = (index: number) => {
    if (roundState !== 'playing' || revealed.has(index)) return

    const nextRevealed = new Set(revealed)
    nextRevealed.add(index)
    setRevealed(nextRevealed)
    tapFeedback('light')

    if (minePositions.has(index)) {
      setRoundState('hit')
      tapFeedback('rigid')
      return
    }

    if (safeOpened + 1 === maxSafeOpens) setRoundState('cleared')
  }

  let statusText = 'Настрой поле и начни демо-раунд.'
  if (roundState === 'playing') statusText = `Открыто безопасных клеток: ${safeOpened}`
  if (roundState === 'hit') statusText = '💣 Мина! Демо-раунд завершён.'
  if (roundState === 'cleared') statusText = '✨ Все безопасные клетки открыты!'
  if (roundState === 'stopped') statusText = 'Демо-раунд завершён.'

  return (
    <section className="relative isolate overflow-hidden rounded-3xl border border-emerald-300/10 bg-[radial-gradient(ellipse_at_50%_45%,rgba(12,50,31,.38),transparent_65%),linear-gradient(160deg,#090e0c,#080b0a_65%,#0d1510)] p-4 shadow-[0_16px_40px_rgba(0,0,0,.28)]">
      <span aria-hidden="true" className="pointer-events-none absolute left-[14%] top-[22%] text-xs text-emerald-300/15">❄</span>
      <span aria-hidden="true" className="pointer-events-none absolute right-[16%] top-[38%] text-sm text-emerald-300/20">❄</span>
      <span aria-hidden="true" className="pointer-events-none absolute bottom-[30%] left-[8%] text-sm text-emerald-300/15">❄</span>

      <header className="relative mb-5 flex items-center justify-between">
        <h2 className="m-0 text-lg font-extrabold text-white">Мины</h2>
        <span className="rounded-full border border-emerald-300/20 bg-emerald-300/[0.08] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-emerald-200">
          Демо
        </span>
      </header>

      <div className="relative mb-4 text-center">
        <p className="mb-0 mt-0 text-[10px] font-bold uppercase tracking-[.2em] text-gray-500">{featuredLabel}</p>
        <p className="mb-0 mt-0 text-4xl font-black leading-none tracking-tight text-white">
          {formatMultiplier(featuredMultiplier)}<span className="ml-1 text-2xl text-gray-300">×</span>
        </p>
        <p className="mb-0 mt-1 text-xs font-bold text-gray-500">{safeOpened} / {maxSafeOpens} безопасных</p>
      </div>

      <div
        className="relative mx-auto mb-4 grid w-full max-w-[340px] gap-1.5 rounded-2xl border border-emerald-100/10 bg-black/25 p-2.5 shadow-[inset_0_0_24px_rgba(0,0,0,.35)]"
        style={{ gridTemplateColumns: `repeat(${boardDimension}, minmax(0, 1fr))` }}
        role="group"
        aria-label={`Поле демо-игры ${boardDimension} на ${boardDimension}`}
      >
        {Array.from({ length: totalCells }, (_, index) => {
          const isRevealed = revealed.has(index)
          const isMine = minePositions.has(index)
          const showMine = isMine && (roundState === 'hit' || roundState === 'cleared')
          const showSafe = isRevealed && !isMine

          return (
            <button
              key={index}
              type="button"
              aria-label={showMine ? `Мина, клетка ${index + 1}` : `Клетка ${index + 1}`}
              disabled={roundState !== 'playing' || isRevealed}
              onClick={() => handleTileClick(index)}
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
              disabled={roundState === 'playing'}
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
            disabled={roundState === 'playing' || mineCount <= 1}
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
            disabled={roundState === 'playing' || mineCount >= totalCells - 1}
            onClick={() => changeMineCount(1)}
            className="flex h-9 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-gray-200 disabled:opacity-35"
          >
            <Plus size={16} />
          </button>
          <span className="ml-1 shrink-0 text-[10px] text-gray-500">макс. {totalCells - 1}</span>
        </div>
      </div>

      <div className="relative mb-3 flex gap-1.5 overflow-x-auto pb-1" aria-label="Коэффициенты демо-раунда">
        {Array.from({ length: ladderLength }, (_, index) => {
          const step = index + 1
          const active = roundState === 'playing' && step === safeOpened + 1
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

      <button
        type="button"
        onClick={roundState === 'playing' ? () => setRoundState('stopped') : startRound}
        className="relative flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-400 px-4 py-3 text-sm font-extrabold text-[#06130b] shadow-[0_8px_24px_rgba(16,185,129,.16)] transition active:scale-[.98]"
      >
        {roundState === 'playing' ? <RotateCcw size={16} /> : <Bomb size={16} />}
        {roundState === 'playing' ? 'Завершить демо-раунд' : isFinished ? 'Играть ещё раз' : 'Начать демо-раунд'}
      </button>

      <p className="relative mb-0 mt-3 text-center text-[10px] leading-relaxed text-gray-500">
        Коэффициенты рассчитаны с демо-возвратом 95%. Баланс и призы не используются.
      </p>
    </section>
  )
}
