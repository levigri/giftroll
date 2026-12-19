import { useState } from 'react'
import { Bomb, ChevronRight, Gauge, Package, Snowflake, Swords } from 'lucide-react'
import type { CaseItem, GameCurrency, MeResponse, PromoOpenResponse } from '../api/types'
import CasesPage from './CasesPage'
import UpgraderPage from './UpgraderPage'
import PvpPage from './PvpPage'
import MinesPage from './MinesPage'
import { tapFeedback } from '../telegram'

export type GamesTab = 'cases' | 'upgrader' | 'pvp' | 'mines'

const GAME_TABS: { id: GamesTab; icon: typeof Package; label: string }[] = [
  { id: 'cases', icon: Package, label: 'Кейсы' },
  { id: 'upgrader', icon: Gauge, label: 'Апгрейдер' },
  { id: 'pvp', icon: Swords, label: 'PvP' },
  { id: 'mines', icon: Bomb, label: 'Мины' },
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
  me: MeResponse | null
}

const WINTER_BANNER_END_AT = Date.parse('2026-12-31T19:00:00.000Z')

/** Состояние бонусных кейсов в сетке кейсов. */
export interface BonusState {
  dailyAvailable: boolean
  /** Когда откроется следующий ежедневный кейс; null — если уже доступен. */
  dailyAvailableAt: string | null
}

/** Вкладка «Игры»: кейсы, апгрейдер и PvP под общим переключателем. */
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
  me,
}: GamesPageProps) {
  const [game, setGame] = useState<GamesTab>('cases')
  const winterSeasonIsActive = Date.now() < WINTER_BANNER_END_AT

  return (
    <div className="flex flex-col gap-3.5">
      {winterSeasonIsActive && (
        <button
          type="button"
          onClick={onOpenTournament}
          className="group relative isolate flex w-full items-center gap-3 overflow-hidden rounded-2xl border border-sky-200/25 bg-[radial-gradient(ellipse_at_90%_10%,rgba(117,197,255,.24),transparent_48%),linear-gradient(120deg,rgba(12,45,47,.96),rgba(16,29,47,.98)_58%,rgba(31,22,48,.98))] px-3 py-3 text-left shadow-[0_10px_28px_rgba(23,103,130,.12)] transition hover:border-sky-100/40 active:scale-[.99]"
        >
          <span aria-hidden="true" className="pointer-events-none absolute -right-3 -top-7 text-[76px] opacity-[0.07]">🎄</span>
          <Snowflake aria-hidden="true" className="pointer-events-none absolute right-20 top-2 h-5 w-5 text-sky-100/20" />
          <span aria-hidden="true" className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-sky-100/20 bg-sky-100/10 text-xl shadow-[inset_0_0_16px_rgba(134,211,255,.08)]">🎄</span>
          <span className="relative min-w-0 flex-1">
            <span className="mb-0.5 flex items-center gap-1 text-[9px] font-extrabold uppercase tracking-[.16em] text-sky-200/70"><Snowflake size={11} /> Зимнее событие</span>
            <span className="block truncate text-sm font-extrabold text-white">Собирай снежинки</span>
            <span className="mt-0.5 block truncate text-[10px] font-medium text-sky-100/55">Турнир и новогодние призы до 1 января</span>
          </span>
          <span className="relative flex shrink-0 items-center gap-1 rounded-xl border border-sky-100/20 bg-sky-100/10 px-2.5 py-2 text-[10px] font-extrabold text-sky-50 transition group-hover:bg-sky-100/15">Турнир <ChevronRight size={13} /></span>
          <span aria-hidden="true" className="pointer-events-none absolute left-7 top-0 h-px w-[60%] bg-gradient-to-r from-emerald-200/0 via-emerald-200/40 to-rose-200/0" />
        </button>
      )}
      <div
        className="grid grid-cols-4 gap-1 rounded-2xl border border-white/10 bg-white/5 p-1 backdrop-blur-md"
        role="tablist"
        aria-label="Игры"
      >
        {GAME_TABS.map((item) => {
          const Icon = item.icon
          const active = game === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-extrabold transition duration-150 ${
                active
                  ? 'border-[#8A2BE2] bg-[#8A2BE2]/25 text-white shadow-violet'
                  : 'border-transparent text-gray-400 hover:border-[#8A2BE2]/40 hover:text-white'
              }`}
              onClick={() => {
                if (game === item.id) {
                  return
                }
                tapFeedback('light')
                setGame(item.id)
              }}
            >
              <Icon size={14} />
              <span className="truncate">{item.label}</span>
            </button>
          )
        })}
      </div>

      <div className="flex flex-col gap-3">
        {game === 'cases' && (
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

        {game === 'upgrader' && (
          <UpgraderPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            isBetaMode={me?.isBetaMode ?? false}
            onRefreshMe={onRefreshMe}
            onBalanceChange={(newBalance) => onBalanceChange(gameCurrency, newBalance)}
          />
        )}

        {game === 'pvp' && (
          <PvpPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            onRefreshMe={onRefreshMe}
            onBalanceChange={onBalanceChange}
            onCurrencyLock={onCurrencyLockChange}
            onCurrencyChange={onCurrencyChange}
            isBetaMode={me?.isBetaMode ?? false}
          />
        )}

        {game === 'mines' && (
          <MinesPage
            balance={balance}
            currency={gameCurrency}
            conversionFactor={conversionFactor}
            isBetaMode={me?.isBetaMode ?? false}
            onRefreshMe={onRefreshMe}
            onBalanceChange={(newBalance) => onBalanceChange(gameCurrency, newBalance)}
            onCurrencyChange={onCurrencyChange}
            onCurrencyLockChange={onCurrencyLockChange}
          />
        )}
      </div>
    </div>
  )
}
