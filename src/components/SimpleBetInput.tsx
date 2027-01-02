import type { GameCurrency } from '../api/types'
import { formatCurrency, roundCurrency } from '../utils/gameCurrency'

export interface SimpleBetInputProps {
  currency: GameCurrency
  balance: number
  betDraft: string
  onBetDraftChange: (raw: string) => void
  minBet: number
  maxBet: number
  disabled?: boolean
  hint?: string
}

/** Поле ставки с быстрыми кнопками — как в «Минах». */
export default function SimpleBetInput({
  currency,
  balance,
  betDraft,
  onBetDraftChange,
  minBet,
  maxBet,
  disabled = false,
  hint,
}: SimpleBetInputProps) {
  const parsed = Number(betDraft)
  const current = Number.isFinite(parsed) ? parsed : 0

  const setTo = (amount: number) => {
    onBetDraftChange(String(roundCurrency(Math.max(0, amount), currency)))
  }

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-black/25 p-2.5">
      <div className="mb-2 flex items-baseline justify-between">
        <p className="m-0 text-[10px] font-bold uppercase tracking-wide text-gray-500">Ставка</p>
        <p className="m-0 text-[10px] font-bold text-gray-400">
          Баланс: <span className="text-white">{formatCurrency(balance, currency)}</span>
        </p>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          inputMode="decimal"
          aria-label="Сумма ставки"
          value={betDraft}
          disabled={disabled}
          onChange={(event) => {
            const raw = event.target.value
            if (/^\d*[.,]?\d*$/.test(raw)) onBetDraftChange(raw.replace(',', '.'))
          }}
          className="h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.05] px-3 text-sm font-extrabold text-white outline-none disabled:opacity-50"
        />
        <span className="shrink-0 text-xs font-extrabold text-gray-300">
          {currency === 'STARS' ? '⭐' : currency === 'GRAMS' ? 'Gram' : '$'}
        </span>
      </div>
      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setTo(minBet)}
          className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-extrabold text-gray-300 transition active:scale-95 disabled:opacity-40"
        >
          Мин
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setTo(current / 2)}
          className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-extrabold text-gray-300 transition active:scale-95 disabled:opacity-40"
        >
          ½
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setTo(current * 2)}
          className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-extrabold text-gray-300 transition active:scale-95 disabled:opacity-40"
        >
          ×2
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setTo(Math.min(maxBet, balance > 0 ? balance : maxBet))}
          className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-extrabold text-gray-300 transition active:scale-95 disabled:opacity-40"
        >
          Макс
        </button>
      </div>
      <p className="mb-0 mt-2 text-[10px] text-gray-500">
        Мин. ставка {formatCurrency(minBet, currency)}, макс. {formatCurrency(maxBet, currency)}.
        {hint ? ` ${hint}` : ''}
      </p>
    </div>
  )
}
