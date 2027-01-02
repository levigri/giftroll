import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  FlaskConical,
  HelpCircle,
  Minus,
  Plus,
  Repeat2,
  RotateCw,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react'
import type { GameCurrency, SlotStateView, SlotSymbolView } from '../api/types'
import { ApiError, slotsGetState, slotsSpin } from '../api/client'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'
import { formatCurrency, roundCurrency, toCurrencyAmount } from '../utils/gameCurrency'
import { prizeImage } from '../utils/assets'
import HowToPlay, { type HowToPlaySlide } from '../components/HowToPlay'
import CurrencyIcon from '../components/CurrencyIcon'
import GameSymbol from '../components/GameSymbol'
import { SnowCap } from '../components/SnowCap'

const MIN_BET_STARS = 10
const MAX_BET_STARS = 25_000
const DEFAULT_BET_BY_CURRENCY: Record<GameCurrency, number> = {
  STARS: 100,
  GRAMS: 1,
  CRYPTO: 1,
}

const STEP_DELAY_MS = 620
const AUTO_SPIN_DELAY_MS = 950
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type SlotThemeId = 'crystal' | 'olymp' | 'gifts'

interface SlotThemeConfig {
  id: SlotThemeId
  title: string
  subtitle: string
  badge: string
  cover: string
  bgGlow: string
  borderClass: string
  cellBg: string
  gifts: string[]
}

const SLOT_THEMES: SlotThemeConfig[] = [
  {
    id: 'crystal',
    title: 'CRYSTAL',
    subtitle: 'Лёд и алмазы · до ×5000',
    badge: '×6',
    cover: '/ui/card-slots.jpg',
    bgGlow: 'radial-gradient(ellipse at 50% 24%, rgba(56,189,248,0.28), rgba(11,14,24,0.96) 68%, #090b12 100%)',
    borderClass: 'border-sky-300/35',
    cellBg: 'from-[#1a2232] to-[#111622]',
    gifts: [
      'CrystalBall',
      'SnowGlobe',
      'SnowMittens',
      'WinterWreath',
      'PerfumeBottle',
      'StarNotepad',
      'MagicPotion',
      'DurovsCap',
    ],
  },
  {
    id: 'olymp',
    title: 'OLYMP',
    subtitle: 'Молнии и реликвии · до ×5000',
    badge: '×2',
    cover: '/ui/slot-olymp.jpg',
    bgGlow: 'radial-gradient(ellipse at 50% 22%, rgba(180,125,40,0.34), rgba(20,16,12,0.97) 66%, #0b0a09 100%)',
    borderClass: 'border-amber-300/40',
    cellBg: 'from-[#222026] to-[#141318]',
    gifts: [
      'AstralShard',
      'SignetRing',
      'ElectricSkull',
      'IonicDryer',
      'PreciousPeach',
      'DiamondRing',
      'BDayCandle',
      'LootBag',
    ],
  },
  {
    id: 'gifts',
    title: 'GIFTS',
    subtitle: 'Сладости и подарки · до ×5000',
    badge: '×32',
    cover: '/ui/card-cases.jpg',
    bgGlow: 'radial-gradient(ellipse at 50% 24%, rgba(232,68,145,0.28), rgba(22,11,22,0.97) 68%, #0c080d 100%)',
    borderClass: 'border-fuchsia-300/35',
    cellBg: 'from-[#281b2a] to-[#171019]',
    gifts: [
      'HomemadeCake',
      'CandyCane',
      'Lollipop',
      'JellyBunny',
      'BerryBox',
      'SpicedWine',
      'PartySparkler',
      'ToyBear',
    ],
  },
]

const THEME_BY_ID: Record<SlotThemeId, SlotThemeConfig> = {
  crystal: SLOT_THEMES[0],
  olymp: SLOT_THEMES[1],
  gifts: SLOT_THEMES[2],
}

export interface SlotsPageProps {
  balance: number
  currency: GameCurrency
  conversionFactor: number
  isBetaMode?: boolean
  onRefreshMe: () => Promise<void> | void
  onBalanceChange?: (newBalance: number) => void
  onCurrencyChange?: (currency: GameCurrency) => void
  onCurrencyLockChange?: (locked: boolean) => void
  onOpenDeposit?: () => void
}

function formatError(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Не удалось выполнить действие'
}

function giftForSymbol(code: string, symbolOrder: string[], theme: SlotThemeConfig): string {
  const index = symbolOrder.indexOf(code)
  if (index >= 0) {
    return theme.gifts[index % theme.gifts.length]
  }
  let hash = 0
  for (let i = 0; i < code.length; i += 1) hash = (hash * 31 + code.charCodeAt(i)) >>> 0
  return theme.gifts[hash % theme.gifts.length]
}

function SlotGiftIcon({
  code,
  symbolOrder,
  theme,
  size = 38,
}: {
  code: string
  symbolOrder: string[]
  theme: SlotThemeConfig
  size?: number
}) {
  const [failed, setFailed] = useState(false)
  const giftName = giftForSymbol(code, symbolOrder, theme)

  useEffect(() => {
    setFailed(false)
  }, [giftName])

  if (failed) {
    return <GameSymbol id={code} size={size} />
  }

  return (
    <img
      src={prizeImage(giftName, null, 'NFT')}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="pointer-events-none select-none object-contain drop-shadow-[0_3px_8px_rgba(0,0,0,0.55)]"
      style={{ width: size, height: size }}
    />
  )
}

export default function SlotsPage({
  balance,
  currency,
  conversionFactor,
  isBetaMode = false,
  onRefreshMe,
  onBalanceChange,
  onCurrencyChange,
  onCurrencyLockChange,
  onOpenDeposit,
}: SlotsPageProps) {
  const [selectedTheme, setSelectedTheme] = useState<SlotThemeId | null>(null)
  const [state, setState] = useState<SlotStateView | null>(null)
  const [betDraft, setBetDraft] = useState(() => String(DEFAULT_BET_BY_CURRENCY[currency]))
  const [grid, setGrid] = useState<string[]>([])
  const [winningCells, setWinningCells] = useState<Set<number>>(new Set())
  const [dropCells, setDropCells] = useState<Set<number>>(new Set())
  const [lastWinAmount, setLastWinAmount] = useState(0)
  const [winFlash, setWinFlash] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number; currency: GameCurrency } | null>(null)
  const [topWin, setTopWin] = useState<{ amount: number; multiplier: number; currency: GameCurrency } | null>(null)
  const [autoSpin, setAutoSpin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [isSpinningReels, setIsSpinningReels] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [freeSpinsLeft, setFreeSpinsLeft] = useState(0)
  const [freeSpinMultiplier, setFreeSpinMultiplier] = useState(0)
  const [howOpen, setHowOpen] = useState(false)

  const onCurrencyLockChangeRef = useRef(onCurrencyLockChange)
  onCurrencyLockChangeRef.current = onCurrencyLockChange
  const autoSpinRef = useRef(autoSpin)
  autoSpinRef.current = autoSpin

  const symbolMap = useMemo(() => {
    const map = new Map<string, SlotSymbolView>()
    for (const symbol of state?.symbols ?? []) map.set(symbol.id, symbol)
    return map
  }, [state])

  const symbolOrder = useMemo(() => (state?.symbols ?? []).map((s) => s.id), [state])
  const cols = state?.cols ?? 4
  const rows = state?.rows ?? 6
  const cellsCount = cols * rows

  const randomPreviewGrid = (symbols: SlotSymbolView[]): string[] => {
    const ids = symbols.map((symbol) => symbol.id)
    const pool = ids.length > 0 ? ids : ['bear', 'hat', 'diamond', 'fire', 'gift', 'star']
    return Array.from({ length: 24 }, () => pool[Math.floor(Math.random() * pool.length)])
  }

  useEffect(() => {
    let cancelled = false
    void slotsGetState()
      .then((next) => {
        if (cancelled) return
        setState(next)
        setFreeSpinsLeft(next.freeSpinsLeft)
        setFreeSpinMultiplier(next.freeSpinMultiplier)
        setGrid(randomPreviewGrid(next.symbols).slice(0, next.cols * next.rows))
        if (next.freeSpinsLeft > 0 && next.freeSpinCurrency !== currency) {
          onCurrencyChange?.(next.freeSpinCurrency)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      onCurrencyLockChangeRef.current?.(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    setBetDraft(String(DEFAULT_BET_BY_CURRENCY[currency]))
  }, [currency])

  const minBet = toCurrencyAmount(MIN_BET_STARS, currency, conversionFactor)
  const maxBet = toCurrencyAmount(MAX_BET_STARS, currency, conversionFactor)
  const step = currency === 'STARS' ? 10 : currency === 'GRAMS' ? 0.1 : 0.5
  const isFree = freeSpinsLeft > 0
  const parsedBet = Number(betDraft)
  const insufficientFunds = !isFree && !isBetaMode && Number.isFinite(parsedBet) && parsedBet > balance

  const showError = useCallback((text: string) => {
    setError(text)
    errorFeedback()
    setTimeout(() => setError((current) => (current === text ? null : current)), 3500)
  }, [])

  const setBetValue = (raw: number) => {
    if (busy || isFree) return
    tapFeedback('light')
    const clamped = Math.max(minBet, Math.min(maxBet, raw))
    setBetDraft(String(roundCurrency(clamped, currency)))
  }

  const changedCells = (prev: string[], next: string[], exclude?: Set<number>): Set<number> => {
    const changed = new Set<number>()
    next.forEach((code, index) => {
      if (code !== (prev[index] ?? '') && !(exclude?.has(index) ?? false)) changed.add(index)
    })
    return changed
  }

  const spin = useCallback(async (): Promise<boolean> => {
    if (busy) return false
    tapFeedback('medium')
    const bet = Number(betDraft)
    if (!isFree) {
      if (!Number.isFinite(bet) || bet <= 0) {
        showError('Введите корректную ставку')
        return false
      }
      if (bet < minBet) {
        showError(`Минимальная ставка — ${formatCurrency(minBet, currency)}`)
        return false
      }
      if (bet > maxBet) {
        showError(`Максимальная ставка — ${formatCurrency(maxBet, currency)}`)
        return false
      }
      if (!isBetaMode && balance < bet) {
        showError('Недостаточно средств для такой ставки')
        return false
      }
    }

    setBusy(true)
    setIsSpinningReels(true)
    setError(null)
    setMessage(null)
    setLastWinAmount(0)
    setWinningCells(new Set())
    onCurrencyLockChangeRef.current?.(true)

    // Живой прокрут барабанов: быстро меняем иконки, пока ждём ответ сервера.
    const pool = symbolOrder.length > 0 ? symbolOrder : ['bear', 'hat', 'diamond', 'fire', 'gift', 'star']
    const reelTimer = window.setInterval(() => {
      setGrid(Array.from({ length: cellsCount }, () => pool[Math.floor(Math.random() * pool.length)]))
    }, 80)

    try {
      const [result] = await Promise.all([slotsSpin(isFree ? 0 : bet, currency), sleep(760)])
      window.clearInterval(reelTimer)
      setIsSpinningReels(false)

      let prevGrid = grid.length === cellsCount ? grid : result.steps[0]?.grid ?? result.finalGrid
      for (const stepItem of result.steps) {
        const winning = new Set(stepItem.winningCells)
        setDropCells(changedCells(prevGrid, stepItem.grid, winning))
        setGrid(stepItem.grid)
        setWinningCells(winning)
        prevGrid = stepItem.grid
        await sleep(STEP_DELAY_MS)
      }
      setDropCells(changedCells(prevGrid, result.finalGrid))
      setGrid(result.finalGrid)
      setWinningCells(new Set())
      setFreeSpinsLeft(result.freeSpinsLeft)
      setFreeSpinMultiplier(result.freeSpinMultiplier)
      onBalanceChange?.(result.newBalance)

      if (result.payout > 0) {
        setLastWinAmount(result.payout)
        setWinFlash(true)
        setTimeout(() => setWinFlash(false), 1600)
        successFeedback()
        setTopWin((prev) =>
          !prev || result.totalMultiplier > prev.multiplier
            ? { amount: result.payout, multiplier: result.totalMultiplier, currency: result.currency }
            : prev,
        )
        if (result.totalMultiplier >= 20) {
          setBigWin({ amount: result.payout, multiplier: result.totalMultiplier, currency: result.currency })
          setTimeout(() => setBigWin(null), 2600)
        }
        const parts = [`Выигрыш ${formatCurrency(result.payout, result.currency)} (×${result.totalMultiplier})`]
        if (result.sphereSum > 0) parts.push(`шары ×${result.sphereSum}`)
        if (result.freeSpinsAwarded > 0) parts.push(`+${result.freeSpinsAwarded} фриспинов`)
        setMessage(parts.join(' · '))
        void onRefreshMe()
      } else if (result.freeSpinsAwarded > 0) {
        successFeedback()
        setMessage(`Бонус! +${result.freeSpinsAwarded} бесплатных спинов`)
      } else {
        setMessage('Нет совпадений — крути ещё!')
      }
      return true
    } catch (err) {
      window.clearInterval(reelTimer)
      setIsSpinningReels(false)
      showError(formatError(err))
      setAutoSpin(false)
      return false
    } finally {
      window.clearInterval(reelTimer)
      setIsSpinningReels(false)
      setBusy(false)
      onCurrencyLockChangeRef.current?.(false)
    }
  }, [balance, betDraft, busy, cellsCount, currency, grid, isBetaMode, isFree, maxBet, minBet, onBalanceChange, onRefreshMe, showError, symbolOrder])

  // Авто-спины: пока включён режим «Авто», запускаем следующий спин с мягкой паузой.
  useEffect(() => {
    if (!autoSpin || busy || selectedTheme === null) return
    if (insufficientFunds) {
      setAutoSpin(false)
      return
    }
    const timer = window.setTimeout(() => {
      if (autoSpinRef.current) {
        void spin()
      }
    }, AUTO_SPIN_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [autoSpin, busy, insufficientFunds, selectedTheme, spin])

  // При выходе из слотов выключаем авто-спин.
  useEffect(() => {
    if (selectedTheme === null && autoSpin) {
      setAutoSpin(false)
    }
  }, [autoSpin, selectedTheme])

  // ---------- ВИТРИНА ТЕМ СЛОТОВ (как CATS / OLYMP / FRUITS) ----------
  if (selectedTheme === null) {
    const [crystal, olymp, gifts] = SLOT_THEMES
    return (
      <section className="gr-card-enter flex flex-col gap-3">
        <header className="flex items-center justify-between gap-2 px-0.5">
          <div>
            <h2 className="m-0 text-[24px] font-black leading-none tracking-tight text-white">Slots</h2>
            <p className="mb-0 mt-1 text-[11px] font-bold text-[#9a9ca8]">Выбери тему автомата</p>
          </div>
          <span className="flex items-center gap-1.5 rounded-full border border-white/10 bg-[#1a1a22] px-3 py-1.5 text-xs font-black text-white">
            <CurrencyIcon currency={currency} size={14} />
            <span className="tabular-nums">{formatCurrency(balance, currency)}</span>
          </span>
        </header>

        <div className="grid grid-cols-2 gap-2.5">
          {/* Высокая левая карточка: CRYSTAL */}
          <button
            type="button"
            onClick={() => {
              tapFeedback('light')
              setSelectedTheme(crystal.id)
            }}
            className="gr-card-sheen group relative row-span-2 flex min-h-[304px] flex-col justify-between overflow-hidden rounded-[24px] border border-sky-300/40 p-3.5 text-left shadow-[0_14px_34px_rgba(14,165,233,0.28)] transition duration-200 hover:-translate-y-0.5 active:scale-[0.98]"
          >
            <img
              src={crystal.cover}
              alt=""
              aria-hidden="true"
              className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#091224]/95 via-transparent to-[#091224]/35" />
            <div className="relative flex w-full items-start justify-between">
              <span className="rounded-full bg-gradient-to-r from-[#ffe066] to-[#f59f00] px-2.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-[#1a1400] shadow">
                NEW
              </span>
            </div>
            <div className="relative flex flex-col items-center gap-2 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-amber-200/80 bg-[radial-gradient(circle_at_30%_25%,#fef08a,#f59e0b_58%,#92400e)] text-lg font-black text-[#1a1400] shadow-[0_6px_18px_rgba(245,158,11,0.5)]">
                {crystal.badge}
              </span>
              <span className="text-[28px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_4px_12px_rgba(0,0,0,0.75)]">
                {crystal.title}
              </span>
            </div>
          </button>

          {/* Правая верхняя: OLYMP */}
          <button
            type="button"
            onClick={() => {
              tapFeedback('light')
              setSelectedTheme(olymp.id)
            }}
            className="gr-card-sheen group relative flex h-[146px] flex-col justify-between overflow-hidden rounded-[22px] border border-violet-300/40 p-3 text-left shadow-[0_12px_28px_rgba(124,58,237,0.3)] transition duration-200 hover:-translate-y-0.5 active:scale-[0.98]"
          >
            <img
              src={olymp.cover}
              alt=""
              aria-hidden="true"
              className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
              style={{ animationDelay: '-1.8s' }}
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#160a2b]/95 via-transparent to-[#160a2b]/30" />
            <div className="relative flex justify-end">
              <span className="rounded-full bg-gradient-to-r from-[#ffe066] to-[#f59f00] px-2 py-0.5 text-[9px] font-black uppercase text-[#1a1400] shadow">
                NEW
              </span>
            </div>
            <div className="relative flex flex-col items-center gap-1 text-center">
              <span className="rounded-full border border-amber-200/80 bg-gradient-to-r from-[#fbbf24] to-[#d97706] px-2.5 py-0.5 text-[10px] font-black text-[#1a1400] shadow">
                {olymp.badge}
              </span>
              <span className="text-[22px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.75)]">
                {olymp.title}
              </span>
            </div>
          </button>

          {/* Правая нижняя: GIFTS */}
          <button
            type="button"
            onClick={() => {
              tapFeedback('light')
              setSelectedTheme(gifts.id)
            }}
            className="gr-card-sheen group relative flex h-[146px] flex-col justify-between overflow-hidden rounded-[22px] border border-fuchsia-300/40 p-3 text-left shadow-[0_12px_28px_rgba(219,39,119,0.28)] transition duration-200 hover:-translate-y-0.5 active:scale-[0.98]"
          >
            <img
              src={gifts.cover}
              alt=""
              aria-hidden="true"
              className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
              style={{ animationDelay: '-3.1s' }}
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#2b0b1d]/95 via-transparent to-[#2b0b1d]/30" />
            <div className="relative flex justify-end">
              <span className="rounded-full bg-gradient-to-r from-[#ffe066] to-[#f59f00] px-2 py-0.5 text-[9px] font-black uppercase text-[#1a1400] shadow">
                NEW
              </span>
            </div>
            <div className="relative flex flex-col items-center gap-1 text-center">
              <span className="rounded-full border border-amber-200/80 bg-gradient-to-r from-[#fbbf24] to-[#d97706] px-2.5 py-0.5 text-[10px] font-black text-[#1a1400] shadow">
                {gifts.badge}
              </span>
              <span className="text-[22px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.75)]">
                {gifts.title}
              </span>
            </div>
          </button>
        </div>
      </section>
    )
  }

  const theme = THEME_BY_ID[selectedTheme]
  const displayCells = grid.length === cellsCount ? grid : Array.from({ length: cellsCount }, () => '')

  const slides: HowToPlaySlide[] = [
    {
      title: 'Поле',
      text: 'Восемь одинаковых подарков в любом месте поля лопаются и дают выигрыш. Сверху каскадом падают новые.',
      art: (
        <div className="grid grid-cols-4 gap-1.5">
          {symbolOrder.slice(0, 4).concat(symbolOrder.slice(0, 4)).map((code, index) => (
            <span
              key={index}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-300/40 bg-[#1e1d24]"
            >
              <SlotGiftIcon code={code || 'bear'} symbolOrder={symbolOrder} theme={theme} size={28} />
            </span>
          ))}
        </div>
      ),
    },
    {
      title: 'Шары-множители',
      text: 'Шары остаются на поле до конца спина. Если спин выиграл, все множители складываются и умножают выплату.',
      art: (
        <div className="flex gap-2 text-sm font-black text-white">
          {['×5', '×10', '×25'].map((label) => (
            <span
              key={label}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-sky-200/70 bg-[radial-gradient(circle_at_30%_25%,#e0f2fe,#0ea5e9_55%,#0369a1)] shadow-[0_0_16px_rgba(56,189,248,0.5)]"
            >
              {label}
            </span>
          ))}
        </div>
      ),
    },
    {
      title: 'Бесплатные спины',
      text: 'Четыре бонусных молнии запускают 15 бесплатных спинов с общим растущим множителем.',
      art: (
        <div className="flex items-center gap-2">
          <GameSymbol id="bonus" size={34} />
          <GameSymbol id="bonus" size={34} />
          <GameSymbol id="bonus" size={34} />
          <GameSymbol id="bonus" size={34} />
        </div>
      ),
    },
  ]

  // ---------- ВНУТРИ СЛОТ-АВТОМАТА (как на 3-м скрине) ----------
  return (
    <section
      className="gr-card-enter relative isolate overflow-hidden rounded-[26px] border border-white/10 p-3 shadow-[0_16px_46px_rgba(0,0,0,0.55)]"
      style={{ background: theme.bgGlow }}
    >
      {/* Оверлей BIG WIN */}
      {bigWin && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center rounded-[26px] bg-black/70 backdrop-blur-sm">
          <span className="gr-badge-pulse text-xs font-black uppercase tracking-[0.28em] text-amber-300">
            BIG WIN
          </span>
          <span className="mt-1 text-[42px] font-black leading-none text-white drop-shadow-[0_0_24px_rgba(251,191,36,0.75)]">
            ×{bigWin.multiplier}
          </span>
          <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/20 px-4 py-1 text-base font-black text-amber-200">
            +{formatCurrency(bigWin.amount, bigWin.currency)}
          </span>
        </div>
      )}

      {/* Верхняя полоса: назад | Топ дня | правила */}
      <header className="relative mb-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            tapFeedback('light')
            setAutoSpin(false)
            setSelectedTheme(null)
          }}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#1c1c24]/90 text-gray-200 transition hover:bg-[#2a2a36] active:scale-95"
          aria-label="Назад к темам"
        >
          <ChevronLeft size={18} />
        </button>

        <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#1a1a22]/90 px-3 py-1.5 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-amber-300">
              <Trophy size={14} />
            </span>
            <div className="min-w-0">
              <p className="m-0 truncate text-[10px] font-black uppercase tracking-wide text-gray-400">
                {topWin ? 'Топ сессии' : theme.title}
              </p>
              <p className="m-0 truncate text-[11px] font-extrabold text-white">
                {topWin ? `Лучший спин` : 'Макс. выигрыш ×5000'}
              </p>
            </div>
          </div>
          {topWin && (
            <div className="shrink-0 text-right">
              <p className="m-0 text-[11px] font-black text-white">×{topWin.multiplier}</p>
              <p className="m-0 text-[10px] font-extrabold text-amber-300">
                +{formatCurrency(topWin.amount, topWin.currency)}
              </p>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setHowOpen(true)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#1c1c24]/90 text-gray-200 transition hover:bg-[#2a2a36] active:scale-95"
          aria-label="Правила"
        >
          <HelpCircle size={17} />
        </button>
      </header>

      {/* Плашка бесплатных спинов */}
      {isFree && (
        <div className="gr-badge-pulse relative mb-3 flex items-center justify-between gap-2 rounded-2xl border border-amber-300/40 bg-amber-400/15 px-3 py-2">
          <span className="flex items-center gap-1.5 text-xs font-black text-amber-200">
            <Sparkles size={14} /> Фриспины: {freeSpinsLeft}
          </span>
          <span className="text-xs font-black text-sky-200">Множитель ×{Math.max(1, freeSpinMultiplier)}</span>
        </div>
      )}

      {/* Сетка автомата с плавающим счётчиком выигрыша сверху */}
      <div className="relative mx-auto mb-4 mt-4 w-full max-w-[336px]">
        {/* Плавающий счётчик выигрыша поверх верхней грани поля */}
        <div
          className={`absolute -top-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3.5 py-1 text-sm font-black tabular-nums shadow-[0_6px_18px_rgba(0,0,0,0.65)] transition-all duration-200 ${
            winFlash
              ? 'scale-110 border-amber-300 bg-amber-400/25 text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.5)]'
              : 'border-white/15 bg-[#1b1b23] text-white'
          }`}
        >
          <CurrencyIcon currency={currency} size={14} />
          <span>{lastWinAmount > 0 ? `+${formatCurrency(lastWinAmount, currency)}` : '0.00'}</span>
        </div>

        <div
          className={`grid w-full gap-1.5 rounded-[22px] border ${theme.borderClass} bg-[#0e0f14]/90 p-2.5 pt-5 shadow-[inset_0_0_28px_rgba(0,0,0,0.65)]`}
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          aria-label="Поле слотов"
        >
          {displayCells.map((code, index) => {
            const isWinning = winningCells.has(index)
            const isDropping = dropCells.has(index) && !isWinning
            const isSphere = code.startsWith('s')
            const isBonus = code === 'bonus'

            return (
              <div
                key={index}
                className={`flex aspect-square min-w-0 items-center justify-center rounded-xl border transition-all duration-150 ${
                  isSpinningReels
                    ? `border-white/[0.1] bg-gradient-to-b ${theme.cellBg} slot-cell-spin`
                    : isWinning
                      ? 'slot-cell-pop border-amber-300/90 bg-amber-400/20 shadow-[0_0_18px_rgba(252,211,77,0.55)]'
                      : isSphere
                        ? 'border-sky-300/45 bg-sky-500/15'
                        : isBonus
                          ? 'border-amber-300/55 bg-amber-500/15'
                          : `border-white/[0.06] bg-gradient-to-b ${theme.cellBg}`
                } ${!isSpinningReels && isDropping ? 'slot-cell-drop' : ''}`}
                style={
                  isSpinningReels || isDropping
                    ? { animationDelay: `${(index % cols) * 45}ms` }
                    : undefined
                }
              >
                {!code ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-white/10" />
                ) : isBonus ? (
                  <GameSymbol id="bonus" size={38} className="gr-badge-pulse" />
                ) : isSphere ? (
                  <span className="flex h-10 w-10 items-center justify-center rounded-full border border-sky-200/80 bg-[radial-gradient(circle_at_30%_25%,#e0f2fe_0%,#0ea5e9_52%,#0369a1_100%)] text-[11px] font-black text-white shadow-[0_0_16px_rgba(56,189,248,0.6),inset_0_1px_1px_rgba(255,255,255,0.65)]">
                    ×{code.slice(1)}
                  </span>
                ) : (
                  <SlotGiftIcon code={symbolMap.get(code)?.id ?? code} symbolOrder={symbolOrder} theme={theme} size={42} />
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Статус и ошибки */}
      {message && (
        <p
          className={`relative mb-2.5 mt-0 text-center text-xs font-extrabold ${
            winFlash ? 'slot-win-banner text-amber-200' : 'text-emerald-200'
          }`}
          aria-live="polite"
        >
          {message}
        </p>
      )}
      {error && (
        <p className="relative mb-2.5 mt-0 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-1.5 text-center text-xs font-bold text-rose-200" aria-live="assertive">
          {error}
        </p>
      )}

      {/* Нижняя панель управления со снежной шапкой (как на 3-м скрине) */}
      <div className="relative rounded-[22px] border border-white/10 bg-[#14141b]/95 p-2.5 pt-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
        <div className="pointer-events-none absolute -top-2.5 left-4 right-4 flex justify-between" aria-hidden="true">
          <SnowCap width={78} />
          <SnowCap width={70} />
        </div>

        {/* Строка ставки: - | сумма | + | ½ | ×2 */}
        <div className="mb-2.5 flex items-center gap-1 rounded-2xl border border-white/[0.08] bg-[#0e0e13] p-1">
          <button
            type="button"
            disabled={busy || isFree}
            onClick={() => setBetValue((Number(betDraft) || minBet) - step)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] text-gray-200 transition hover:bg-white/10 active:scale-95 disabled:opacity-40"
            aria-label="Уменьшить ставку"
          >
            <Minus size={15} />
          </button>

          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-1">
            <CurrencyIcon currency={currency} size={15} />
            <input
              type="text"
              inputMode="decimal"
              value={betDraft}
              disabled={busy || isFree}
              onChange={(e) => setBetDraft(e.target.value.replace(',', '.'))}
              className="w-20 min-w-0 border-0 bg-transparent text-center text-[15px] font-black text-white outline-none tabular-nums"
              aria-label="Сумма ставки"
            />
          </div>

          <button
            type="button"
            disabled={busy || isFree}
            onClick={() => setBetValue((Number(betDraft) || minBet) + step)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] text-gray-200 transition hover:bg-white/10 active:scale-95 disabled:opacity-40"
            aria-label="Увеличить ставку"
          >
            <Plus size={15} />
          </button>

          <span className="mx-0.5 h-5 w-px bg-white/10" />

          <button
            type="button"
            disabled={busy || isFree}
            onClick={() => setBetValue((Number(betDraft) || minBet) / 2)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] text-xs font-black text-gray-200 transition hover:bg-white/10 active:scale-95 disabled:opacity-40"
          >
            ½
          </button>
          <button
            type="button"
            disabled={busy || isFree}
            onClick={() => setBetValue((Number(betDraft) || minBet) * 2)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] text-xs font-black text-gray-200 transition hover:bg-white/10 active:scale-95 disabled:opacity-40"
          >
            ×2
          </button>
        </div>

        {/* Ряд кнопок: Авто | Крутить (или Пополнить) | Демо */}
        <div className="grid grid-cols-[62px_1fr_62px] gap-2">
          <button
            type="button"
            disabled={insufficientFunds && !isFree}
            onClick={() => {
              tapFeedback('light')
              setAutoSpin((current) => !current)
            }}
            className={`flex h-13 flex-col items-center justify-center gap-0.5 rounded-2xl border py-2 text-[10px] font-black transition active:scale-95 ${
              autoSpin
                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.3)]'
                : 'border-white/10 bg-[#1e1e26] text-gray-200 hover:bg-[#272732]'
            }`}
          >
            <Repeat2 size={16} className={autoSpin ? 'animate-spin' : ''} />
            <span>{autoSpin ? 'Стоп' : 'Авто'}</span>
          </button>

          {insufficientFunds && onOpenDeposit ? (
            <button
              type="button"
              onClick={() => {
                tapFeedback('light')
                onOpenDeposit()
              }}
              className="gr-card-sheen flex items-center justify-between gap-2 rounded-2xl border border-amber-200/70 bg-gradient-to-r from-[#d49606] via-[#f5bd14] to-[#c48100] px-4 py-2 text-left text-[#1d1400] shadow-[0_8px_24px_rgba(245,189,20,0.35)] transition active:scale-[0.98]"
            >
              <span className="flex-1 text-center">
                <span className="block text-[15px] font-black leading-tight text-white drop-shadow">Пополнить</span>
                <span className="block text-[10px] font-extrabold text-amber-100/90">Мало монет</span>
              </span>
              <Zap size={18} className="shrink-0 text-white" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void spin()}
              className="gr-card-sheen flex items-center justify-center gap-2 rounded-2xl border border-amber-200/75 bg-gradient-to-r from-[#d49606] via-[#f5bd14] to-[#c48100] px-4 py-2.5 text-[16px] font-black text-white shadow-[0_8px_24px_rgba(245,189,20,0.38)] transition active:scale-[0.98] disabled:opacity-65"
            >
              {busy ? (
                <RotateCw size={18} className="animate-spin" />
              ) : (
                <Zap size={18} className="fill-white" />
              )}
              <span className="drop-shadow">
                {busy ? 'Крутим…' : isFree ? `Спин (${freeSpinsLeft})` : 'Крутить'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              tapFeedback('light')
              setMessage(
                isBetaMode
                  ? 'Демо-режим (бета) включён — ставки не списываются.'
                  : 'Включить демо-режим можно в разделе «Профиль».',
              )
            }}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-2xl border py-2 text-[10px] font-black transition active:scale-95 ${
              isBetaMode
                ? 'border-violet-400/60 bg-violet-500/20 text-violet-200'
                : 'border-white/10 bg-[#1e1e26] text-gray-300 hover:bg-[#272732]'
            }`}
          >
            <FlaskConical size={16} />
            <span>Демо</span>
          </button>
        </div>
      </div>

      {/* Компактная таблица выплат с реальными 3D-подарками */}
      {(state?.paytable ?? []).length > 0 && (
        <div className="relative mt-3 flex flex-wrap justify-center gap-1.5">
          {(state?.paytable ?? []).map((symbol) => (
            <span
              key={symbol.id}
              className="flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#16161d]/90 px-2 py-1 text-[10.5px] font-extrabold text-gray-200"
            >
              <SlotGiftIcon code={symbol.id} symbolOrder={symbolOrder} theme={theme} size={20} />
              <span className="text-gray-300">×{symbol.multiplier}</span>
            </span>
          ))}
        </div>
      )}

      <HowToPlay open={howOpen} slides={slides} onClose={() => setHowOpen(false)} />
    </section>
  )
}
