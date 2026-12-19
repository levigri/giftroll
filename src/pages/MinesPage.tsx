import { useState } from 'react'
import { Bomb, RotateCcw } from 'lucide-react'
import { tapFeedback } from '../telegram'

const BOARD_SIZE = 25
const MINE_OPTIONS = [3, 5, 10] as const

type RoundState = 'idle' | 'playing' | 'hit' | 'cleared' | 'stopped'

function makeMinePositions(count: number): Set<number> {
  const positions = new Set<number>()
  while (positions.size < count) {
    positions.add(Math.floor(Math.random() * BOARD_SIZE))
  }
  return positions
}

export default function MinesPage() {
  const [mineCount, setMineCount] = useState<number>(5)
  const [minePositions, setMinePositions] = useState<Set<number>>(() => new Set())
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set())
  const [roundState, setRoundState] = useState<RoundState>('idle')

  const startRound = () => {
    setMinePositions(makeMinePositions(mineCount))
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

    if (nextRevealed.size === BOARD_SIZE - mineCount) {
      setRoundState('cleared')
    }
  }

  const isFinished = roundState === 'hit' || roundState === 'cleared' || roundState === 'stopped'
  const safeCount = [...revealed].filter((index) => !minePositions.has(index)).length

  let statusText = 'Выбери количество мин и начни демо-раунд.'
  if (roundState === 'playing') statusText = `Открыто безопасных клеток: ${safeCount}`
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

      <div className="mb-4 rounded-2xl border border-white/10 bg-black/20 p-3">
        <p className="mb-2 mt-0 text-xs font-bold text-gray-300">Количество мин</p>
        <div className="grid grid-cols-3 gap-2">
          {MINE_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              disabled={roundState === 'playing'}
              onClick={() => setMineCount(option)}
              className={`rounded-xl border px-3 py-2 text-sm font-extrabold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                mineCount === option
                  ? 'border-violet-300/50 bg-violet-400/20 text-white'
                  : 'border-white/10 bg-white/[0.04] text-gray-400'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-4 grid grid-cols-5 gap-2" role="group" aria-label="Поле демо-игры Мины">
        {Array.from({ length: BOARD_SIZE }, (_, index) => {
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
              className={`aspect-square rounded-xl border text-xl font-extrabold transition active:scale-95 disabled:cursor-default ${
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

      <p className="mb-3 mt-0 min-h-5 text-center text-sm font-bold text-gray-200" aria-live="polite">
        {statusText}
      </p>

      <button
        type="button"
        onClick={roundState === 'playing' ? () => setRoundState('stopped') : startRound}
        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(139,92,246,.2)] transition active:scale-[.98]"
      >
        {roundState === 'playing' ? <RotateCcw size={16} /> : <Bomb size={16} />}
        {roundState === 'playing' ? 'Завершить раунд' : isFinished ? 'Играть ещё раз' : 'Начать демо-раунд'}
      </button>

      <p className="mb-0 mt-3 text-center text-[10px] leading-relaxed text-gray-500">
        В демо-режиме нет ставок и призов. Баланс не меняется.
      </p>
    </section>
  )
}
