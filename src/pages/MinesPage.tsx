import { useState } from 'react'
import { Bomb, RotateCcw } from 'lucide-react'
import { tapFeedback } from '../telegram'

const BOARD_DIMENSIONS = [3, 4, 5, 6] as const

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
  return 1 / survivalChance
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
  const safeOpened = [...revealed].filter((index) => !minePositions.has(index)).length
  const currentMultiplier = getMultiplier(totalCells, mineCount, safeOpened)
  const nextMultiplier = safeOpened < totalCells - mineCount
    ? getMultiplier(totalCells, mineCount, safeOpened + 1)
    : currentMultiplier
  const isFinished = roundState === 'hit' || roundState === 'cleared' || roundState === 'stopped'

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

  const chooseMineCount = (count: number) => {
    setMineCount(count)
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

    const nextSafeOpened = safeOpened + 1
    if (nextSafeOpened === totalCells - mineCount) {
      setRoundState('cleared')
    }
  }

  let statusText = 'Настрой поле и нажми «Начать демо-раунд».'
  if (roundState === 'playing') statusText = `Безопасных клеток открыто: ${safeOpened}`
  if (roundState === 'hit') statusText = '💣 Мина! Демо-раунд завершён.'
  if (roundState === 'cleared') statusText = '✨ Все безопасные клетки открыты!'
  if (roundState === 'stopped') statusText = 'Демо-раунд завершён.'

  return (
    <section className="glass-card rounded-3xl border border-white/10 p-4">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <Bomb size={18} className="text-violet-300" />
            <h2 className="m-0 text-lg font-extrabold text-white">Мины</h2>
          </div>
          <p className="m-0 text-xs text-gray-400">Бесплатный демо-режим</p>
        </div>
        <span className="rounded-full border border-violet-300/20 bg-violet-300/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-violet-200">
          Демо
        </span>
      </div>

      <div className="mb-3 rounded-2xl border border-white/10 bg-black/20 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="m-0 text-xs font-bold text-gray-300">Размер поля</p>
          <span className="text-[11px] font-extrabold text-gray-400">{totalCells} ячеек</span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {BOARD_DIMENSIONS.map((dimension) => (
            <button
              key={dimension}
              type="button"
              disabled={roundState === 'playing'}
              onClick={() => chooseBoard(dimension)}
              className={`rounded-xl border px-2 py-2 text-xs font-extrabold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                boardDimension === dimension
                  ? 'border-violet-300/50 bg-violet-400/20 text-white'
                  : 'border-white/10 bg-white/[0.04] text-gray-400'
              }`}
            >
              {dimension}×{dimension}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-4 rounded-2xl border border-white/10 bg-black/20 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="m-0 text-xs font-bold text-gray-300">Количество мин</p>
          <span className="text-sm font-extrabold text-violet-200">{mineCount}</span>
        </div>
        <input
          aria-label="Количество мин"
          type="range"
          min={1}
          max={totalCells - 1}
          value={mineCount}
          disabled={roundState === 'playing'}
          onChange={(event) => chooseMineCount(Number(event.target.value))}
          className="w-full accent-violet-400 disabled:opacity-50"
        />
        <div className="mt-1 flex justify-between text-[10px] text-gray-500">
          <span>1 мина</span>
          <span>{totalCells - 1} мин</span>
        </div>
      </div>

      <div
        className="mb-4 grid gap-2"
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
              className={`aspect-square rounded-xl border text-lg font-extrabold transition active:scale-95 disabled:cursor-default ${
                showMine
                  ? 'border-rose-400/30 bg-rose-500/20 text-rose-200'
                  : showSafe
                    ? 'border-emerald-300/25 bg-emerald-400/15 text-emerald-200'
                    : 'border-white/10 bg-white/[0.05] text-gray-500 hover:border-violet-300/30 hover:bg-violet-300/10'
              }`}
            >
              {showMine ? '💣' : showSafe ? '✦' : '·'}
            </button>
          )
        })}
      </div>

      <div className="mb-3 grid grid-cols-2 gap-2">
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-center">
          <p className="mb-1 mt-0 text-[10px] font-bold uppercase tracking-wide text-gray-500">Текущий x</p>
          <p className="m-0 text-lg font-extrabold text-white">x{formatMultiplier(currentMultiplier)}</p>
        </div>
        <div className="rounded-2xl border border-violet-300/15 bg-violet-300/[0.06] p-3 text-center">
          <p className="mb-1 mt-0 text-[10px] font-bold uppercase tracking-wide text-violet-200/60">После безопасной клетки</p>
          <p className="m-0 text-lg font-extrabold text-violet-200">x{formatMultiplier(nextMultiplier)}</p>
        </div>
      </div>

      <p className="mb-3 mt-0 min-h-5 text-center text-sm font-bold text-gray-200" aria-live="polite">
        {statusText}
      </p>

      <button
        type="button"
        onClick={roundState === 'playing' ? () => setRoundState('stopped') : startRound}
        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(139,92,246,.2)] transition active:scale-[.98]"
      >
        {roundState === 'playing' ? <RotateCcw size={16} /> : <Bomb size={16} />}
        {roundState === 'playing' ? 'Завершить демо-раунд' : isFinished ? 'Играть ещё раз' : 'Начать демо-раунд'}
      </button>

      <p className="mb-0 mt-3 text-center text-[10px] leading-relaxed text-gray-500">
        Коэффициент растёт по мере открытия безопасных клеток. Это демо: ставки, баланс и призы не используются.
      </p>
    </section>
  )
}
