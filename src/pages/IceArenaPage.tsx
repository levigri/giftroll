import { useEffect, useMemo, useRef, useState } from 'react'
import { HelpCircle, LogOut, Plus, Snowflake } from 'lucide-react'
import GameSymbol from '../components/GameSymbol'
import type { GameCurrency, PvpRoundView } from '../api/types'
import { ApiError, pvpAddBet, pvpGetCurrent, pvpJoin, pvpLeave } from '../api/client'
import { errorFeedback, getTelegramUser, successFeedback, tapFeedback } from '../telegram'
import { formatCurrency, roundCurrency, toCurrencyAmount, currencyColorClass } from '../utils/gameCurrency'
import BetSlider, { MAX_BET_STARS, MIN_BET_STARS } from '../components/BetSlider'
import HowToPlay, { type HowToPlaySlide } from '../components/HowToPlay'
import WinnerOverlay from '../components/WinnerOverlay'

const DEFAULT_BET_BY_CURRENCY: Record<GameCurrency, number> = {
  STARS: 100,
  GRAMS: 0.5,
  CRYPTO: 0.5,
}
const POLL_MS = 500
/** Логическая арена: ширина 100, высота 32 (пропорция поля примерно 3,1:1). */
const FIELD_W = 100
const FIELD_H = 32
/** Радиус шайбы в логических единицах. */
const BALL_R = 4.2
/** Где шайба лежит, пока идёт сбор ставок. */
const REST_POS = { x: 50, y: FIELD_H / 2 }
/** Сколько шайба скользит до остановки. */
const BALL_ROLL_MS = 3000
/** Сколько показываем итог после остановки шайбы. */
const RESULT_HOLD_MS = 5000
/** Пауза после остановки шайбы перед оверлеем победителя. */
const OVERLAY_REVEAL_DELAY_MS = 700
/** Сколько завершённый раунд держится на экране: скольжение + показ итога. */
const FINISHED_HOLD_MS = BALL_ROLL_MS + RESULT_HOLD_MS + OVERLAY_REVEAL_DELAY_MS + 500
/** Вне Telegram фронт ходит под этим id (см. authHeaders). */
const DEV_USER_ID = '11111111'
const RAKE_RATE = 0.05

export interface IceArenaPageProps {
  balance: number
  currency: GameCurrency
  conversionFactor: number
  isBetaMode: boolean
  onCurrencyLock?: (locked: boolean) => void
  onCurrencyChange?: (currency: GameCurrency) => void
  onRefreshMe: () => Promise<void> | void
  onBalanceChange?: (currency: GameCurrency, newBalance: number) => void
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

function nameOf(participant: { username: string | null; isMe: boolean; isBot: boolean }): string {
  const base = participant.username ?? (participant.isBot ? 'Test Bot' : 'Игрок')
  return participant.isMe ? `${base} (ты)` : base
}

type Vec = { x: number; y: number }

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Прокат шайбы с отражениями от стенок на заданное расстояние. */
function glidePath(start: Vec, angle: number, distance: number): { end: Vec; bounces: number } {
  let x = start.x
  let y = start.y
  let dx = Math.cos(angle)
  let dy = Math.sin(angle)
  let left = distance
  let bounces = 0
  let guard = 0
  while (left > 1e-4 && guard < 200) {
    guard += 1
    const tx = dx > 1e-9 ? (FIELD_W - BALL_R - x) / dx : dx < -1e-9 ? (BALL_R - x) / dx : Infinity
    const ty = dy > 1e-9 ? (FIELD_H - BALL_R - y) / dy : dy < -1e-9 ? (BALL_R - y) / dy : Infinity
    const step = Math.min(tx, ty, left)
    x += dx * step
    y += dy * step
    left -= step
    if (left <= 1e-4) break
    if (tx <= ty) {
      x = dx > 0 ? FIELD_W - BALL_R : BALL_R
      dx = -dx
    }
    if (ty <= tx) {
      y = dy > 0 ? FIELD_H - BALL_R : BALL_R
      dy = -dy
    }
    bounces += 1
  }
  return {
    end: { x: clamp(x, BALL_R, FIELD_W - BALL_R), y: clamp(y, BALL_R, FIELD_H - BALL_R) },
    bounces,
  }
}

/** Один шаг шайбы по льду: при ударе о стенку направление отражается. */
function stepPuck(pos: Vec, dir: Vec, distance: number): { pos: Vec; dir: Vec } {
  let x = pos.x
  let y = pos.y
  let dx = dir.x
  let dy = dir.y
  let left = distance
  let guard = 0
  while (left > 1e-6 && guard < 60) {
    guard += 1
    const tx = dx > 1e-9 ? (FIELD_W - BALL_R - x) / dx : dx < -1e-9 ? (BALL_R - x) / dx : Infinity
    const ty = dy > 1e-9 ? (FIELD_H - BALL_R - y) / dy : dy < -1e-9 ? (BALL_R - y) / dy : Infinity
    const step = Math.min(tx, ty, left)
    x += dx * step
    y += dy * step
    left -= step
    if (left <= 1e-6) break
    if (tx <= ty) {
      x = dx > 0 ? FIELD_W - BALL_R : BALL_R
      dx = -dx
    }
    if (ty <= tx) {
      y = dy > 0 ? FIELD_H - BALL_R : BALL_R
      dy = -dy
    }
  }
  return { pos: { x, y }, dir: { x: dx, y: dy } }
}

/** Подбирает угол, при котором шайба после отскоков от стенок остановится в нужной зоне. */
function findPuckPath(
  start: Vec,
  minX: number,
  maxX: number,
  seed: number,
): { end: Vec; angle: number; distance: number } | null {
  const distances = [230, 280, 190, 310, 170, 150]
  const STEPS = 720
  const offset = Math.abs(Math.floor(seed)) % STEPS
  for (const distance of distances) {
    let fallback: { end: Vec; angle: number; distance: number; bounces: number } | null = null
    for (let i = 0; i < STEPS; i += 1) {
      const angle = (((i + offset) % STEPS) / STEPS) * Math.PI * 2
      const res = glidePath(start, angle, distance)
      if (res.bounces < 2) continue
      if (res.end.x < minX || res.end.x > maxX) continue
      if (!fallback || res.bounces > fallback.bounces) {
        fallback = { end: res.end, angle, distance, bounces: res.bounces }
      }
      if (res.bounces >= 4) break
    }
    if (fallback) {
      return { end: fallback.end, angle: fallback.angle, distance: fallback.distance }
    }
  }
  return null
}

export default function IceArenaPage({
  balance,
  currency,
  conversionFactor,
  isBetaMode,
  onCurrencyLock,
  onRefreshMe,
  onBalanceChange,
}: IceArenaPageProps) {
  const [round, setRound] = useState<PvpRoundView | null>(null)
  const [heldRound, setHeldRound] = useState<PvpRoundView | null>(null)
  const [bet, setBet] = useState(() => DEFAULT_BET_BY_CURRENCY[currency])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [howOpen, setHowOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [ball, setBall] = useState<Vec>(REST_POS)
  const [rolling, setRolling] = useState(false)
  const [settled, setSettled] = useState(false)
  const [overlayReady, setOverlayReady] = useState(false)
  const animatedRoundRef = useRef<string | null>(null)
  // Telegram SDK дёргаем один раз: объект юзера не должен меняться на каждом рендере.
  const tgUser = useMemo(() => getTelegramUser(), [])
  const myUserId = String(tgUser?.id ?? DEV_USER_ID)
  const onCurrencyLockRef = useRef(onCurrencyLock)
  onCurrencyLockRef.current = onCurrencyLock

  useEffect(() => {
    let cancelled = false
    let loading = false
    const load = async () => {
      if (loading) return
      loading = true
      try {
        const data = await pvpGetCurrent(currency, 'ice')
        if (!cancelled) setRound(data.round)
      } catch {
        // временная ошибка сети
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
      onCurrencyLockRef.current?.(false)
    }
  }, [currency])

  useEffect(() => {
    setBet(DEFAULT_BET_BY_CURRENCY[currency])
  }, [currency])

  // Завершённый раунд держим на экране дольше, чтобы успеть увидеть прокат шайбы и итог.
  useEffect(() => {
    if (!round || round.status !== 'finished') return undefined
    setHeldRound(round)
    const timer = window.setTimeout(() => setHeldRound(null), FINISHED_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [round])

  const shown = round ?? heldRound
  const activeRound = shown?.status === 'open' || shown?.status === 'spinning'
  const myParticipant = shown?.participants.find((participant) => participant.isMe) ?? null
  const participants = shown?.participants ?? []
  const total = shown?.totalStars ?? 0
  const minBet = toCurrencyAmount(MIN_BET_STARS, currency, conversionFactor)
  const maxBet = toCurrencyAmount(MAX_BET_STARS, currency, conversionFactor)
  const step = currency === 'STARS' ? 1 : currency === 'GRAMS' ? 0.001 : 0.01
  const unit = currency === 'STARS' ? '⭐' : currency === 'GRAMS' ? 'Gram' : 'USD'
  const activeCurrency = shown?.currency ?? currency
  const endsAtMs = shown?.endsAt ? Date.parse(shown.endsAt) : null
  const secondsLeft = endsAtMs ? Math.max(0, Math.ceil((endsAtMs - now) / 1000)) : null
  const winnerParticipant = shown?.status === 'finished' && shown.winnerId
    ? participants.find((participant) => participant.userId === shown.winnerId) ?? null
    : null
  const iWon = winnerParticipant !== null && winnerParticipant.isMe

  // Зоны на арене: ширина каждого сектора = доля ставки.
  const zones = useMemo(() => {
    let acc = 0
    return participants.map((participant) => {
      const share = total > 0 ? participant.stars / total : 0
      const start = acc
      acc += share
      return {
        participant,
        left: start * 100,
        width: share * 100,
        center: (start + share / 2) * 100,
      }
    })
  }, [participants, total])

  // Раунд завершён: шайба едет как хоккейная — с отскоками от стенок — и замирает в зоне победителя.
  useEffect(() => {
    if (!shown || shown.status !== 'finished' || !winnerParticipant) {
      setRolling(false)
      setSettled(false)
      setBall(REST_POS)
      return undefined
    }
    if (animatedRoundRef.current === shown.id) {
      return undefined
    }

    const totalStars = shown.totalStars
    let acc = 0
    let winnerLeft: number | null = null
    let winnerWidth = 0
    for (const participant of shown.participants) {
      const share = totalStars > 0 ? participant.stars / totalStars : 0
      if (participant.userId === winnerParticipant.userId) {
        winnerLeft = acc * 100
        winnerWidth = share * 100
        break
      }
      acc += share
    }
    if (winnerLeft === null) {
      setRolling(false)
      setSettled(false)
      setBall(REST_POS)
      return undefined
    }

    const pad = Math.min(3, Math.max(0.4, winnerWidth * 0.22))
    const minX = Math.max(BALL_R, winnerLeft + Math.min(pad, winnerWidth / 2))
    const maxX = Math.min(FIELD_W - BALL_R, winnerLeft + winnerWidth - Math.min(pad, winnerWidth / 2))
    let seed = 0
    for (let i = 0; i < shown.id.length; i += 1) {
      seed = (seed * 31 + shown.id.charCodeAt(i)) % 100000
    }
    const path = findPuckPath(REST_POS, minX, maxX, seed)

    animatedRoundRef.current = shown.id
    if (!path) {
      setRolling(false)
      setSettled(true)
      setBall({ x: winnerLeft + winnerWidth / 2, y: FIELD_H / 2 })
      return undefined
    }

    setRolling(true)
    setSettled(false)
    setBall(REST_POS)
    let pos: Vec = REST_POS
    let dir: Vec = { x: Math.cos(path.angle), y: Math.sin(path.angle) }
    let prevS = 0
    const startedAt = performance.now()
    let rafId = 0

    const tick = (nowMs: number) => {
      const p = Math.min(1, (nowMs - startedAt) / BALL_ROLL_MS)
      // Сначала шайба летит очень быстро, затем тормозит: s(p) = L * (1 - (1-p)³).
      const s = path.distance * (1 - Math.pow(1 - p, 3))
      const delta = s - prevS
      prevS = s
      const stepped = stepPuck(pos, dir, delta)
      pos = stepped.pos
      dir = stepped.dir
      setBall(pos)
      if (p < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        setBall(path.end)
        setRolling(false)
        setSettled(true)
      }
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id, shown?.status, winnerParticipant?.userId])

  // Оверлей победителя — как в ПВП: после остановки шайбы, с короткой задержкой.
  useEffect(() => {
    if (!settled || !shown || shown.status !== 'finished' || !winnerParticipant) {
      setOverlayReady(false)
      return undefined
    }
    const timer = window.setTimeout(() => setOverlayReady(true), OVERLAY_REVEAL_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [settled, shown?.id, shown?.status, winnerParticipant?.userId])

  const showError = (text: string) => {
    setError(text)
    errorFeedback()
    setTimeout(() => setError((current) => (current === text ? null : current)), 3500)
  }

  const lockCurrency = (locked: boolean) => onCurrencyLockRef.current?.(locked)

  const parseBet = (): number | null => {
    const amount = roundCurrency(bet, currency)
    if (!Number.isFinite(amount) || amount <= 0) {
      showError('Введите корректную ставку')
      return null
    }
    if (amount < minBet) {
      showError(`Минимальная ставка — ${formatCurrency(minBet, currency)}`)
      return null
    }
    if (amount > maxBet) {
      showError(`Максимальная ставка — ${formatCurrency(maxBet, currency)}`)
      return null
    }
    return amount
  }

  const join = async () => {
    if (busy) return
    tapFeedback('medium')
    if (isBetaMode) {
      showError('Отключите бета-режим для игры в «Айс Арене»')
      return
    }
    const amount = parseBet()
    if (amount === null) return
    if (balance < amount) {
      showError('Недостаточно средств для такой ставки')
      return
    }
    setBusy(true)
    setError(null)
    lockCurrency(true)
    try {
      const res = await pvpJoin(amount, currency, 'ice')
      if (res.round) setRound(res.round)
      successFeedback()
      void onRefreshMe()
    } catch (err) {
      showError(formatError(err))
    } finally {
      setBusy(false)
    }
  }

  const addBet = async () => {
    if (busy || !activeRound || !shown) return
    tapFeedback('medium')
    const amount = parseBet()
    if (amount === null) return
    if (balance < amount) {
      showError('Недостаточно средств')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await pvpAddBet(shown.id, amount)
      if (res.round) setRound(res.round)
      void onRefreshMe()
    } catch (err) {
      showError(formatError(err))
    } finally {
      setBusy(false)
    }
  }

  const leave = async () => {
    if (busy || !shown) return
    setBusy(true)
    setError(null)
    try {
      const res = await pvpLeave(shown.id)
      onBalanceChange?.(res.currency, res.newBalance)
      setRound(null)
      setHeldRound(null)
      lockCurrency(false)
      void onRefreshMe()
    } catch (err) {
      showError(formatError(err))
    } finally {
      setBusy(false)
    }
  }

  // Моя выплата в раунде: своя ставка + 95% от ставок проигравших — как в ПВП.
  const myPayout = (() => {
    if (!shown || shown.status !== 'finished' || !myParticipant || !shown.winnerId) return 0
    if (shown.winnerId !== myParticipant.userId) return 0
    const loserPool = Math.max(0, shown.totalStars - myParticipant.stars)
    const rake = shown.rakeStars > 0 ? shown.rakeStars : Math.round(loserPool * RAKE_RATE)
    return myParticipant.stars + loserPool - rake
  })()

  const resultText = (() => {
    if (!shown || shown.status !== 'finished' || rolling) return null
    if (!winnerParticipant) return 'Раунд отменён — ставки возвращены.'
    if (iWon) {
      const payout = total - (shown.rakeStars ?? 0)
      return `Победа! Шарик в твоей зоне: +${formatCurrency(payout, shown.currency)}`
    }
    return `Шарик остановился в зоне ${nameOf(winnerParticipant)}. В следующий раз повезёт!`
  })()

  const slides: HowToPlaySlide[] = [
    {
      title: 'Зоны',
      text: 'Игроки скидываются в банк. Чем больше твоя ставка, тем шире твоя зона на арене и выше шанс победы.',
      art: (
        <div className="flex h-6 w-44 overflow-hidden rounded-full">
          <span className="w-1/4 bg-violet-500" />
          <span className="w-1/2 bg-sky-400" />
          <span className="w-1/4 bg-pink-500" />
        </div>
      ),
    },
    {
      title: 'Шарик',
      text: 'Пока идёт сбор, шайба лежит в центре. После старта она скользит по льду, отскакивает от стенок и останавливается в зоне победителя.',
      art: (
        <div className="relative flex h-12 w-36 items-center justify-center">
          <span className="h-1 w-28 rounded-full bg-gradient-to-r from-transparent via-sky-300/60 to-sky-200" />
          <span className="ice-ball absolute left-1/2 h-9 w-9 -translate-x-1/2 rounded-full">
            <span className="ice-ball__core" />
          </span>
        </div>
      ),
    },
    {
      title: 'Выплата',
      text: 'Победитель забирает весь банк минус комиссия 5%. Если ты один — раунд не стартует, ставку можно забрать.',
      art: <GameSymbol id="trophy" size={52} />,
    },
  ]

  return (
    <section className="gr-card-enter relative isolate overflow-hidden rounded-[26px] border border-sky-300/20 bg-[radial-gradient(ellipse_at_50%_26%,rgba(56,189,248,.22),transparent_65%),linear-gradient(160deg,#0c1420,#0a0c12_65%,#0b1522)] p-4 shadow-[0_16px_44px_rgba(0,0,0,.45)]">
      <span aria-hidden="true" className="pointer-events-none absolute left-[12%] top-[18%] text-xs text-sky-300/20">❄</span>
      <span aria-hidden="true" className="pointer-events-none absolute right-[14%] top-[42%] text-sm text-sky-300/20">❄</span>
      <span aria-hidden="true" className="pointer-events-none absolute bottom-[26%] left-[8%] text-sm text-sky-300/15">❄</span>

      <header className="relative mb-3 flex items-center justify-between gap-2">
        <h2 className="m-0 flex items-center gap-1.5 text-lg font-extrabold text-white">
          <Snowflake size={18} className="text-sky-300" /> Айс Арена
        </h2>
        <button
          type="button"
          onClick={() => setHowOpen(true)}
          className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-extrabold text-gray-200"
        >
          <HelpCircle size={13} /> Как играть?
        </button>
      </header>

      <div className="relative mb-4 rounded-2xl border border-white/[0.08] bg-black/25 p-3">
        <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-gray-400">
          <span>
            Банк: <span className={`font-extrabold ${currencyColorClass(activeCurrency)}`}>{formatCurrency(total, activeCurrency)}</span>
          </span>
          {shown?.status === 'open' && secondsLeft !== null && participants.length >= 2 ? (
            <span className="text-sky-200">⏱ {secondsLeft} c</span>
          ) : shown?.status === 'open' && participants.length < 2 ? (
            <span className="text-gray-500">Ждём ещё игроков…</span>
          ) : shown?.status === 'finished' ? (
            <span className="text-sky-200">{rolling ? 'Шайба скользит…' : settled ? 'Шайба остановилась' : 'Раунд завершён'}</span>
          ) : null}
        </div>

        <div className="relative h-28 w-full overflow-hidden rounded-2xl border border-sky-200/20 bg-[radial-gradient(ellipse_at_50%_50%,rgba(56,189,248,.16),rgba(10,16,28,.85))]">
          {/* В конце игры камера приближается к шайбе — видно, куда именно попал крестик. */}
          <div
            className={`absolute inset-0 transition-transform duration-[900ms] ease-out ${settled ? 'ice-arena-zoomed' : ''}`}
            style={{
              transform: settled ? 'scale(1.55)' : 'scale(1)',
              transformOrigin: `${ball.x}% ${(ball.y / FIELD_H) * 100}%`,
            }}
          >
            {zones.length === 0 ? (
              <div className="pointer-events-none flex h-full items-start justify-center pt-3 text-[11px] font-bold text-sky-100/55">
                Сделай ставку — твоя зона появится здесь
              </div>
            ) : (
              /* Косые зоны без пустых углов: слой шире арены на 8% с каждой стороны. */
              <div className="absolute inset-y-0 -left-[8%] -right-[8%] -skew-x-12">
                {zones.map((zone) => {
                  const isWinnerZone = settled && winnerParticipant?.userId === zone.participant.userId
                  return (
                    <div
                      key={zone.participant.userId}
                      className={`absolute bottom-0 top-0 flex items-end justify-center overflow-hidden border-r border-black/40 pb-1 text-[9px] font-extrabold text-white/90 ${
                        zone.participant.isMe ? 'ring-1 ring-inset ring-white/40' : ''
                      } ${isWinnerZone ? 'ice-zone--winner' : ''}`}
                      style={{
                        left: `${((zone.left + 8) / 116) * 100}%`,
                        width: `${(Math.max(zone.width, 2) / 116) * 100}%`,
                        background: `hsl(${hueOf(zone.participant.userId)} 70% 42% / 0.85)`,
                      }}
                      title={nameOf(zone.participant)}
                    >
                      {zone.width >= 14 ? (
                        <span className="inline-block skew-x-12">{nameOf(zone.participant)}</span>
                      ) : (
                        ''
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {/* Шайба движется только после завершения раунда: скользит и отражается от стенок. */}
            <div
              className={`ice-ball absolute z-10 h-7 w-7 rounded-full ${settled ? 'ice-ball--settled' : ''}`}
              style={{
                left: `${ball.x}%`,
                top: `${(ball.y / FIELD_H) * 100}%`,
                transform: 'translate(-50%, -50%)',
              }}
              aria-hidden="true"
            >
              <span className="ice-ball__core" />
              <span className="ice-ball__trail" style={{ opacity: rolling ? 0.9 : 0 }} />
              <span className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                <Plus size={12} strokeWidth={3.2} className="text-white drop-shadow-[0_0_2px_rgba(0,0,0,0.95)]" />
              </span>
            </div>
          </div>
        </div>

        {!rolling && participants.length > 0 && !myParticipant && shown?.status === 'open' && (
          <p className="mb-0 mt-2 text-center text-[11px] font-bold text-gray-400">
            Игроков в раунде: {participants.length}
          </p>
        )}
      </div>

      {participants.length > 0 && (
        <ul className="relative mb-3 m-0 flex list-none flex-col gap-1.5 p-0">
          {participants.map((participant) => (
            <li
              key={participant.userId}
              className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-1.5 text-[11px] font-bold"
            >
              <span className="flex min-w-0 items-center gap-1.5 text-gray-200">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: `hsl(${hueOf(participant.userId)} 70% 55%)` }}
                />
                <span className="truncate">{nameOf(participant)}</span>
              </span>
              <span className="shrink-0 text-gray-300">
                {formatCurrency(participant.stars, activeCurrency)} ·{' '}
                <span className="text-sky-200">{total > 0 ? ((participant.stars / total) * 100).toFixed(1) : '0.0'}%</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {resultText && (
        <p
          className={`relative mb-3 mt-0 rounded-xl px-3 py-2 text-center text-xs font-extrabold ${
            iWon
              ? 'border border-emerald-300/30 bg-emerald-400/10 text-emerald-200'
              : 'border border-sky-300/25 bg-sky-500/10 text-sky-100'
          }`}
          aria-live="polite"
        >
          {resultText}
        </p>
      )}

      {error && (
        <p className="relative mb-3 mt-0 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-center text-xs font-bold text-rose-200" aria-live="assertive">
          {error}
        </p>
      )}

      {myParticipant && activeRound ? (
        <div className="relative flex flex-col gap-2">
          <BetSlider
            value={bet}
            onChange={setBet}
            balance={balance}
            max={maxBet}
            min={minBet}
            step={step}
            unit={unit}
            disabled={busy || !activeRound}
            label="Докинуть"
          />
          <button
            type="button"
            disabled={busy || !activeRound || isBetaMode}
            onClick={() => void addBet()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-sky-500 to-cyan-400 px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(56,189,248,.22)] transition active:scale-[.98] disabled:opacity-60"
          >
            <Plus size={16} /> Докинуть ставку
          </button>
          {shown?.status === 'open' && participants.length === 1 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void leave()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-extrabold text-gray-200 transition active:scale-[.98] disabled:opacity-60"
            >
              <LogOut size={14} /> Забрать ставку и выйти
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="relative mb-3">
            <BetSlider
              value={bet}
              onChange={setBet}
              balance={balance}
              max={maxBet}
              min={minBet}
              step={step}
              unit={unit}
              disabled={busy || isBetaMode}
            />
          </div>
          <button
            type="button"
            disabled={busy || isBetaMode}
            onClick={() => void join()}
            className="relative flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-sky-500 to-cyan-400 px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_24px_rgba(56,189,248,.22)] transition active:scale-[.98] disabled:opacity-60"
          >
            {busy ? 'Отправляем…' : `Войти в игру · ${formatCurrency(bet, currency)}`}
          </button>
        </>
      )}

      <p className="relative mb-0 mt-3 text-center text-[10px] leading-relaxed text-gray-500">
        Победитель забирает банк минус 5% комиссии. Раунд стартует, когда игроков двое и больше.
        {isBetaMode ? ' Бета-режим: игра недоступна.' : ''}
      </p>

      {/* Полноэкранный оверлей победителя: кто победил и сколько получил. */}
      {settled && overlayReady && shown && shown.status === 'finished' && winnerParticipant && (
        <WinnerOverlay
          winner={{
            userId: winnerParticipant.userId,
            username: winnerParticipant.username ?? 'Игрок',
            stars: winnerParticipant.stars,
            isBot: winnerParticipant.isBot,
          }}
          totalStars={shown.totalStars}
          myUserId={myUserId}
          myPayout={myPayout}
          myBet={myParticipant?.stars ?? 0}
          currency={shown.currency}
          onClose={() => setOverlayReady(false)}
        />
      )}

      <HowToPlay open={howOpen} slides={slides} onClose={() => setHowOpen(false)} />
    </section>
  )
}
