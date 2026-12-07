import { useCallback, useEffect, useRef, useState } from 'react'
import {
  useIsConnectionRestored,
  useTonConnectUI,
  useTonWallet,
} from '@tonconnect/ui-react'
import { ArrowDown, ArrowUp, Backpack, ChevronDown, Gamepad2, LifeBuoy, Plus, Shield, Snowflake, Star, Target, Trophy, User } from 'lucide-react'
import type { CaseItem, DailyBonusPrize, GameCurrency, MeResponse, MonthlyStoryCaseResult, Prize, TransactionEntry } from './api/types'
import { connectMarketPriceStream } from './api/marketPrices'
import {
  ApiError,
  claimFreeCase,
  getCases,
  getMe,
  getTasks,
  getDepositRates,
  getTransactions,
  openCase as openCaseApi,
  openMultiCase as openMultiCaseApi,
  toggleBetaMode,
} from './api/client'
import { balanceField, currencyColorClass, currencyFactor, formatCurrency, formatCurrencyValue } from './utils/gameCurrency'
import {
  captureStartParamRef,
  getTelegramUser,
  getStartParam,
  isTelegramEnv,
  successFeedback,
  tapFeedback,
} from './telegram'
import RouletteModal from './components/RouletteModal'
import InventoryModal from './components/InventoryModal'
import DailyBonusModal from './components/DailyBonusModal'
import FreeCaseModal from './components/FreeCaseModal'
import DailyBonusPromo from './components/DailyBonusPromo'
import CurrencyIcon from './components/CurrencyIcon'
import { DEPOSIT_BONUS_CASE } from './data/cases'
import LiveFeed from './components/LiveFeed'
import GamesPage from './pages/GamesPage'
import type { OpenCount } from './pages/CasesPage'
import ReferralPage from './pages/ReferralPage'
import DepositPage from './pages/DepositPage'
import TasksPage from './pages/TasksPage'
import AdminPage from './pages/AdminPage'
import TournamentPage from './pages/TournamentPage'
import './App.css'

/**
 * Вкладки нижней навигации.
 * 'deposit' — отдельная страница без вкладки: открывается кнопкой «Пополнить».
 * Реферальная страница встроена в «Профиль»; старые ссылки /referral туда перенаправляются.
 */
type TabId = 'games' | 'tasks' | 'tournament' | 'inventory' | 'profile' | 'deposit' | 'admin'

const TABS: { id: TabId; icon: typeof Gamepad2; label: string }[] = [
  { id: 'tasks', icon: Target, label: 'Задания' },
  { id: 'tournament', icon: Trophy, label: 'Турнир' },
  { id: 'games', icon: Gamepad2, label: 'Игры' },
  { id: 'inventory', icon: Backpack, label: 'Инвентарь' },
  { id: 'profile', icon: User, label: 'Профиль' },
  { id: 'admin', icon: Shield, label: 'Админка' },
]

const WINTER_THEME_END_AT = Date.parse('2026-12-31T19:00:00.000Z')
const WINTER_SNOWFLAKES = [
  { left: '4%', delay: '-8s', duration: '18s', size: 12 },
  { left: '12%', delay: '-2s', duration: '15s', size: 9 },
  { left: '21%', delay: '-12s', duration: '21s', size: 14 },
  { left: '31%', delay: '-5s', duration: '17s', size: 10 },
  { left: '43%', delay: '-15s', duration: '23s', size: 8 },
  { left: '54%', delay: '-4s', duration: '16s', size: 13 },
  { left: '65%', delay: '-10s', duration: '20s', size: 9 },
  { left: '77%', delay: '-1s', duration: '17s', size: 12 },
  { left: '88%', delay: '-13s', duration: '22s', size: 10 },
  { left: '96%', delay: '-6s', duration: '19s', size: 8 },
] as const

/**
 * Мини-роутинг без react-router: #/deposit и устаревший #/referral,
 * плюс прямые пути /deposit и /referral, если хостинг отдаёт index.html.
 */
function readRoute(): 'deposit' | 'profile' | null {
  try {
    const rawHash = window.location.hash.replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '')
    if (rawHash === 'deposit') {
      return 'deposit'
    }
    if (rawHash === 'referral') {
      return 'profile'
    }

    const path = window.location.pathname.replace(/\/+$/, '')
    if (path === '/deposit' || path.endsWith('/deposit')) {
      return 'deposit'
    }
    if (path === '/referral' || path.endsWith('/referral')) {
      return 'profile'
    }
  } catch {
    // ignore
  }
  return null
}

function writeRoute(route: 'deposit' | null): void {
  const basePath = window.location.pathname.replace(/\/(?:deposit|referral)\/?$/, '') || '/'
  const base = `${basePath}${window.location.search}`
  const next = route ? `${base}#/${route}` : base

  if (`${window.location.pathname}${window.location.search}${window.location.hash}` === next) {
    return
  }
  window.history.replaceState(null, '', next)
}

function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'INSUFFICIENT_FUNDS':
        return 'Недостаточно средств'
      case 'BONUS_NOT_READY':
        return 'Бонус ещё не доступен'
      case 'ITEM_NOT_FOUND':
        return 'Предмет не найден'
      case 'CASE_NOT_FOUND':
        return 'Кейс не найден'
      case 'AUTH_MISSING':
      case 'AUTH_INVALID':
        return 'Ошибка авторизации Telegram'
      default:
        return err.message
    }
  }
  if (err instanceof Error) {
    return err.message
  }
  return String(err)
}

function App() {
  const [tonConnectUI] = useTonConnectUI()

  useEffect(() => connectMarketPriceStream(), [])

  useEffect(() => {
    const unsubscribe = tonConnectUI.onStatusChange(
      () => {},
      (error) => {
        const errorDetails = error as Error & {
          code?: number | string
          cause?: { code?: number | string; message?: string }
        }

        console.error('❌ [TON] Ошибка подключения:', error)
        console.error(
          'Код:',
          errorDetails.code ?? errorDetails.cause?.code,
          'Сообщение:',
          errorDetails.message ?? errorDetails.cause?.message,
        )
      },
    )

    return () => unsubscribe()
  }, [tonConnectUI])

  const wallet = useTonWallet()
  const connectionRestored = useIsConnectionRestored()

  const [me, setMe] = useState<MeResponse | null>(null)
  const [gameCurrency, setGameCurrency] = useState<GameCurrency>('STARS')
  const [gameCurrencyLocked, setGameCurrencyLocked] = useState(false)
  const [showCurrencyMenu, setShowCurrencyMenu] = useState(false)
  const [depositRates, setDepositRates] = useState({ starsUsd: 1.4, tonUsd: 1.35 })
  const [betaModeSaving, setBetaModeSaving] = useState(false)
  const [cases, setCases] = useState<CaseItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [banReason, setBanReason] = useState<string | null>(null)

  const [activeCase, setActiveCase] = useState<CaseItem | null>(null)
  const [activeCaseCurrency, setActiveCaseCurrency] = useState<GameCurrency>('STARS')
  const [showInventory, setShowInventory] = useState(false)

  const [dailyBonusPrize, setDailyBonusPrize] = useState<DailyBonusPrize | null>(null)
  /** Пояснение к урезанному ежедневному бонусу (аккаунт без пополнений). */
  const [dailyBonusNotice, setDailyBonusNotice] = useState<string | null>(null)
  const [showDailyBonus, setShowDailyBonus] = useState(false)
  /** Какой кейс крутим: ежедневный, месячный или бонусный за депозит. */
  const [dailyBonusSource, setDailyBonusSource] = useState<'daily' | 'deposit' | 'monthly'>('daily')
  /** Модалка условий бесплатного кейса (подписка + шеринг). */
  const [showFreeCase, setShowFreeCase] = useState(false)
  /** Баннер «бесплатный кейс за 24 часа готов» при входе. */
  const [dailyNotice, setDailyNotice] = useState(false)
  /** Промо-модалка с 3D-картинкой о готовом бесплатном кейсе при входе. */
  const [showPromo, setShowPromo] = useState(false)

  useEffect(() => {
    if (gameCurrencyLocked) setShowCurrencyMenu(false)
  }, [gameCurrencyLocked])

  // Статичный прелоадер из index.html убираем после первого рендера React.
  useEffect(() => {
    document.getElementById('boot-preloader')?.remove()
  }, [])

  // Вход: ежедневный кейс готов — показываем промо-модалку (и баннер) один раз за сессию.
  useEffect(() => {
    if (me?.dailyBonusAvailable) {
      setShowPromo(true)
      setDailyNotice(true)
    }
  }, [me?.dailyBonusAvailable])

  // Баннер сам уезжает, чтобы не висеть на экране вечно.
  useEffect(() => {
    if (!dailyNotice) {
      return
    }
    const id = window.setTimeout(() => setDailyNotice(false), 8000)
    return () => window.clearTimeout(id)
  }, [dailyNotice])
  const [tab, setTab] = useState<TabId>(() => readRoute() ?? 'games')
  /** Куда вернуть с DepositPage, если открыли его из вкладки. */
  const [depositReturnTab, setDepositReturnTab] = useState<TabId>('games')

  const tgUser = getTelegramUser()
  const inTelegram = isTelegramEnv()

  /** Ошибку привязки по реф-ссылке показываем один раз за запуск. */
  const referralNoticeShown = useRef(false)

  const showToastError = (msg: unknown) => {
    const text = formatErrorMessage(msg)
    setError(text)
    setTimeout(() => {
      setError((current) => (current === text ? null : current))
    }, 3000)
  }

  const showReferralNotice = (reason: string) => {
    const text = `Реферальная ссылка не засчитана: ${reason}`
    const webApp = (
      window as unknown as { Telegram?: { WebApp?: { showAlert?: (message: string) => void } } }
    ).Telegram?.WebApp

    if (webApp?.showAlert) {
      webApp.showAlert(text)
      return
    }

    showToastError(text)
  }

  /** История операций (вкладка «Профиль»): грузим пачками по 30 записей. */
  const [transactions, setTransactions] = useState<TransactionEntry[]>([])
  const [txLimit, setTxLimit] = useState(30)
  const [txLoading, setTxLoading] = useState(false)
  const [txLoaded, setTxLoaded] = useState(false)

  const loadTransactions = useCallback(async (limit: number) => {
    try {
      setTxLoading(true)
      const rows = await getTransactions(limit)
      setTransactions(rows)
      setTxLimit(limit)
      setTxLoaded(true)
    } catch (err) {
      console.error('[GiftRoll] failed to load transactions:', err)
    } finally {
      setTxLoading(false)
    }
  }, [])

  // Первый переход во вкладку «Профиль» подтягивает историю операций.
  useEffect(() => {
    if (tab === 'profile' && me && !txLoaded && !txLoading) {
      void loadTransactions(30)
    }
  }, [tab, me, txLoaded, txLoading, loadTransactions])

  const loadInitialData = async () => {
    try {
      setLoading(true)
      const [meData, casesData] = await Promise.all([getMe(), getCases()])
      void getTasks().catch(() => {})

      // Показываем сообщение только при запуске по реферальной ссылке,
      // а не из-за сохранённого в браузере старого X-Ref-Code.
      const arrivedViaReferralLink = getStartParam().startsWith('ref_')
      if (
        arrivedViaReferralLink &&
        meData.referral &&
        !meData.referral.ok &&
        !referralNoticeShown.current
      ) {
        referralNoticeShown.current = true
        showReferralNotice(meData.referral.reason ?? 'ссылка не засчитана')
      }

      setMe(meData)
      setCases(casesData.cases)
      setError(null)
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'USER_BANNED') {
        setBanReason(err.message.replace(/^Вы забанены\.\s*Причина:\s*/i, '') || 'Нарушение правил')
        return
      }
      setError(formatErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  // Стабильный колбэк: его держит в зависимостях страница PvP.
  const refreshMe = useCallback(async () => {
    try {
      const freshMe = await getMe()
      setMe(freshMe)
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    captureStartParamRef()
    void loadInitialData()
    let active = true
    const refreshRates = () => {
      void getDepositRates()
        .then((rates) => {
          if (active) setDepositRates(rates)
        })
        .catch((err: unknown) => {
          console.warn('[GiftRoll] deposit rates unavailable; using last known rates', err)
        })
    }
    refreshRates()
    const ratesTimer = window.setInterval(refreshRates, 60_000)
    return () => {
      active = false
      window.clearInterval(ratesTimer)
    }
  }, [])

  // Оплата Crypto Pay открывается во внешнем чате. Обновляем все кошельки,
  // когда игрок возвращается в Mini App, чтобы кейсы видели актуальный баланс.
  useEffect(() => {
    const refreshOnResume = () => {
      if (document.visibilityState === 'visible') {
        void refreshMe()
      }
    }

    window.addEventListener('focus', refreshOnResume)
    document.addEventListener('visibilitychange', refreshOnResume)
    return () => {
      window.removeEventListener('focus', refreshOnResume)
      document.removeEventListener('visibilitychange', refreshOnResume)
    }
  }, [refreshMe])

  // Прямые ссылки #/deposit и прежние #/referral (теперь открывают профиль).
  useEffect(() => {
    const sync = () => {
      const route = readRoute()
      setTab((current) => {
        if (route) {
          return route
        }
        return current === 'deposit' ? 'games' : current
      })
    }

    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  const handleTab = (next: TabId) => {

    if (next === tab) {
      return
    }

    tapFeedback('light')

    if (readRoute() !== null) {
      writeRoute(null)
    }

    // Ставка в PvP списана при входе в лобби, поэтому смена вкладки игру не отменяет.
    setTab(next)
  }

  const openDeposit = () => {
    if (tab !== 'deposit') {
      setDepositReturnTab(tab)
    }
    tapFeedback('light')
    writeRoute('deposit')
    setTab('deposit')
  }

  const closeDeposit = () => {
    writeRoute(null)
    setTab(depositReturnTab)
  }

  const handleConnect = () => {
    tapFeedback('light')
    void tonConnectUI.openModal().catch((err: unknown) => {
      console.warn('[GiftRoll] TonConnect modal error:', err)
    })
  }

  const handleDisconnect = () => {
    tapFeedback('medium')
    void tonConnectUI.disconnect().catch((err: unknown) => {
      console.error('[GiftRoll] Disconnect error:', err)
    })
  }

  const handleBetaModeChange = async (enabled: boolean) => {
    if (betaModeSaving) return
    setBetaModeSaving(true)
    try {
      const result = await toggleBetaMode(enabled)
      setMe((current) => (current ? { ...current, isBetaMode: result.isBetaMode } : current))
      tapFeedback('light')
    } catch (err: unknown) {
      showToastError(err)
    } finally {
      setBetaModeSaving(false)
    }
  }

  const handleDailyBonusClaimed = (result: {
    prize: DailyBonusPrize
    newBalance: number
    notice?: string | null
  }) => {
    setShowFreeCase(false)
    setMe((prev) => (prev ? { ...prev, balance: result.newBalance, dailyBonusAvailable: false } : null))
    setDailyBonusSource('daily')
    setDailyBonusPrize(result.prize)
    setDailyBonusNotice(result.notice ?? null)
    setShowDailyBonus(true)
  }

  const handleMonthlyStoryCaseClaimed = (result: MonthlyStoryCaseResult) => {
    setShowFreeCase(false)
    setMe((prev) => (prev ? { ...prev, balance: result.newBalance } : null))
    setDailyBonusSource('monthly')
    setDailyBonusPrize(result.prize)
    setDailyBonusNotice(null)
    setShowDailyBonus(true)
  }

  /** Открываем рулетку; сервер проверит наличие заработанного бонусного кейса. */
  const handleClaimDepositBonus = () => {
    if (me?.hasClaimedDepositBonus !== false) return
    setActiveCaseCurrency('STARS')
    setActiveCase(DEPOSIT_BONUS_CASE)
  }

  /**
   * Открывает count кейсов и возвращает выпавшие призы — рулетка в модалке
   * сама решает, сколько лент крутить. ×1 идёт через обычный эндпоинт.
   */
  const openCaseBatch = useCallback(
    async (caseItem: CaseItem, count: OpenCount, currency: GameCurrency): Promise<Prize[]> => {
      if (caseItem.id === DEPOSIT_BONUS_CASE.id) {
        if (count !== 1) {
          throw new Error('Бонусный кейс можно открыть только один раз')
        }
        const res = await claimFreeCase()
        setMe((prev) =>
          prev
            ? {
                ...prev,
                balance: res.newBalance,
                hasClaimedDepositBonus: true,
                depositBonusOpened: true,
                inventoryCount:
                  res.prize.type === 'NFT' ? prev.inventoryCount + 1 : prev.inventoryCount,
              }
            : null,
        )
        successFeedback()
        void refreshMe()
        const prizeTemplate = DEPOSIT_BONUS_CASE.prizes.find((prize) => prize.id === res.prize.id)
        return [{
          id: res.prize.id,
          name: res.prize.label,
          emoji: res.prize.emoji,
          type: res.prize.type,
          price: res.prize.type === 'BALANCE' ? res.prize.amount : (prizeTemplate?.price ?? 0),
        }]
      }

      if (count === 1) {
        const res = await openCaseApi(caseItem.id, currency)
        setMe((prev) =>
          prev
            ? {
                ...prev,
                [balanceField(currency)]: res.newBalance,
                inventoryCount:
                  !prev.isBetaMode && res.prize.type === 'NFT'
                    ? prev.inventoryCount + 1
                    : prev.inventoryCount,
              }
            : null,
        )
        successFeedback()
        void refreshMe()
        return [res.prize]
      }

      const res = await openMultiCaseApi(caseItem.id, count, currency)
      // Звёздные призы уже зачислены сервером, в инвентарь идут только NFT.
      const nftCount = res.results.filter((item) => item.type === 'NFT').length
      setMe((prev) =>
        prev
          ? {
              ...prev,
              [balanceField(currency)]: res.newBalance,
              inventoryCount: prev.inventoryCount + (prev.isBetaMode ? 0 : nftCount),
            }
          : null,
      )
      successFeedback()
      void refreshMe()

      return res.results.map((item) => ({
        id: item.prizeId,
        name: item.name,
        emoji: item.emoji,
        type: item.type,
        price: item.price,
      }))
    },
    [refreshMe],
  )

  const handleSelectCase = (caseItem: CaseItem, currency: GameCurrency = gameCurrency) => {
    tapFeedback('light')
    setActiveCaseCurrency(currency)
    setActiveCase(caseItem)
  }

  const closeRoulette = async () => {
    setActiveCase(null)
    await refreshMe()
  }

  const userName = me?.firstName?.trim() || tgUser?.first_name?.trim() || 'Игрок'
  const userPhoto = me?.photoUrl || tgUser?.photo_url

  const connected = !!wallet
  const walletLabel = wallet ? shortAddress(wallet.account.address) : null
  const winterThemeActive = Date.now() < WINTER_THEME_END_AT

  if (banReason) {
    return (
      <main className="fixed inset-0 z-[2000] flex min-h-[100dvh] items-center justify-center overflow-hidden bg-[#0B0C10] px-6 text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(239,68,68,0.16),transparent_58%)]" />
        <section className="relative w-full max-w-md rounded-3xl border border-red-400/20 bg-[#151419]/95 p-8 text-center shadow-[0_20px_80px_rgba(0,0,0,0.55)]">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-red-400/20 bg-red-500/10 text-red-300">
            <Shield size={32} />
          </div>
          <h1 className="m-0 text-3xl font-extrabold tracking-tight">Вы забанены</h1>
          <p className="mb-1 mt-5 text-xs font-bold uppercase tracking-[0.18em] text-gray-500">Причина блокировки</p>
          <p className="m-0 text-lg font-bold text-red-200">{banReason}</p>
        </section>
      </main>
    )
  }

  return (
    <div className="min-h-screen bg-[#0B0C10] font-sans text-white">
      {/* Прелоадер: живёт поверх всего, пока грузятся getMe/getCases, и плавно уходит. */}
      <div
        className={`app-preloader-overlay${loading ? '' : ' app-preloader--hidden'}`}
        role="status"
        aria-live="polite"
        aria-hidden={!loading}
      >
        <div className="app-preloader">
          <video
            className="app-preloader__video"
            src="/loop.mp4"
            autoPlay
            muted
            playsInline
            loop
          />
          <p className="app-preloader__text">Загрузка...</p>
          <span className="app-preloader__spinner" aria-hidden="true" />
        </div>
      </div>
      <div className={`relative mx-auto min-h-screen max-w-[430px] overflow-x-hidden bg-[#0B0C10] bg-[radial-gradient(120%_60%_at_50%_-10%,rgba(138,43,226,0.2),transparent_65%)] shadow-[0_0_80px_rgba(138,43,226,0.18)]${winterThemeActive ? ' winter-shell' : ''}`}>
        {winterThemeActive && (
          <div className="winter-effects" aria-hidden="true">
            {WINTER_SNOWFLAKES.map((flake, index) => (
              <span
                key={`${flake.left}-${index}`}
                className="winter-effects__flake"
                style={{ left: flake.left, animationDelay: flake.delay, animationDuration: flake.duration, fontSize: `${flake.size}px` }}
              >
                {index % 3 === 0 ? '❄' : index % 3 === 1 ? '✦' : '❅'}
              </span>
            ))}
          </div>
        )}
        <div className={`app${winterThemeActive ? ' app--winter' : ''}`}>
      {winterThemeActive && (
        <div className="winter-garland" aria-hidden="true">
          <span className="winter-garland__bulb winter-garland__bulb--mint" />
          <span className="winter-garland__bulb winter-garland__bulb--gold" />
          <span className="winter-garland__bulb winter-garland__bulb--red" />
          <span className="winter-garland__bulb winter-garland__bulb--mint" />
          <span className="winter-garland__bulb winter-garland__bulb--gold" />
          <span className="winter-garland__bulb winter-garland__bulb--red" />
          <span className="winter-garland__bulb winter-garland__bulb--mint" />
        </div>
      )}
      {!inTelegram && (
        <div className="mx-[-16px] mt-[-16px] bg-gradient-to-r from-[#FFD700] to-[#FFA500] px-3 py-1.5 text-center text-[13px] font-extrabold text-[#1a1400]" role="status">
          Открой через бота @GiftRollBot
        </div>
      )}

      {error && (
        <div
          className="fixed left-1/2 top-3 z-[1100] flex w-[calc(100%-32px)] max-w-[398px] -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-[#2a0f12]/90 px-3.5 py-2.5 text-[13px] font-semibold text-red-200 backdrop-blur-md"
          role="alert"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="border-0 bg-transparent text-lg leading-none text-red-200/80 transition hover:text-white"
            aria-label="Закрыть уведомление"
          >
            ×
          </button>
        </div>
      )}

      <header className="glass-card relative z-50 flex items-center gap-3 px-3 py-2.5">
        {loading && !me ? (
          <div className="text-sm font-bold text-gray-400">Загрузка профиля...</div>
        ) : !me ? (
          <button type="button" className="gold-btn px-4 py-2 text-sm" onClick={() => void loadInitialData()}>
            Повторить попытку
          </button>
        ) : (
          <>
            {userPhoto ? (
              <img
                className="h-11 w-11 rounded-full object-cover ring-2 ring-[#FFD700]/40"
                src={userPhoto}
                alt=""
                referrerPolicy="no-referrer"
              />
            ) : (
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-[#8A2BE2] to-[#4c1d95] text-base font-extrabold">
                {userName.charAt(0).toUpperCase()}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="m-0 text-[11px] font-semibold uppercase tracking-wider text-gray-400">GiftRoll</p>
              <p className="m-0 truncate text-[16px] font-extrabold text-white">{userName}</p>
            </div>
            <div className="relative ml-auto flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 py-1 pl-1.5 pr-1 backdrop-blur-md">
              <button
                type="button"
                className={`flex min-w-0 items-center gap-1.5 rounded-full border-0 bg-transparent py-0.5 pl-1 text-sm font-extrabold tabular-nums ${currencyColorClass(gameCurrency)} ${gameCurrencyLocked ? 'opacity-70' : ''}`}
                onClick={() => {
                  if (!gameCurrencyLocked) setShowCurrencyMenu((visible) => !visible)
                }}
                aria-label={`Выбран баланс ${gameCurrency}. Нажмите, чтобы сменить`}
                aria-expanded={showCurrencyMenu}
                aria-haspopup="listbox"
              >
                <CurrencyIcon currency={gameCurrency} size={16} />
                <span className="max-w-[92px] truncate">
                  {gameCurrency === 'CRYPTO' ? '$' : ''}
                  {formatCurrencyValue(me[balanceField(gameCurrency)], gameCurrency)}
                  {gameCurrency === 'GRAMS' ? ' Gram' : ''}
                </span>
                <ChevronDown size={13} className="shrink-0 opacity-70" />
              </button>
              <button
                type="button"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-r from-[#FFD700] to-[#FFA500] text-[#1a1400] shadow-gold"
                onClick={openDeposit}
                title="Пополнить баланс"
              >
                <Plus size={14} strokeWidth={3} />
              </button>
              {showCurrencyMenu && (
                <div
                  className="absolute right-0 top-[calc(100%+10px)] z-[1200] w-48 rounded-2xl border border-white/10 bg-[#17181e]/95 p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-xl"
                  role="listbox"
                  aria-label="Выберите игровой баланс"
                >
                  {(['STARS', 'GRAMS', 'CRYPTO'] as const).map((currency) => (
                    <button
                      key={currency}
                      type="button"
                      role="option"
                      aria-selected={gameCurrency === currency}
                      onClick={() => {
                        setGameCurrency(currency)
                        setShowCurrencyMenu(false)
                        tapFeedback('light')
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold transition ${gameCurrency === currency ? 'bg-white/10' : 'hover:bg-white/5'}`}
                    >
                      <span className={`flex items-center gap-2 ${currencyColorClass(currency)}`}>
                        <CurrencyIcon currency={currency} size={16} />
                        {currency === 'STARS' ? 'Stars' : currency === 'GRAMS' ? 'Gram' : 'USD'}
                      </span>
                        <span className={currencyColorClass(currency)}>
                        {formatCurrency(me[balanceField(currency)], currency)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </header>

      {dailyNotice && (
        <div
          className="mx-3 mt-2 flex items-start gap-2 rounded-2xl border border-[#FFD700]/40 bg-gradient-to-r from-[#FFD700]/15 to-[#FFA500]/10 px-3 py-2.5 shadow-[0_0_24px_rgba(255,215,0,0.12)]"
          role="status"
        >
          <span aria-hidden="true">🎁</span>
          <p className="m-0 flex-1 text-[13px] font-bold leading-snug text-[#FFE9A3]">
            Твой бесплатный кейс за 24 часа готов! Забери его в разделе «Игры».
          </p>
          <button
            type="button"
            aria-label="Закрыть уведомление"
            className="shrink-0 rounded-lg px-1.5 text-base leading-none text-[#FFD700]/70 transition hover:text-white"
            onClick={() => {
              tapFeedback('light')
              setDailyNotice(false)
            }}
          >
            ✕
          </button>
        </div>
      )}

      <LiveFeed />

      <main className="app__main">
        {me?.isBetaMode && (
          <div
            className="mb-3 rounded-xl border border-violet-400/30 bg-violet-500/10 px-3 py-2 text-center text-xs font-semibold text-violet-200"
            role="status"
          >
            Бета-режим: это тестовые результаты — звёзды и NFT не начисляются.
          </div>
        )}
        {tab === 'games' && (
          <GamesPage
            balance={me?.[balanceField(gameCurrency)] ?? 0}
            gameCurrency={gameCurrency}
            conversionFactor={currencyFactor(gameCurrency, depositRates)}
            onCurrencyChange={setGameCurrency}
            onCurrencyLockChange={setGameCurrencyLocked}
            onRefreshMe={refreshMe}
            onBalanceChange={(currency, newBalance) =>
              setMe((prev) => (prev ? { ...prev, [balanceField(currency)]: newBalance } : null))
            }
            cases={cases}
            loading={loading}
            onOpenCase={(caseItem) => handleSelectCase(caseItem, gameCurrency)}
            connected={connected}
            walletLabel={walletLabel}
            connectionRestored={connectionRestored}
            onConnect={handleConnect}
            bonus={{
              dailyAvailable: me?.dailyBonusAvailable ?? false,
              dailyAvailableAt: me?.dailyBonusAvailableAt ?? null,
            }}
            onOpenFreeCase={() => {
              tapFeedback('light')
              setShowFreeCase(true)
            }}
            onClaimDepositBonus={() => void handleClaimDepositBonus()}
            me={me}
            onPromoOpened={(result) => {
              setMe((prev) =>
                prev
                  ? {
                      ...prev,
                      balance: result.newBalance,
                      inventoryCount:
                        result.prize.type === 'NFT' ? prev.inventoryCount + 1 : prev.inventoryCount,
                    }
                  : null,
              )
              void refreshMe()
            }}
            onOpenTournament={() => handleTab('tournament')}
          />
        )}

        {tab === 'tasks' && (
          <TasksPage
            balance={me?.balance ?? 0}
            onBalanceChange={(newBalance) =>
              setMe((prev) => (prev ? { ...prev, balance: newBalance } : null))
            }
          />
        )}

        {tab === 'tournament' && (
          <TournamentPage
            isBetaMode={me?.isBetaMode ?? false}
            isAdmin={me?.isAdmin === true}
            adminProfile={me ? { username: me.username, firstName: me.firstName, photoUrl: me.photoUrl } : null}
          />
        )}

        {tab === 'inventory' && (
          <InventoryModal
            variant="page"
            onClose={() => setTab('games')}
            onBalanceChange={(newBalance) =>
              setMe((prev) => (prev ? { ...prev, balance: newBalance } : null))
            }
            onCountChange={(newCount) =>
              setMe((prev) => (prev ? { ...prev, inventoryCount: newCount } : null))
            }
          />
        )}

        {tab === 'profile' && (
          <section className="profile">
            {!me ? (
              <div className="app__loading">Профиль недоступен</div>
            ) : (
              <>
                <div className="profile__card glass-card">
                  {userPhoto ? (
                    <img
                      className="profile__avatar"
                      src={userPhoto}
                      alt=""
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="profile__avatar profile__avatar--placeholder" aria-hidden="true">
                      {userName.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div className="profile__name">{userName}</div>
                  <div className="profile__username">
                    {me.username ? `@${me.username}` : 'username не задан'}
                  </div>
                </div>

                <div className="profile__rows">
                  <div className="profile__row">
                    <span>Telegram ID</span>
                    <strong>{me.id}</strong>
                  </div>
                  <div className="profile__row">
                    <span>Баланс</span>
                    <strong className="inline-flex items-center gap-1">
                      <Star size={14} className="text-[#FFD700]" fill="currentColor" />
                      {me.balance}
                    </strong>
                  </div>
                  <div className="profile__row">
                    <span>Gram-баланс</span>
                    <strong>{me.gramBalance.toFixed(4)} Gram</strong>
                  </div>
                  <div className="profile__row">
                    <span>Crypto-баланс</span>
                    <strong>${me.cryptoBalance.toFixed(2)} USD</strong>
                  </div>
                  <div className="profile__row">
                    <span>NFT в инвентаре</span>
                    <strong>{me.inventoryCount}</strong>
                  </div>
                  <div className="profile__row">
                    <span>TON-кошелёк</span>
                    <strong>{connected ? walletLabel : 'не подключён'}</strong>
                  </div>
                  <div className="profile__row">
                    <span>В игре с</span>
                    <strong>{new Date(me.createdAt).toLocaleDateString('ru-RU')}</strong>
                  </div>
                </div>

                <button type="button" className="gold-btn py-3.5" onClick={openDeposit}>
                  Пополнить баланс
                </button>

                <button
                  type="button"
                  className="ghost-btn py-3.5 text-sm"
                  onClick={connected ? handleDisconnect : handleConnect}
                >
                  {connected ? 'Отключить кошелёк' : 'Подключить кошелёк'}
                </button>

                <label className="glass-card flex cursor-pointer items-center justify-between gap-3 p-3.5">
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-white">
                      Бета-режим (Только для тестов)
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-gray-400">
                      Открытия бесплатны, но звёзды и NFT не начисляются. PvP, продажа и вывод отключены.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-violet-500"
                    checked={me.isBetaMode}
                    disabled={betaModeSaving}
                    onChange={(event) => void handleBetaModeChange(event.currentTarget.checked)}
                    aria-label="Бета-режим"
                  />
                </label>

                <button
                  type="button"
                  className="ghost-btn flex items-center justify-center gap-2 py-3.5 text-sm"
                  onClick={() => {
                    const url = 'https://t.me/GiftRollSuportbot'
                    const webApp = (window as any).Telegram?.WebApp
                    if (webApp?.openTelegramLink) {
                      webApp.openTelegramLink(url)
                    } else {
                      window.open(url, '_blank', 'noopener')
                    }
                  }}
                >
                  <LifeBuoy size={16} className="text-[#8A2BE2]" />
                  Поддержка
                </button>

                <ReferralPage />

                <section className="glass-card flex flex-col gap-2.5 p-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="m-0 text-[13px] font-extrabold uppercase tracking-wider text-gray-400">
                      История операций
                    </h3>
                    {txLoading && <span className="text-[11px] text-gray-500">Загрузка…</span>}
                  </div>

                  {!txLoading && transactions.length === 0 && (
                    <p className="m-0 text-xs text-gray-500">Операций пока нет</p>
                  )}

                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                    {transactions.map((tx) => {
                      const income = tx.amount > 0
                      return (
                        <li
                          key={tx.id}
                          className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-black/30 px-3 py-2"
                        >
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                              income ? 'bg-emerald-500/15' : 'bg-red-500/15'
                            }`}
                            aria-hidden="true"
                          >
                            {income ? (
                              <ArrowDown size={14} className="text-emerald-400" />
                            ) : (
                              <ArrowUp size={14} className="text-red-400" />
                            )}
                          </span>

                          <div className="min-w-0 flex-1">
                            <p className="m-0 truncate text-[13px] font-bold text-white">
                              {tx.details || tx.type}
                            </p>
                            <p className="m-0 text-[10px] text-gray-500">
                              {new Date(tx.createdAt).toLocaleString('ru-RU', {
                                day: '2-digit',
                                month: '2-digit',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                          </div>

                          <span
                            className={`shrink-0 text-[13px] font-extrabold ${
                              income ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {income ? '+' : ''}
                            {formatCurrency(tx.amount, tx.currency)}
                          </span>
                        </li>
                      )
                    })}
                  </ul>

                  {!txLoading && transactions.length >= txLimit && (
                    <button
                      type="button"
                      className="ghost-btn py-2 text-xs"
                      onClick={() => void loadTransactions(txLimit + 30)}
                    >
                      Показать ещё
                    </button>
                  )}
                </section>
              </>
            )}
          </section>
        )}

        {tab === 'admin' && me?.isAdmin === true && <AdminPage />}

        {tab === 'deposit' && (
          <DepositPage
            balance={me?.balance ?? 0}
            gramBalance={me?.gramBalance ?? 0}
            cryptoBalance={me?.cryptoBalance ?? 0}
            userId={me?.id ?? null}
            onRefreshMe={refreshMe}
            onBack={closeDeposit}
          />
        )}
      </main>

      <nav
        className="fixed bottom-[calc(8px+env(safe-area-inset-bottom))] left-1/2 z-[900] flex w-[calc(100%-16px)] max-w-[414px] -translate-x-1/2 items-stretch gap-0.5 rounded-[26px] border border-white/10 bg-[#17131f]/95 px-1.5 py-2 shadow-[0_12px_38px_rgba(0,0,0,0.5)] backdrop-blur-xl"
        aria-label="Навигация"
      >
        {TABS.filter((item) => item.id !== 'admin' || me?.isAdmin === true).map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          const isTournament = item.id === 'tournament'
          return (
            <button
              key={item.id}
              type="button"
              className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 py-0.5 text-[9px] font-extrabold tracking-tight transition-colors duration-150 ${active ? 'text-white' : 'text-gray-400 hover:text-gray-100'}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => handleTab(item.id)}
            >
              <span className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-200 ${active ? '-translate-y-1.5 scale-105 bg-gradient-to-br from-[#FFE866] via-[#FFD700] to-[#FFA500] text-[#1a1400] shadow-[0_4px_18px_rgba(255,190,0,0.45)] ring-1 ring-white/25' : isTournament ? 'text-sky-200' : 'text-gray-400'}`}>
                <Icon size={19} strokeWidth={active ? 2.5 : 2} />
                {isTournament && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-[#17131f] bg-[#8A2BE2] text-white shadow-[0_0_10px_rgba(138,43,226,0.55)]">
                    <Snowflake size={9} />
                  </span>
                )}
              </span>
              <span className={`block max-w-full truncate leading-none ${active ? 'text-white' : isTournament ? 'text-sky-200/80' : 'text-gray-400'}`}>
                {item.label}
              </span>
            </button>
          )
        })}
      </nav>

      {activeCase && (
        <RouletteModal
          caseItem={activeCase}
          currency={activeCaseCurrency}
          conversionFactor={currencyFactor(activeCaseCurrency, depositRates)}
          isBetaMode={me?.isBetaMode ?? false}
          onClose={() => void closeRoulette()}
          onOpen={(count) => openCaseBatch(activeCase, count, activeCaseCurrency)}
        />
      )}

      {showInventory && tab !== 'inventory' && (
        <InventoryModal
          onClose={() => setShowInventory(false)}
          onBalanceChange={(newBalance) =>
            setMe((prev) => (prev ? { ...prev, balance: newBalance } : null))
          }
          onCountChange={(newCount) =>
            setMe((prev) => (prev ? { ...prev, inventoryCount: newCount } : null))
          }
        />
      )}

      {showPromo && (
        <DailyBonusPromo
          onClose={() => setShowPromo(false)}
          onStart={() => {
            setTab('games')
            if (readRoute() !== null) {
              writeRoute(null)
            }
            setShowFreeCase(true)
          }}
        />
      )}

      {showFreeCase && (
        <FreeCaseModal
          onClose={() => {
            tapFeedback('light')
            setShowFreeCase(false)
          }}
          onClaimed={handleDailyBonusClaimed}
          onMonthlyClaimed={handleMonthlyStoryCaseClaimed}
          dailyAvailable={me?.dailyBonusAvailable ?? false}
          dailyAvailableAt={me?.dailyBonusAvailableAt ?? null}
        />
      )}

      {showDailyBonus && dailyBonusPrize && (
        <DailyBonusModal
          winningPrize={dailyBonusPrize}
          source={dailyBonusSource}
          notice={dailyBonusNotice}
          onClose={() => {
            setShowDailyBonus(false)
            setDailyBonusPrize(null)
            setDailyBonusNotice(null)
            void refreshMe()
          }}
        />
      )}
        </div>
      </div>
    </div>
  )
}

export default App
