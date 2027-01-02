import { useEffect, useState } from 'react'
import { Gift, KeyRound, Lock, Wallet } from 'lucide-react'
import { checkPromoCode, openPromoCase } from '../api/client'
import type { CaseItem, DailyBonusPrize, GameCurrency, MeResponse, PromoOpenResponse } from '../api/types'
import { tapFeedback } from '../telegram'
import { FALLBACK_PRIZE_IMAGE, getBestPrize, prizeImage } from '../utils/assets'
import type { BonusState } from './GamesPage'
import { DEPOSIT_BONUS_CASE } from '../data/cases'
import DailyBonusModal from '../components/DailyBonusModal'
import { currencyColorClass, formatCurrency, toCurrencyAmount } from '../utils/gameCurrency'

/** Сколько кейсов открывать за один клик. */
export type OpenCount = 1 | 2 | 5

export const OPEN_COUNTS: OpenCount[] = [1, 2, 5]

function formatLeft(ms: number): string {
  if (ms <= 0) {
    return 'уже доступен'
  }
  const totalSec = Math.floor(ms / 1000)
  const hours = Math.floor(totalSec / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

/** Тикающий таймер до времени `target` (для карточки недоступного кейса). */
function useCountdown(target: string | null, active: boolean): string | null {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active || !target) {
      return
    }
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [active, target])

  if (!target) {
    return null
  }
  return formatLeft(Date.parse(target) - now)
}

export interface CasesPageProps {
  cases: CaseItem[]
  loading: boolean
  onOpenCase: (caseItem: CaseItem) => void
  connected: boolean
  walletLabel: string | null
  connectionRestored: boolean
  onConnect: () => void
  /** Бонусные кейсы: ежедневный и за депозит от 200 ⭐. */
  bonus: BonusState
  onOpenFreeCase: () => void
  onClaimDepositBonus: () => void
  onPromoOpened: (result: PromoOpenResponse) => void
  me: MeResponse | null
  gameCurrency: GameCurrency
  conversionFactor: number
}

/** Вкладка «Кейсы»: сетка кейсов и подключение TON-кошелька. */
export default function CasesPage({
  cases,
  loading,
  onOpenCase,
  connected,
  walletLabel,
  connectionRestored,
  onConnect,
  bonus,
  onOpenFreeCase,
  onClaimDepositBonus,
  onPromoOpened,
  me,
  gameCurrency,
  conversionFactor,
}: CasesPageProps) {
  const [promoCode, setPromoCode] = useState('')
  const [isPromoValid, setIsPromoValid] = useState(false)
  const [promoError, setPromoError] = useState<string | null>(null)
  const [promoBusy, setPromoBusy] = useState(false)
  const [promoPrize, setPromoPrize] = useState<DailyBonusPrize | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (!cases.some((item) => item.availableUntil)) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [cases])

  const displayCases = cases
    .filter((item) => !item.availableUntil || Date.parse(item.availableUntil) > now)
    .map((item) => ({
      ...item,
      price: toCurrencyAmount(item.price, gameCurrency, conversionFactor),
      prizes: item.prizes.map((prize) => ({
        ...prize,
        price: toCurrencyAmount(prize.price, gameCurrency, conversionFactor),
      })),
    }))
  const hottestPrice = displayCases.reduce((max, item) => Math.max(max, item.price), 0)
  const countdown = useCountdown(bonus.dailyAvailableAt, !bonus.dailyAvailable)
  const isBonusAvailable = me?.hasClaimedDepositBonus === false

  console.log('Флаг депозитного бонуса:', me?.hasClaimedDepositBonus)

  const handleCheckPromo = async () => {
    const code = promoCode.trim()
    if (!code || promoBusy) return
    setPromoBusy(true)
    setPromoError(null)
    try {
      const result = await checkPromoCode(code)
      setIsPromoValid(result.valid)
      if (!result.valid) setPromoError(result.error ?? 'Код не найден или исчерпан')
    } catch (error) {
      setIsPromoValid(false)
      setPromoError(error instanceof Error ? error.message : 'Не удалось проверить код')
    } finally {
      setPromoBusy(false)
    }
  }

  const handleOpenPromo = async () => {
    if (!isPromoValid || promoBusy) return
    setPromoBusy(true)
    setPromoError(null)
    try {
      const result = await openPromoCase(promoCode.trim())
      onPromoOpened(result)
      setPromoPrize(result.prize)
      tapFeedback('medium')
    } catch (error) {
      setIsPromoValid(false)
      setPromoError(error instanceof Error ? error.message : 'Не удалось открыть промокод-кейс')
    } finally {
      setPromoBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="glass-card flex w-full items-center justify-center gap-2 py-3 text-sm font-bold text-white transition hover:border-[#8A2BE2]/50 hover:bg-white/[0.08]"
        onClick={onConnect}
      >
        <Wallet size={16} className={connected ? 'text-[#FFD700]' : 'text-[#8A2BE2]'} />
        {connected ? `Кошелёк: ${walletLabel ?? ''}` : 'Подключить кошелёк'}
      </button>

      <section className="flex flex-col gap-4">
        {loading && cases.length === 0 ? (
          <div className="py-16 text-center font-bold text-gray-400">Загрузка кейсов...</div>
        ) : (
          <>
            {/* Бесплатные кейсы (широкая фиолетовая карточка с 3D-артом и анимацией) */}
            <div className="gr-card-enter flex flex-col gap-2">
              <h2 className="m-0 text-[18px] font-black tracking-tight text-white">Бесплатные кейсы</h2>
              <article
                role="button"
                tabIndex={0}
                aria-disabled={false}
                onClick={() => {
                  tapFeedback('light')
                  onOpenFreeCase()
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    tapFeedback('light')
                    onOpenFreeCase()
                  }
                }}
                className="gr-card-sheen group relative flex cursor-pointer items-center justify-between gap-4 overflow-hidden rounded-[22px] border border-fuchsia-300/35 px-5 py-6 shadow-[0_14px_34px_rgba(124,26,184,0.34)] transition hover:brightness-110 active:scale-[0.985]"
              >
                <img
                  src="/ui/card-cases.jpg"
                  alt=""
                  aria-hidden="true"
                  className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#1a0926]/92 via-[#2b0f42]/65 to-transparent" />
                <div className="relative flex flex-col items-start gap-1.5 text-left">
                  <span className="gr-badge-pulse rounded-full bg-white px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#1f0d2e] shadow">
                    {bonus.dailyAvailable ? 'ДОСТУПЕН' : (countdown ?? 'ЗАВТРА')}
                  </span>
                  <span className="text-[22px] font-black leading-tight text-white drop-shadow">
                    Ежедневный кейс
                  </span>
                  <span className="text-[11px] font-bold text-purple-100/80">
                    {bonus.dailyAvailable ? 'Подписка + шеринг' : 'Откроется после таймера'}
                  </span>
                </div>
                <span className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-black/35 text-amber-300 backdrop-blur-md">
                  <Gift size={24} />
                </span>
              </article>
            </div>

            {/* Бонусные кейсы */}
            <div className="flex flex-col gap-2">
              <h2 className="m-0 text-[18px] font-black tracking-tight text-white">Бонусные кейсы</h2>
              <div className="grid grid-cols-2 gap-2.5">
                {me?.depositBonusOpened !== true && (
                  <article
                    role="button"
                    tabIndex={isBonusAvailable ? 0 : -1}
                    aria-disabled={!isBonusAvailable}
                    onClick={() => {
                      if (!isBonusAvailable) return
                      tapFeedback('light')
                      onClaimDepositBonus()
                    }}
                    onKeyDown={(event) => {
                      if (!isBonusAvailable || (event.key !== 'Enter' && event.key !== ' ')) return
                      event.preventDefault()
                      tapFeedback('light')
                      onClaimDepositBonus()
                    }}
                    className={`gr-purple-case group relative flex flex-col items-center justify-between gap-2 overflow-hidden rounded-[20px] p-3.5 text-center transition ${
                      !isBonusAvailable
                        ? 'cursor-not-allowed opacity-70'
                        : 'cursor-pointer shadow-[0_10px_28px_rgba(168,85,247,0.3)] hover:scale-[1.02] active:scale-[0.98]'
                    }`}
                  >
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-300">
                      {isBonusAvailable ? 'BONUS' : 'ДЕПОЗИТ 200 ⭐'}
                    </span>
                    <div className="relative flex h-16 w-16 items-center justify-center">
                      <span className="text-[46px] leading-none drop-shadow-[0_6px_14px_rgba(0,0,0,0.5)] transition-transform duration-300 group-hover:scale-110" aria-hidden="true">
                        {DEPOSIT_BONUS_CASE.emoji}
                      </span>
                      {!isBonusAvailable && (
                        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 ring-1 ring-white/15">
                          <Lock size={12} className="text-gray-200" />
                        </span>
                      )}
                    </div>
                    <h3 className="m-0 text-[11px] font-black uppercase tracking-wide text-white">
                      {isBonusAvailable ? 'ЗАБРАТЬ БОНУС' : 'ДЕПОЗИТ 200 ⭐'}
                    </h3>
                  </article>
                )}

                <article className="gr-purple-case relative flex flex-col items-center justify-between gap-2 overflow-hidden rounded-[20px] p-3.5 text-center">
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-violet-200">
                    ПРОМОКОД
                  </span>
                  <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/20">
                    <KeyRound size={26} className="text-violet-200" />
                  </div>
                  <form
                    className="flex w-full flex-col gap-1.5"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (isPromoValid) void handleOpenPromo()
                      else void handleCheckPromo()
                    }}
                  >
                    <input
                      value={promoCode}
                      onChange={(event) => {
                        setPromoCode(event.target.value)
                        setIsPromoValid(false)
                        setPromoError(null)
                      }}
                      placeholder="Код..."
                      aria-label="Промокод"
                      autoCapitalize="characters"
                      maxLength={64}
                      className="w-full rounded-xl border border-white/15 bg-black/40 px-2 py-1.5 text-center text-xs font-bold uppercase text-white outline-none placeholder:normal-case placeholder:text-purple-200/50 focus:border-purple-300"
                    />
                    {isPromoValid ? (
                      <button
                        type="submit"
                        disabled={promoBusy}
                        className="w-full rounded-xl bg-white py-1.5 text-[11px] font-black uppercase text-[#1c0c2b] transition hover:brightness-95 disabled:opacity-50"
                      >
                        {promoBusy ? 'Открываем…' : 'Открыть'}
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!promoCode.trim() || promoBusy}
                        className="w-full rounded-xl bg-white/15 py-1.5 text-[11px] font-extrabold text-white transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {promoBusy ? '…' : 'Проверить'}
                      </button>
                    )}
                  </form>
                  {promoError && <p className="m-0 text-[10px] font-semibold text-rose-200">{promoError}</p>}
                </article>
              </div>
            </div>

            {/* Основные кейсы */}
            <div className="flex flex-col gap-2">
              <h2 className="m-0 text-[18px] font-black tracking-tight text-white">Кейсы</h2>
              <div className="grid grid-cols-2 gap-3">

            {displayCases.map((caseItem) => {
              const isHot = caseItem.price === hottestPrice && hottestPrice > 0
              const isNew = caseItem.id === 'case-neon'
              const isWinter = caseItem.id === 'case-winter-2026'
              const bestPrize = getBestPrize(caseItem.prizes)
              const bestPrizeImg = bestPrize
                ? prizeImage(bestPrize.name, bestPrize.emoji, bestPrize.type)
                : FALLBACK_PRIZE_IMAGE

              return (
                <article
                  key={caseItem.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    tapFeedback('light')
                    onOpenCase(caseItem)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      tapFeedback('light')
                      onOpenCase(caseItem)
                    }
                  }}
                  className={`gr-purple-case group relative flex cursor-pointer flex-col items-center gap-2 overflow-hidden rounded-[20px] p-3.5 text-center transition hover:scale-[1.02] active:scale-[0.98] ${
                    isWinter
                      ? 'border-sky-300/45 shadow-[0_0_24px_rgba(125,211,252,0.16)]'
                      : isHot ? 'border-[#FFD700]/45 shadow-[0_0_24px_rgba(255,215,0,0.16)]' : ''
                  }`}
                >
                  {isNew && (
                    <span className="absolute left-2 top-2 z-10 rounded-full border border-sky-400/40 bg-sky-400/15 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-300 shadow-[0_0_14px_rgba(56,189,248,0.2)]">
                      Новинка
                    </span>
                  )}
                  {isWinter && (
                    <span className="absolute left-2 top-2 z-10 rounded-full border border-sky-300/35 bg-sky-400/15 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
                      До 1 января
                    </span>
                  )}
                  {isWinter && (
                    <span className="absolute right-2 top-2 z-10 rounded-full border border-sky-300/45 bg-sky-400/20 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-100">
                      -50%
                    </span>
                  )}
                  <div className="relative mt-1 flex h-24 w-24 items-center justify-center">
                    <img
                      src={bestPrizeImg}
                      alt={bestPrize?.name ?? caseItem.name}
                      referrerPolicy="no-referrer"
                      className="h-24 w-24 object-contain transition-transform duration-300 group-hover:scale-105"
                      style={{
                        filter: 'drop-shadow(0 0 20px rgba(138, 43, 226, 0.6))',
                      }}
                      onError={(e) => {
                        const img = e.currentTarget
                        if (img.dataset.fallback !== '1') {
                          img.dataset.fallback = '1'
                          img.src = FALLBACK_PRIZE_IMAGE
                        }
                      }}
                    />
                  </div>

                  <h3 className="m-0 text-[15px] font-extrabold text-white">{caseItem.name}</h3>

                  <div className={`flex items-center gap-1 text-sm font-extrabold ${currencyColorClass(gameCurrency)} ${isWinter ? 'flex-col' : ''}`}>
                    {isWinter && (
                      <span className="text-[10px] font-bold text-gray-500 line-through">
                        {formatCurrency(toCurrencyAmount(300, gameCurrency, conversionFactor), gameCurrency)}
                      </span>
                    )}
                    <span>{formatCurrency(caseItem.price, gameCurrency)}</span>
                  </div>

                  <div className="mt-1 flex w-full items-center justify-center rounded-xl border border-white/10 bg-white/5 py-1.5 text-xs font-bold text-gray-300 transition group-hover:border-[#FFD700]/50 group-hover:text-white">
                    Содержимое
                  </div>
                </article>
              )
            })}
              </div>
            </div>
          </>
        )}
      </section>

      <footer className="mt-2 flex items-center justify-center gap-2 text-xs text-gray-400">
        <span
          className={`h-2 w-2 rounded-full ${
            connected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-gray-500'
          }`}
        />
        {!connectionRestored
          ? 'Проверяем кошелёк…'
          : connected
            ? 'TON-кошелёк активен'
            : 'Кошелёк не подключён'}
      </footer>

      {promoPrize && (
        <DailyBonusModal
          winningPrize={promoPrize}
          source="promo"
          onClose={() => setPromoPrize(null)}
        />
      )}
    </>
  )
}
