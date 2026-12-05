export interface DailyBonusPrize {
  id: string
  label: string // '10', '20', '50', 'NFT'
  emoji: string // '⭐', '⭐', '⭐', '🍦'
  amount: number // 10, 20, 50 — для NFT ставим 0
  chance: number // сумма шансов BALANCE-призов — 100%, для NFT 0
  type: 'BALANCE' | 'NFT'
}

export const MIN_DAILY_BONUS_STARS = 0.5

/** Текст записи в истории баланса за ежедневку — по нему же считается число получений. */
export const DAILY_BONUS_DETAILS = 'Ежедневный бонус'

/** Сколько получений ежедневки без единого пополнения ещё дают полный бонус. */
export const DAILY_BONUS_NO_DEPOSIT_LIMIT = 5

/** Фиксированный бонус до первого успешного пополнения. */
export const DAILY_BONUS_NO_DEPOSIT_PRIZE: DailyBonusPrize = {
  id: 'db-half',
  label: '0.5',
  emoji: '⭐',
  amount: 0.5,
  chance: 100,
  type: 'BALANCE',
}

/**
 * Пониженный бонус для аккаунтов, которые забрали ежедневку 5+ раз и ни разу
 * не пополняли баланс: дальше капает 0.1 ⭐ вместо 0.5 ⭐.
 * В общий пул не входит — выпасть случайно не может.
 */
export const DAILY_BONUS_NO_DEPOSIT_LOW_PRIZE: DailyBonusPrize = {
  id: 'db-01',
  label: '0.1',
  emoji: '⭐',
  amount: 0.1,
  chance: 100,
  type: 'BALANCE',
}

/** Пояснение, которое игрок видит вместе с урезанным бонусом. */
export const DAILY_BONUS_NO_DEPOSIT_NOTICE =
  'Шансы снижены: система записала аккаунт как бота — ежедневный бонус урезан до 0.1 ⭐. Пополни баланс хотя бы один раз, чтобы выйти из этого режима.'

export const dailyBonusPrizes: DailyBonusPrize[] = [
  { id: 'db-half', label: '0.5', emoji: '⭐', amount: 0.5, chance: 20, type: 'BALANCE' },
  { id: 'db-1', label: '1', emoji: '⭐', amount: 1, chance: 40, type: 'BALANCE' },
  { id: 'db-5', label: '5', emoji: '⭐', amount: 5, chance: 30, type: 'BALANCE' },
  { id: 'db-10', label: '10', emoji: '⭐', amount: 10, chance: 7, type: 'BALANCE' },
  { id: 'db-25', label: '25', emoji: '⭐', amount: 25, chance: 2.5, type: 'BALANCE' },
  { id: 'db-50', label: '50', emoji: '⭐', amount: 50, chance: 0.5, type: 'BALANCE' },
  // Декоративный NFT — chance = 0, никогда не выигрывает. Нужен только для отображения в ленте.
  { id: 'db-nft', label: 'NFT', emoji: '🍦', amount: 0, chance: 0, type: 'NFT' },
]

// Валидация при импорте: сумма chance по BALANCE-призам строго равна 100%. NFT не учитывается.
const sum = dailyBonusPrizes
  .filter((p) => p.type === 'BALANCE')
  .reduce((s, p) => s + p.chance, 0)

const belowMinimum = dailyBonusPrizes.find(
  (p) => p.type === 'BALANCE' && p.amount < MIN_DAILY_BONUS_STARS,
)

if (belowMinimum) {
  throw new Error(
    `[dailyBonus] Приз ${belowMinimum.id} меньше минимального бонуса ${MIN_DAILY_BONUS_STARS} ⭐`,
  )
}

if (Math.abs(sum - 100) > 0.001) {
  throw new Error(`[dailyBonus] Сумма chance должна быть 100, сейчас ${sum}`)
}
