import { useEffect, useMemo, useRef, useState } from 'react'
import { HelpCircle, Users } from 'lucide-react'
import type { GameCurrency, RaidParticipantView, RaidRoundView } from '../api/types'
import { ApiError, raidGetCurrent, raidJoin } from '../api/client'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'
import { formatCurrency, roundCurrency, toCurrencyAmount } from '../utils/gameCurrency'
import { prizeImage } from '../utils/assets'
import AssetImage from '../components/AssetImage'
import GameSymbol from '../components/GameSymbol'
import BetSlider, { MAX_BET_STARS, MIN_BET_STARS } from '../components/BetSlider'
import HowToPlay, { type HowToPlaySlide } from '../components/HowToPlay'

const DEFAULT_BET_BY_CURRENCY: Record<GameCurrency, number> = {
  STARS: 100,
  GRAMS: 1,
  CRYPTO: 1,
}
const POLL_MS = 700
/** Длительность полёта стрелки до остановки (совпадает с CSS-переходом). */
const ARROW_SPIN_MS = 1900

export interface RaidPageProps {
  balance: number
  currency: GameCurrency
  conversionFactor: number
  isBetaMode?: boolean
  onRefreshMe: () => Promise<void> | void
  onBalanceChange?: (newBalance: number) => void
  onCurrencyLockChange?: (locked: boolean) => void
}

function formatError(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Не удалось выполнить действие'
}

function hueOf(userId: string): number {
  let hash = 0
  for (let i = 0; i < userId.length; i += 1) hash = (hash * 31 + userId.charCodeAt(i)) % 100000
  return (hash * 137.508) % 360
}

function nameOf(participant: RaidParticipantView): string {
  const base = participant.username ?? 'Игрок'
  return participant.isMe ? `${base} (ты)` : base
}

export default function RaidPage({
  balance,
  currency,
  conversionFactor,
  isBetaMode = false,
  onRefreshMe,
  onBalanceChange,
  onCurrencyLockChange,
}: RaidPageProps) {
  const [round, setRound] = useState<RaidRoundView | null>(null)
  const [bet, setBet] = useState(() => DEFAULT_BET_BY_CURRENCY[currency])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [howOpen, setHowOpen] = useState(false)
  const [arrowRotation, setArrowRotation] = useState(0)
  const [spinAnimRound, setSpinAnimRound] = useState<string | null>(null)
  const arrowRotationRef = useRef(0)
  const animatedRoundRef = useRef<string | null>(null)
  const onCurrencyLockChangeRef = useRef(onCurrencyLockChange)
  onCurrencyLockChangeRef.current = onCurrencyLockChange

  useEffect(() => {
    let cancelled = false
    let loading = false
    const load = async () => {
      if (loading) return
      loading = true
      try {
        const res = await raidGetCurrent(currency)
        if (!cancelled) setRound(res.round)
      } catch {
        // временная ошибка сети — оставляем прошлое состояние
      } finally {
        loading = false
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), POLL_MS)
    const tick = window.setInterval(() => setNow(Date.now()), 250)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.clearInterval(tick)
    }
  }, [currency])

  useEffect(() => {
    setBet(DEFAULT_BET_BY_CURRENCY[currency])
  }, [currency])

  // Когда раунд завершился — один плавный оборот стрелки и остановка на итоговой зоне.
  useEffect(() => {
    if (!round || round.status !== 'finished') return undefined
    if (animatedRoundRef.current === round.id) return undefined
    animatedRoundRef.current = round.id

    const greenDeg = Math.min(360, Math.max(0, round.greenChance)) * 360
    let finalAngle: number
    if (round.greenHit) {
      finalAngle = greenDeg > 1 ? greenDeg * (0.15 + Math.random() * 0.7) : 0
    } else {
      const rest = Math.max(1, 360 - greenDeg)
      finalAngle = greenDeg + rest * (0.15 + Math.random() * 0.7)
      if (finalAngle > 359) finalAngle = 359
    }
    const base = Math.ceil(arrowRotationRef.current / 360) * 360
    const next = base + 360 * 5 + finalAngle
    arrowRotationRef.current = next
    setArrowRotation(next)
    setSpinAnimRound(round.id)
    const timer = window.setTimeout(() => setSpinAnimRound(null), ARROW_SPIN_MS)
    return () => window.clearTimeout(timer)
  }, [round])

  const minBet = toCurrencyAmount(MIN_BET_STARS, currency, conversionFactor)
  const maxBet = toCurrencyAmount(MAX_BET_STARS, currency, conversionFactor)
  // Общий банк не может превысить цену приза: ограничиваем взнос остатком до неё.
  const bankStars = round ? round.totalStars / conversionFactor : 0
  const prizeRoomStars = round ? Math.max(0, round.prize.price - bankStars) : MAX_BET_STARS
  const effectiveMaxBet = Math.min(maxBet, toCurrencyAmount(prizeRoomStars, currency, conversionFactor))
  const step = currency === 'STARS' ? 1 : currency === 'GRAMS' ? 0.001 : 0.01
  const unit = currency === 'STARS' ? '⭐' : currency === 'GRAMS' ? 'Gram' : 'USD'
  const myParticipant = round?.participants.find((participant) => participant.isMe) ?? null
  const isOpen = round?.status === 'open'
  const endsAtMs = round?.endsAt ? Date.parse(round.endsAt) : null
  const secondsLeft = endsAtMs ? Math.max(0, Math.ceil((endsAtMs - now) / 1000)) : null
  const greenPercent = Math.round((round?.greenChance ?? 0) * 1000) / 10
  const isSpinningArrow = spinAnimRound !== null && round?.id === spinAnimRound
  const showResult = round?.status === 'finished' && !isSpinningArrow
  const bankFull = round !== null && round.status === 'open' && effectiveMaxBet < minBet

  const showError = (text: string) => {
    setError(text)
    errorFeedback()
    setTimeout(() => setError((current) => (current === text ? null : current)), 3500)
  }

  const submit = async () => {
    if (busy) return
    tapFeedback('medium')
    const amount = roundCurrency(bet, currency)
    if (!Number.isFinite(amount) || amount <= 0) {
      showError('Введите корректный взнос')
      return
    }
    if (amount < minBet) {
      showError(`Минимальный взнос — ${formatCurrency(minBet, currency)}`)
      return
    }
    if (amount > maxBet) {
      showError(`Максимальный взнос — ${formatCurrency(maxBet, currency)}`)
      return
    }
    if (round && bankStars + amount / conversionFactor > round.prize.price + 1e-6) {
      showError('Общий банк не может превышать цену приза')
      return
    }
    if (bankFull) {
      showError('Банк уже собрал цену приза — дождись розыгрыша')
      return
    }
    if (!isBetaMode && balance < amount) {
      showError('Недостаточно средств для такого взноса')
      return
    }
    setBusy(true)
    setError(null)
    onCurrencyLockChangeRef.current?.(true)
    try {
      const res = await raidJoin(amount, currency)
      setRound(res.round)
      onBalanceChange?.(res.newBalance)
      void onRefreshMe()
      successFeedback()
    } catch (err) {
      showError(formatError(err))
    } finally {
      setBusy(false)
      onCurrencyLockChangeRef.current?.(false)
    }
  }

  const wheelSize = 240
  const center = wheelSize / 2
  const radius = 96
  const circumference = 2 * Math.PI * radius
  const greenLength = circumference * Math.min(1, Math.max(0, round?.greenChance ?? 0))

  const participantPositions = useMemo(() => {
    const list = round?.participants ?? []
    const total = list.reduce((sum, participant) => sum + participant.chance, 0)
    let acc = 0
    return list.map((participant) => {
      const share = total > 0 ? participant.chance / total : 0
      const mid = acc + share / 2
      acc += share
      const angle = mid * 2 * Math.PI - Math.PI / 2
      return {
        participant,
        x: center + (radius + 18) * Math.cos(angle),
        y: center + (radius + 18) * Math.sin(angle),
      }
    })
  }, [round, center])

  const resultText = (() => {
    if (!showResult || !round) return null
    if (round.greenHit === false) return 'Стрелка не попала в зелёное. Приз переходит в следующий рейд.'
    if (round.greenHit === true) {
      const winner = round.participants.find((participant) => participant.userId === round.winnerId)
      const winnerLabel = winner ? nameOf(winner) : round.winnerName ?? 'Игрок'
      return `Стрелка на зелёном! ${winnerLabel} забирает ${round.prize.emoji} ${round.prize.name}.`
    }
    return null
  })()

  const slides: HowToPlaySlide[] = [
    {
      title: 'Общий банк',
      text: 'Все скидываются на один подарок. Чем больше собрали, тем выше общий шанс его забрать.',
      art: <GameSymbol id="gift" size={52} />,
    },
    {
      title: 'Стрелка',
      text: 'Стрелка должна остановиться на зелёном. Зелёная зона растёт, когда банк приближается к цене подарка.',
      art: (
        <div className="flex h-8 w-40 overflow-hidden rounded-full border border-white/20">
          <span className="bg-emerald-400" style={{ width: '45%' }} />
          <span className="flex-1 bg-gradient-to-r from-[#8A2BE2] to-[#ff5fa2]" />
        </div>
      ),
    },
    {
      title: 'Победитель',
      text: 'Если стрелка на зелёном — среди участников случайно выбирается победитель. Шанс выиграть тем выше, чем больше твой взнос.',
      art: <GameSymbol id="target" size={52} />,
    },
  ]

  return (
    <section
      className="relative isolate overflow-hidden rounded-[26px] border border-white/[0.08] p-4 shadow-[0_16px_44px_rgba(0,0,0,.45)]"
      style={{
        background:
          'radial-gradient(ellipse at 50% 34%, rgba(74,222,128,0.14), rgba(18,18,24,0.98) 65%, #0b0b0f 100%)',
      }}
    >
      <header className="relative mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#1a1a22] px-3 py-1 text-[11px] font-black text-white">
          <span>⏱ {isOpen && secondsLeft !== null && round?.participants.length ? `${secondsLeft} c` : '0:00'}</span>
          <span className="h-3 w-px bg-white/15" />
          <span className="flex items-center gap-1"><Users size={12} /> {round?.participants.length ?? 0}</span>
        </div>
        <button
          type="button"
          onClick={() => setHowOpen(true)}
          className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#1a1a22] px-2.5 py-1 text-[11px] font-extrabold text-gray-200"
        >
          <HelpCircle size={13} /> Как играть?
        </button>
      </header>

      {round && (
        <div className="relative mb-3 flex items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-black/25 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-300/20 bg-emerald-400/10">
              <AssetImage
                src={prizeImage(round.prize.name, round.prize.emoji)}
                alt={round.prize.name}
                className="h-9 w-9"
                glow="rgba(74,222,128,0.4)"
              />
            </span>
            <div className="min-w-0">
              <p className="m-0 truncate text-sm font-extrabold text-white">{round.prize.name}</p>
              <p className="m-0 text-[11px] font-bold text-gray-400">
                Приз ≈ {round.prize.price.toLocaleString('ru-RU')} ⭐
              </p>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="m-0 text-[10px] font-bold uppercase tracking-wide text-gray-500">Шанс зелёного</p>
            <p className="m-0 text-lg font-black leading-none text-emerald-300">{greenPercent}%</p>
          </div>
        </div>
      )}

      <div className="relative mx-auto mb-3 flex w-full max-w-[300px] flex-col items-center">
        <div
          className="relative"
          style={{ width: wheelSize, height: wheelSize }}
          role="img"
          aria-label={`Колесо рейда, шанс зелёного ${greenPercent}%`}
        >
          <svg width={wheelSize} height={wheelSize} viewBox={`0 0 ${wheelSize} ${wheelSize}`}>
            <defs>
              <linearGradient id="raid-ring" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#8A2BE2" />
                <stop offset="50%" stopColor="#ff5fa2" />
                <stop offset="100%" stopColor="#ffb347" />
              </linearGradient>
            </defs>
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={12}
            />
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke="#4ade80"
              strokeWidth={12}
              strokeLinecap="round"
              strokeDasharray={`${greenLength} ${circumference - greenLength}`}
              transform={`rotate(-90 ${center} ${center})`}
              style={{ filter: 'drop-shadow(0 0 10px rgba(74,222,128,0.55))' }}
            />
            <circle cx={center} cy={center} r={radius - 18} fill="rgba(16,16,22,0.88)" stroke="rgba(255,255,255,0.08)" />
          </svg>

          {/* Участники: точки вокруг колеса */}
          {participantPositions.map(({ participant, x, y }) => (
            <span
              key={participant.userId}
              title={nameOf(participant)}
              className="absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-black/60 text-[8px] font-black text-white"
              style={{
                left: x,
                top: y,
                background: `hsl(${hueOf(participant.userId)} 80% 55%)`,
              }}
            >
              {participant.isMe ? '★' : ''}
            </span>
          ))}

          {/* Приз в центре */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            {round?.prize ? (
              <AssetImage
                src={prizeImage(round.prize.name, round.prize.emoji)}
                alt={round.prize.name}
                className="h-20 w-20"
                glow="rgba(74,222,128,0.55)"
              />
            ) : (
              <GameSymbol id="gift" size={64} />
            )}
            <span className="mt-1.5 text-lg font-black text-white tabular-nums">
              {formatCurrency(round?.totalStars ?? 0, round?.currency ?? currency)}
            </span>
            {myParticipant && (
              <span className="mt-0.5 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                Твой взнос: {formatCurrency(myParticipant.stars, currency)}
              </span>
            )}
          </div>

          {/* Стрелка: вращается вокруг центра колеса */}
          <div
            className={`pointer-events-none absolute left-1/2 top-1/2 h-0 w-0 ${isSpinningArrow ? 'raid-wheel-spinning' : ''}`}
            style={{
              transform: `rotate(${arrowRotation}deg)`,
              transition: `transform ${ARROW_SPIN_MS - 100}ms cubic-bezier(.15,.75,.2,1)`,
            }}
            aria-hidden="true"
          >
            <span
              className="raid-arrow absolute left-1/2 -translate-x-1/2"
              style={{ top: -(radius + 28) }}
            />
          </div>
        </div>

        <div className="mt-2 text-center text-[34px] font-black leading-none tracking-tight text-white tabular-nums">
          {greenPercent.toFixed(2)}%
        </div>
        <div className="mt-2 flex w-full items-center justify-between text-[11px] font-bold text-gray-400">
          <span className="flex items-center gap-1">
            <Users size={13} /> Участников: {round?.participants.length ?? 0}
          </span>
          <span>
            Банк: <span className="text-white">{formatCurrency(round?.totalStars ?? 0, round?.currency ?? currency)}</span>
          </span>
          {isOpen && secondsLeft !== null && round?.participants.length ? (
            <span className="text-fuchsia-200">⏱ {secondsLeft} c</span>
          ) : null}
        </div>
      </div>

      {round && round.participants.length > 0 && (
        <ul className="relative mb-3 m-0 flex list-none flex-col gap-1.5 p-0">
          {round.participants.map((participant) => (
            <li
              key={participant.userId}
              className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-1.5 text-[11px] font-bold"
            >
              <span className="flex min-w-0 items-center gap-1.5 text-gray-200">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: `hsl(${hueOf(participant.userId)} 80% 55%)` }}
                />
                <span className="truncate">{nameOf(participant)}</span>
              </span>
              <span className="shrink-0 text-gray-300">
                {formatCurrency(participant.stars, round.currency)} ·{' '}
                <span className="text-fuchsia-200">{(participant.chance * 100).toFixed(1)}%</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {resultText && (
        <p className="relative mb-3 mt-0 rounded-xl border border-fuchsia-300/25 bg-fuchsia-500/10 px-3 py-2 text-center text-xs font-extrabold text-fuchsia-100" aria-live="polite">
          {resultText}
        </p>
      )}

      {isBetaMode ? (
        <p className="relative mb-3 mt-0 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-center text-xs font-bold text-gray-300">
          Бета-режим: «Рейд» недоступен.
        </p>
      ) : (
        <div className="relative mb-3">
          <BetSlider
            value={bet}
            onChange={setBet}
            balance={balance}
            max={effectiveMaxBet}
            min={minBet}
            step={step}
            unit={unit}
            disabled={busy || !isOpen || bankFull}
            label="Взнос"
          />
          {bankFull && (
            <p className="relative mb-0 mt-2 text-center text-[11px] font-bold text-emerald-300">
              Банк уже собрал цену приза — дождись розыгрыша.
            </p>
          )}
        </div>
      )}

      {error && (
        <p className="relative mb-3 mt-0 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-center text-xs font-bold text-rose-200" aria-live="assertive">
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={busy || !isOpen || isBetaMode || bankFull}
        onClick={() => void submit()}
        className="relative flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-fuchsia-500 to-rose-400 px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(217,70,239,.22)] transition active:scale-[.98] disabled:opacity-60"
      >
        {busy ? 'Отправляем…' : myParticipant ? 'Добавить к взносу' : 'Скинуться в рейд'}
      </button>

      <p className="relative mb-0 mt-3 text-center text-[10px] leading-relaxed text-gray-500">
        Все взносы идут в один банк. Зелёная зона — шанс, что приз разыграют. Победитель получает подарок в инвентарь.
      </p>

      <HowToPlay open={howOpen} slides={slides} onClose={() => setHowOpen(false)} />
    </section>
  )
}
