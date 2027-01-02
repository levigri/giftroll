import { useState } from 'react'
import {
  Bomb,
  ChevronLeft,
  ChevronRight,
  Dices,
  Gauge,
  Package,
  Snowflake,
  Sparkles,
  Swords,
} from 'lucide-react'
import type { CaseItem, GameCurrency, MeResponse, PromoOpenResponse } from '../api/types'
import CasesPage from './CasesPage'
import UpgraderPage from './UpgraderPage'
import PvpPage from './PvpPage'
import MinesPage from './MinesPage'
import SlotsPage from './SlotsPage'
import RaidPage from './RaidPage'
import IceArenaPage from './IceArenaPage'
import { tapFeedback } from '../telegram'

export type GamesTab = 'cases' | 'upgrader' | 'pvp' | 'mines' | 'slots'

type GamesScreen = 'home' | GamesTab | 'pvp-menu' | 'raid' | 'ice'
type PvpGameId = 'pvp' | 'raid' | 'ice'

const PVP_GAMES: { id: PvpGameId; label: string; subtitle: string; icon: typeof Swords }[] = [
  { id: 'pvp', label: 'ПВП', subtitle: 'Дуэль со ставками', icon: Swords },
  { id: 'raid', label: 'Рейд', subtitle: 'Общий банк и приз', icon: Sparkles },
  { id: 'ice', label: 'Айс Арена', subtitle: 'Шайба и зоны', icon: Snowflake },
]

export interface GamesPageProps {
  balance: number
  gameCurrency: GameCurrency
  conversionFactor: number
  onCurrencyChange: (currency: GameCurrency) => void
  onCurrencyLockChange: (locked: boolean) => void
  onRefreshMe: () => Promise<void> | void
  onBalanceChange: (currency: GameCurrency, newBalance: number) => void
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
  onOpenTournament: () => void
  onOpenDeposit?: () => void
  me: MeResponse | null
}

const WINTER_BANNER_END_AT = Date.parse('2026-12-31T19:00:00.000Z')

/** Состояние бонусных кейсов в сетке кейсов. */
export interface BonusState {
  dailyAvailable: boolean
  /** Когда откроется следующий ежедневный кейс; null — если уже доступен. */
  dailyAvailableAt: string | null
}

/** Вкладка «Игры»: сетка карточек игр и переходы внутрь каждой игры. */
export default function GamesPage({
  balance,
  gameCurrency,
  conversionFactor,
  onCurrencyChange,
  onCurrencyLockChange,
  onRefreshMe,
  onBalanceChange,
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
  onOpenTournament,
  onOpenDeposit,
  me,
}: GamesPageProps) {
  const [screen, setScreen] = useState<GamesScreen>('home')
  const winterSeasonIsActive = Date.now() < WINTER_BANNER_END_AT
  const isBetaMode = me?.isBetaMode ?? false
  const inPvpGame = screen === 'pvp' || screen === 'raid' || screen === 'ice'

  const goHome = () => {
    tapFeedback('light')
    setScreen('home')
  }

  const go = (next: GamesScreen) => {
    tapFeedback('light')
    setScreen(next)
  }

  if (screen === 'home') {
    return (
      <div className="flex flex-col gap-3">
        {/* Главный баннер: UPGRADE */}
        <button
          type="button"
          onClick={() => go('upgrader')}
          className="gr-card-enter gr-card-sheen group relative isolate flex h-[120px] w-full items-end overflow-hidden rounded-[24px] border border-amber-300/45 p-4 text-left shadow-[0_14px_34px_rgba(234,179,8,0.22)] transition duration-200 hover:-translate-y-0.5 hover:border-amber-200/70 active:scale-[.98]"
          style={{ animationDelay: '0ms' }}
        >
          <img
            src="/ui/card-upgrade.jpg"
            alt=""
            aria-hidden="true"
            className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#1a1103]/90 via-[#1a1103]/45 to-transparent" />
          <div className="relative flex w-full items-end justify-between gap-3">
            <div className="flex flex-col items-start gap-1">
              <span className="rounded-full border border-amber-200/35 bg-amber-400/20 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-amber-100 backdrop-blur-sm">
                До 80% шанса
              </span>
              <span className="text-[30px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_4px_12px_rgba(0,0,0,0.65)]">
                UPGRADE
              </span>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black/35 text-white backdrop-blur-md transition group-hover:translate-x-0.5 group-hover:bg-amber-400 group-hover:text-[#1a1400]">
              <ChevronRight size={18} strokeWidth={2.6} />
            </span>
          </div>
        </button>

        {/* PvP-арена: Рейд и Айс Арена остаются внутри PvP */}
        <button
          type="button"
          onClick={() => go('pvp-menu')}
          className="gr-card-enter gr-card-sheen group relative isolate flex h-[126px] w-full items-end overflow-hidden rounded-[24px] border border-indigo-300/35 p-4 text-left shadow-[0_14px_34px_rgba(79,70,229,0.22)] transition duration-200 hover:-translate-y-0.5 hover:border-indigo-200/60 active:scale-[.98]"
          style={{ animationDelay: '70ms' }}
        >
          <img
            src="/ui/card-pvp.jpg"
            alt=""
            aria-hidden="true"
            className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
            style={{ animationDelay: '-1.5s' }}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0e0c1f]/90 via-[#0e0c1f]/45 to-transparent" />
          <div className="relative flex w-full items-end justify-between gap-3">
            <div className="flex flex-col items-start gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full border border-indigo-200/30 bg-black/45 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-indigo-100 backdrop-blur-sm">
                  Комиссия 5%
                </span>
                <span className="rounded-full border border-white/15 bg-black/40 px-2 py-0.5 text-[9px] font-extrabold text-gray-200 backdrop-blur-sm">
                  ПВП · Рейд · Айс Арена
                </span>
              </div>
              <span className="text-[28px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_4px_12px_rgba(0,0,0,0.65)]">
                PVP Арена
              </span>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black/35 text-white backdrop-blur-md transition group-hover:translate-x-0.5 group-hover:bg-indigo-400 group-hover:text-white">
              <ChevronRight size={18} strokeWidth={2.6} />
            </span>
          </div>
        </button>

        {/* Сетка: КЕЙСЫ и СЛОТЫ */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => go('cases')}
            className="gr-card-enter gr-card-sheen group relative isolate flex h-[152px] flex-col justify-between overflow-hidden rounded-[22px] border border-fuchsia-300/35 p-3.5 text-left shadow-[0_12px_30px_rgba(192,38,211,0.24)] transition duration-200 hover:-translate-y-0.5 hover:border-fuchsia-200/60 active:scale-[.98]"
            style={{ animationDelay: '150ms' }}
          >
            <img
              src="/ui/card-cases.jpg"
              alt=""
              aria-hidden="true"
              className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
              style={{ animationDelay: '-2.8s' }}
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#190924]/92 via-[#190924]/30 to-[#190924]/45" />
            <div className="relative flex w-full items-start justify-between">
              {bonus.dailyAvailable ? (
                <span className="gr-badge-pulse rounded-full bg-white px-2 py-0.5 text-[8.5px] font-black uppercase tracking-wide text-[#1c0c2b] shadow">
                  Бесплатный
                </span>
              ) : (
                <span className="rounded-full border border-white/15 bg-black/40 px-2 py-0.5 text-[8.5px] font-extrabold uppercase tracking-wider text-fuchsia-100 backdrop-blur-sm">
                  Подарки
                </span>
              )}
            </div>
            <div className="relative flex items-end justify-between gap-1">
              <div>
                <span className="block text-[22px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.65)]">
                  Кейсы
                </span>
                <span className="mt-1 block text-[10px] font-bold text-fuchsia-100/80">
                  NFT и звёзды
                </span>
              </div>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/40 text-white backdrop-blur-sm">
                <ChevronRight size={14} />
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => go('slots')}
            className="gr-card-enter gr-card-sheen group relative isolate flex h-[152px] flex-col justify-between overflow-hidden rounded-[22px] border border-sky-300/35 p-3.5 text-left shadow-[0_12px_30px_rgba(14,165,233,0.22)] transition duration-200 hover:-translate-y-0.5 hover:border-sky-200/60 active:scale-[.98]"
            style={{ animationDelay: '210ms' }}
          >
            <img
              src="/ui/card-slots.jpg"
              alt=""
              aria-hidden="true"
              className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
              style={{ animationDelay: '-4.2s' }}
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#091224]/92 via-[#091224]/30 to-[#091224]/45" />
            <div className="relative flex w-full items-start justify-between">
              <span className="rounded-full border border-sky-200/25 bg-black/40 px-2 py-0.5 text-[8.5px] font-extrabold uppercase tracking-wider text-sky-100 backdrop-blur-sm">
                Каскады
              </span>
            </div>
            <div className="relative flex items-end justify-between gap-1">
              <div>
                <span className="block text-[22px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.65)]">
                  Слоты
                </span>
                <span className="mt-1 block text-[10px] font-bold text-sky-100/80">
                  Фриспины и x
                </span>
              </div>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/40 text-white backdrop-blur-sm">
                <ChevronRight size={14} />
              </span>
            </div>
          </button>
        </div>

        {/* Мины — широкая изумрудная карточка с 3D-иллюстрацией */}
        <button
          type="button"
          onClick={() => go('mines')}
          className="gr-card-enter gr-card-sheen group relative isolate flex h-[106px] w-full items-end overflow-hidden rounded-[22px] border border-emerald-300/35 p-4 text-left shadow-[0_12px_30px_rgba(16,185,129,0.18)] transition duration-200 hover:-translate-y-0.5 hover:border-emerald-200/60 active:scale-[.98]"
          style={{ animationDelay: '260ms' }}
        >
          <img
            src="/ui/card-mines.jpg"
            alt=""
            aria-hidden="true"
            className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
            style={{ animationDelay: '-0.8s' }}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#071510]/92 via-[#071510]/50 to-transparent" />
          <div className="relative flex w-full items-end justify-between gap-3">
            <div>
              <span className="block text-[24px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.65)]">
                Мины
              </span>
              <span className="mt-1 block text-[11px] font-bold text-emerald-100/80">
                Поле, множители и мгновенный кэшаут
              </span>
            </div>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/40 text-emerald-200 backdrop-blur-sm transition group-hover:translate-x-0.5">
              <ChevronRight size={16} />
            </span>
          </div>
        </button>

        {winterSeasonIsActive && (
          <button
            type="button"
            onClick={onOpenTournament}
            className="gr-card-enter group relative isolate flex w-full items-center gap-3 overflow-hidden rounded-2xl border border-sky-200/20 bg-[radial-gradient(ellipse_at_90%_10%,rgba(117,197,255,.2),transparent_48%),linear-gradient(120deg,rgba(12,45,47,.92),rgba(16,29,47,.95)_58%,rgba(31,22,48,.95))] px-3.5 py-2.5 text-left transition hover:border-sky-100/40 active:scale-[.99]"
            style={{ animationDelay: '310ms' }}
          >
            <span aria-hidden="true" className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-100/20 bg-sky-100/10 text-sky-200">
              <Snowflake size={18} className="gr-dial-spin-slow" />
            </span>
            <span className="relative min-w-0 flex-1">
              <span className="block text-[9px] font-extrabold uppercase tracking-[.16em] text-sky-200/70">Зимний турнир</span>
              <span className="block truncate text-sm font-extrabold text-white">Собирай снежинки</span>
            </span>
            <span className="relative flex shrink-0 items-center gap-1 rounded-xl border border-sky-100/20 bg-sky-100/10 px-2.5 py-1.5 text-[10px] font-extrabold text-sky-50">
              Открыть <ChevronRight size={12} />
            </span>
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={inPvpGame ? () => go('pvp-menu') : goHome}
          className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-extrabold text-gray-200 transition active:scale-95"
        >
          <ChevronLeft size={14} /> {inPvpGame ? 'PvP' : 'Все игры'}
        </button>
        {screen === 'cases' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Package size={14} /> Кейсы</span>}
        {screen === 'upgrader' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Gauge size={14} /> Апгрейдер</span>}
        {screen === 'mines' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Bomb size={14} /> Мины</span>}
        {screen === 'slots' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Dices size={14} /> Слоты</span>}
        {screen === 'pvp-menu' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Swords size={14} /> PVP Арена</span>}
        {screen === 'pvp' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Swords size={14} /> ПВП</span>}
        {screen === 'raid' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Sparkles size={14} /> Рейд</span>}
        {screen === 'ice' && <span className="flex items-center gap-1.5 text-xs font-extrabold text-white"><Snowflake size={14} /> Айс Арена</span>}
      </div>

      {screen === 'pvp-menu' && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            {PVP_GAMES.filter((item) => item.id !== 'ice').map((item, index) => {
              const Icon = item.icon
              const isRaid = item.id === 'raid'
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => go(item.id)}
                  className={`gr-card-enter gr-card-sheen group relative isolate flex h-[104px] flex-col justify-between overflow-hidden rounded-[22px] border p-3.5 text-left transition duration-200 hover:-translate-y-0.5 active:scale-[.98] ${
                    isRaid
                      ? 'border-rose-300/35 shadow-[0_12px_30px_rgba(244,63,114,0.22)]'
                      : 'border-indigo-300/35 shadow-[0_12px_30px_rgba(79,70,229,0.22)]'
                  }`}
                  style={{ animationDelay: `${index * 60}ms` }}
                >
                  {!isRaid && (
                    <img
                      src="/ui/card-pvp.jpg"
                      alt=""
                      aria-hidden="true"
                      className="gr-card-art pointer-events-none absolute inset-0 h-full w-full object-cover"
                    />
                  )}
                  {isRaid && <span aria-hidden="true" className="gr-sunburst-raid pointer-events-none absolute inset-0" />}
                  <div
                    className={`pointer-events-none absolute inset-0 bg-gradient-to-t ${
                      isRaid ? 'from-[#260b18]/90 via-[#260b18]/25 to-transparent' : 'from-[#0e0c1f]/90 via-[#0e0c1f]/25 to-transparent'
                    }`}
                  />
                  <div className="relative flex w-full items-start justify-between">
                    <span className={`flex h-8 w-8 items-center justify-center rounded-xl border backdrop-blur-sm ${isRaid ? 'border-rose-200/30 bg-rose-500/25 text-rose-50' : 'border-indigo-200/30 bg-indigo-500/25 text-indigo-50'}`}>
                      <Icon size={16} />
                    </span>
                    <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-black/40 text-white backdrop-blur-sm transition group-hover:translate-x-0.5">
                      <ChevronRight size={14} />
                    </span>
                  </div>
                  <div className="relative w-full">
                    <span className="block text-[20px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.65)]">
                      {item.label}
                    </span>
                    <span className={`mt-1 block text-[10px] font-bold ${isRaid ? 'text-rose-100/80' : 'text-indigo-100/80'}`}>
                      {item.subtitle}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>

          {PVP_GAMES.filter((item) => item.id === 'ice').map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => go(item.id)}
                className="gr-card-enter gr-card-sheen group relative isolate flex h-[86px] w-full items-end overflow-hidden rounded-[22px] border border-sky-300/35 p-3.5 text-left shadow-[0_12px_30px_rgba(14,165,233,0.22)] transition duration-200 hover:-translate-y-0.5 hover:border-sky-200/60 active:scale-[.98]"
                style={{ animationDelay: '120ms' }}
              >
                <span aria-hidden="true" className="gr-sunburst-games pointer-events-none absolute inset-0" />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0a182b]/90 via-[#0a182b]/35 to-transparent" />
                <div className="relative flex w-full items-end justify-between gap-3">
                  <div>
                    <span className="block text-[21px] font-black uppercase leading-none tracking-tight text-white drop-shadow-[0_3px_10px_rgba(0,0,0,0.65)]">
                      {item.label}
                    </span>
                    <span className="mt-1 block text-[10px] font-bold text-sky-100/80">
                      {item.subtitle}
                    </span>
                  </div>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black/35 text-sky-100 backdrop-blur-md transition group-hover:translate-x-0.5">
                    <Icon size={16} />
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {screen === 'cases' && (
          <CasesPage
            cases={cases}
            loading={loading}
            onOpenCase={onOpenCase}
            connected={connected}
            walletLabel={walletLabel}
            connectionRestored={connectionRestored}
            onConnect={onConnect}
            bonus={bonus}
            onOpenFreeCase={onOpenFreeCase}
            onClaimDepositBonus={onClaimDepositBonus}
            onPromoOpened={onPromoOpened}
            me={me}
            gameCurrency={gameCurrency}
            conversionFactor={conversionFactor}
          />
        )}

        {screen === 'upgrader' && (
          <UpgraderPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            isBetaMode={isBetaMode}
            onRefreshMe={onRefreshMe}
            onBalanceChange={(newBalance) => onBalanceChange(gameCurrency, newBalance)}
          />
        )}

        {screen === 'mines' && (
          <MinesPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            isBetaMode={isBetaMode}
            onRefreshMe={onRefreshMe}
            onBalanceChange={(newBalance) => onBalanceChange(gameCurrency, newBalance)}
            onCurrencyChange={onCurrencyChange}
            onCurrencyLockChange={onCurrencyLockChange}
          />
        )}

        {screen === 'slots' && (
          <SlotsPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            isBetaMode={isBetaMode}
            onRefreshMe={onRefreshMe}
            onBalanceChange={(newBalance) => onBalanceChange(gameCurrency, newBalance)}
            onCurrencyChange={onCurrencyChange}
            onCurrencyLockChange={onCurrencyLockChange}
            onOpenDeposit={onOpenDeposit}
          />
        )}

        {screen === 'pvp' && (
          <PvpPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            onRefreshMe={onRefreshMe}
            onBalanceChange={onBalanceChange}
            onCurrencyLock={onCurrencyLockChange}
            onCurrencyChange={onCurrencyChange}
            isBetaMode={isBetaMode}
          />
        )}

        {screen === 'raid' && (
          <RaidPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            isBetaMode={isBetaMode}
            onRefreshMe={onRefreshMe}
            onBalanceChange={(newBalance) => onBalanceChange(gameCurrency, newBalance)}
            onCurrencyLockChange={onCurrencyLockChange}
          />
        )}

        {screen === 'ice' && (
          <IceArenaPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            isBetaMode={isBetaMode}
            onRefreshMe={onRefreshMe}
            onBalanceChange={onBalanceChange}
            onCurrencyLock={onCurrencyLockChange}
            onCurrencyChange={onCurrencyChange}
          />
        )}
      </div>
    </div>
  )
}
