import { useEffect, useState } from 'react'
import { Lock, Send, Star, X } from 'lucide-react'
import type { InventoryItem } from '../api/types'
import { getInventory, sellNft, withdrawNft } from '../api/client'
import { marketPriceFor, useMarketPrices } from '../api/marketPrices'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'
import { prizeImage } from '../utils/assets'
import AssetImage from './AssetImage'

export interface InventoryModalProps {
  onClose: () => void
  onBalanceChange: (newBalance: number) => void
  onCountChange: (newCount: number) => void
  /** 'modal' — оверлей поверх экрана, 'page' — содержимое вкладки «Инвентарь». */
  variant?: 'modal' | 'page'
}

export default function InventoryModal({
  onClose,
  onBalanceChange,
  onCountChange,
  variant = 'modal',
}: InventoryModalProps) {
  const isPage = variant === 'page'
  const marketPrices = useMarketPrices()
  const [items, setItems] = useState<InventoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  /** Предмет, по которому ждём подтверждения продажи. */
  const [confirmItem, setConfirmItem] = useState<InventoryItem | null>(null)
  /** Предмет, для которого подтверждают ручной вывод в Telegram. */
  const [withdrawItem, setWithdrawItem] = useState<InventoryItem | null>(null)
  /** Сообщение о зачисленных звёздах после продажи. */
  const [notice, setNotice] = useState<string | null>(null)
  /** Текущее время для обратного отсчёта блокировки вывода. */
  const [now, setNow] = useState(() => Date.now())

  /** Выплата за продажу: 95% от номинала, тот же расчёт, что на сервере. */
  const priceOf = (item: InventoryItem): number =>
    marketPriceFor(item.prizeName, item.prizePrice, marketPrices)
  const sellPriceOf = (item: InventoryItem): number => Math.floor(priceOf(item) * 0.95)

  const showNotice = (msg: string) => {
    setNotice(msg)
    setTimeout(() => {
      setNotice((current) => (current === msg ? null : current))
    }, 3000)
  }

  const showError = (msg: string) => {
    setError(msg)
    setTimeout(() => {
      setError((current) => (current === msg ? null : current))
    }, 3000)
  }

  const handleSellClick = (item: InventoryItem) => {
    tapFeedback('light')
    if (priceOf(item) <= 0) {
      errorFeedback()
      showError('Для этого подарка пока не определена цена продажи. Его можно вывести за комиссию.')
      return
    }
    const lockTime = item.lockUntil ? new Date(item.lockUntil).getTime() : Number.NaN
    if (!item.isExternal && Number.isFinite(lockTime) && lockTime > Date.now()) {
      const daysLeft = Math.ceil((lockTime - Date.now()) / (1000 * 60 * 60 * 24))
      errorFeedback()
      showError(
        item.isExternal
          ? `Продажа заблокирована на ${daysLeft} дн. Внешние NFT удерживаются 21 день с момента получения.`
          : `Продажа заблокирована на ${daysLeft} дн. Для NFT, выигранных на Telegram Stars, действует правило удержания.`,
      )
      return
    }

    setConfirmItem(item)
  }

  const handleWithdrawClick = (item: InventoryItem) => {
    tapFeedback('light')
    const lockTime = item.lockUntil ? new Date(item.lockUntil).getTime() : Number.NaN
    if (!item.isExternal && Number.isFinite(lockTime) && lockTime > Date.now()) {
      const daysLeft = Math.ceil((lockTime - Date.now()) / (1000 * 60 * 60 * 24))
      errorFeedback()
      showError(`Вывод заблокирован на ${daysLeft} дн. Для NFT, выигранных на Telegram Stars, действует правило удержания.`)
      return
    }
    const withdrawLockTime = item.withdrawLockUntil ? new Date(item.withdrawLockUntil).getTime() : Number.NaN
    if (Number.isFinite(withdrawLockTime) && withdrawLockTime > Date.now()) {
      errorFeedback()
      showError('Вывод пока заблокирован. Дождитесь окончания отсчёта.')
      return
    }

    setWithdrawItem(item)
  }

  const loadItems = async (showLoader = true) => {
    try {
      if (showLoader) setLoading(true)
      const res = await getInventory()
      setItems(res.items)
      onCountChange(res.items.length)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Не удалось загрузить инвентарь'
      showError(message)
    } finally {
      if (showLoader) setLoading(false)
    }
  }

  useEffect(() => {
    void loadItems()
  }, [])

  useEffect(() => {
    if (!items.some((item) => item.status === 'WITHDRAWAL_REQUESTED')) return
    const timer = window.setInterval(() => void loadItems(false), 15_000)
    return () => window.clearInterval(timer)
  }, [items])

  // Тикаем раз в секунду, пока у какого-то предмета идёт отсчёт до вывода.
  const hasWithdrawCountdown = items.some(
    (item) => item.withdrawLockUntil && new Date(item.withdrawLockUntil).getTime() > now,
  )
  useEffect(() => {
    if (!hasWithdrawCountdown) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hasWithdrawCountdown])

  const handleSell = async (item: InventoryItem) => {
    tapFeedback('medium')
    setBusyId(item.id)
    setConfirmItem(null)

    // Убираем из сетки сразу — после подтверждения предмет продан.
    const previous = items
    const nextItems = items.filter((i) => i.id !== item.id)
    setItems(nextItems)
    onCountChange(nextItems.length)

    try {
      const res = await sellNft(item.id)
      successFeedback()
      onBalanceChange(res.newBalance)
      showNotice(`Продано за ${res.soldFor} ⭐ — звёзды зачислены на баланс`)
    } catch (err: unknown) {
      errorFeedback()
      // Продажа не прошла — возвращаем предмет на место.
      setItems(previous)
      onCountChange(previous.length)
      const message = err instanceof Error ? err.message : 'Ошибка при продаже предмета'
      showError(message)
    } finally {
      setBusyId(null)
    }
  }

  const handleWithdraw = async (item: InventoryItem) => {
    tapFeedback('medium')
    setBusyId(item.id)
    setWithdrawItem(null)

    try {
      const result = await withdrawNft(item.id)
      if (!result.invoiceLink) throw new Error('Telegram не вернул ссылку на оплату')

      const webApp = (window as any).Telegram?.WebApp
      if (webApp?.openInvoice) {
        webApp.openInvoice(result.invoiceLink, (status: string) => {
          if (status === 'paid') {
            setWithdrawItem(null)
            successFeedback()
            showNotice('Оплата прошла. Заявка на вывод оформляется до 12 часов.')
            void loadItems()
          } else if (status === 'failed') {
            errorFeedback()
            showError('Не удалось оплатить вывод NFT. Попробуй ещё раз.')
          }
        })
      } else if (webApp?.openLink) {
        webApp.openLink(result.invoiceLink)
      } else {
        window.open(result.invoiceLink, '_blank', 'noopener')
      }
    } catch (err: unknown) {
      errorFeedback()
      const message = err instanceof Error ? err.message : 'Не удалось создать заявку на вывод'
      showError(message)
    } finally {
      setBusyId(null)
    }
  }

  const content = (
    <>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="m-0 text-xl font-extrabold text-white">Инвентарь</h2>
        {!isPage && (
          <button
            type="button"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-gray-400"
            onClick={onClose}
            aria-label="Закрыть"
          >
            <X size={18} />
          </button>
        )}
      </div>

      {error && (
        <div className="mb-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm font-semibold text-red-400">
          {error}
        </div>
      )}

      {notice && (
        <div className="mb-3 rounded-xl bg-emerald-500/15 px-3 py-2 text-sm font-semibold text-emerald-400">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-sm text-gray-400">Загрузка предметов...</div>
      ) : items.length === 0 ? (
        <div className="py-10 text-center text-sm text-gray-400">У тебя пока нет NFT-подарков</div>
      ) : (
        <div className="grid grid-cols-3 gap-2.5">
          {items.map((item) => {
            const marketPrice = priceOf(item)
            const sellPrice = sellPriceOf(item)
            const isBusy = busyId === item.id
            const lockTime = item.lockUntil ? new Date(item.lockUntil).getTime() : Number.NaN
            const daysLeft = Math.ceil((lockTime - Date.now()) / (1000 * 60 * 60 * 24))
            const isLocked = !item.isExternal && Number.isFinite(lockTime) && daysLeft > 0
            const withdrawLockTime = item.withdrawLockUntil ? new Date(item.withdrawLockUntil).getTime() : Number.NaN
            const withdrawLeftMs = Number.isFinite(withdrawLockTime) ? withdrawLockTime - now : 0
            const isWithdrawLocked = withdrawLeftMs > 0
            const withdrawLeftTotal = Math.max(0, Math.ceil(withdrawLeftMs / 1000))
            const withdrawLeftText = `${Math.floor(withdrawLeftTotal / 3600)}:${String(Math.floor((withdrawLeftTotal % 3600) / 60)).padStart(2, '0')}:${String(withdrawLeftTotal % 60).padStart(2, '0')}`

            return (
              <div
                key={item.id}
                className="flex flex-col items-center gap-1.5 rounded-2xl border border-white/10 bg-white/5 p-2.5 text-center backdrop-blur-md"
              >
                <AssetImage
                  src={prizeImage(item.prizeName, item.prizeEmoji)}
                  alt={item.prizeName}
                  className="h-14 w-14"
                  glow="rgba(138,43,226,0.5)"
                />
                <div className="w-full truncate text-[11px] font-bold text-white">{item.prizeName}</div>
                <div className={`text-[11px] font-bold ${marketPrice > 0 ? 'text-[#FFD700]' : 'text-gray-500'}`}>
                  {marketPrice > 0 ? `Маркет: ${marketPrice} ⭐` : 'Цена на маркете недоступна'}
                </div>
                {item.status === 'CLAIMED' ? (
                  <span className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-emerald-300/25 bg-emerald-400/10 px-1 py-1.5 text-[10px] font-bold text-emerald-300">
                    <Send size={11} /> Отправлен
                  </span>
                ) : item.status === 'SENT' ? (
                  <span className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-blue-300/25 bg-blue-400/10 px-1 py-1.5 text-[10px] font-bold text-blue-300">
                    <Send size={11} /> Отправляется
                  </span>
                ) : item.status === 'WITHDRAWAL_REQUESTED' ? (
                  <span className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-amber-300/25 bg-amber-400/10 px-1 py-1.5 text-[10px] font-bold text-amber-300">
                    <Lock size={11} /> На выводе (до 12 ч.)
                  </span>
                ) : (
                  <>
                    {isLocked && (
                      <span className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-red-400/25 bg-red-500/10 px-1 py-1.5 text-[10px] font-bold text-red-400">
                        <Lock size={11} /> Через {daysLeft} дн.
                      </span>
                    )}
                    {isWithdrawLocked && (
                      <span className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-amber-300/25 bg-amber-400/10 px-1 py-1.5 text-[10px] font-bold text-amber-300">
                        <Lock size={11} /> Вывод через {withdrawLeftText}
                      </span>
                    )}
                    <div className="grid w-full grid-cols-2 gap-1">
                      <button
                        type="button"
                        className="gold-btn w-full py-1.5 text-[10px] disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={isBusy || marketPrice <= 0}
                        onClick={() => handleSellClick(item)}
                      >
                        {isBusy ? '...' : marketPrice > 0 ? 'Продать' : 'Без цены'}
                      </button>
                      <button
                        type="button"
                        className="w-full rounded-lg border border-violet-400/35 bg-violet-400/10 py-1.5 text-[10px] font-bold text-violet-200 transition hover:bg-violet-400/20 disabled:opacity-50"
                        disabled={isBusy || isWithdrawLocked}
                        onClick={() => handleWithdrawClick(item)}
                      >
                        <span className="inline-flex items-center justify-center gap-1">
                          <Send size={10} /> Вывести
                        </span>
                      </button>
                    </div>
                  </>
                )}
                {item.status !== 'PENDING' && (
                  <span className="text-[9px] font-bold uppercase tracking-wide text-gray-500">
                    {sellPrice}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}

      {confirmItem && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Подтверждение продажи"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setConfirmItem(null)}
            aria-label="Отмена"
          />

          <div className="relative w-full max-w-[320px] rounded-2xl border border-white/10 bg-[#0B0C10] p-4 text-center">
            <AssetImage
              src={prizeImage(confirmItem.prizeName, confirmItem.prizeEmoji)}
              alt={confirmItem.prizeName}
              className="mx-auto h-16 w-16"
              glow="rgba(138,43,226,0.5)"
            />
            <div className="mt-2 w-full truncate text-sm font-bold text-white">
              {confirmItem.prizeName}
            </div>
            <p className="mt-3 text-xs text-gray-400">Точно продать? Получишь</p>
            <div className="mt-1 inline-flex items-center gap-1 text-2xl font-extrabold text-[#FFD700]">
              {sellPriceOf(confirmItem)}
              <Star size={18} fill="currentColor" />
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-xl border border-white/10 bg-white/5 py-2.5 text-sm font-bold text-gray-300 transition hover:bg-white/10"
                onClick={() => setConfirmItem(null)}
              >
                Нет
              </button>
              <button
                type="button"
                className="gold-btn flex-1 py-2.5 text-sm"
                disabled={busyId === confirmItem.id}
                onClick={() => void handleSell(confirmItem)}
              >
                {busyId === confirmItem.id ? '...' : 'Да'}
              </button>
            </div>
          </div>
        </div>
      )}

      {withdrawItem && (
        <div
          className="fixed inset-0 z-[1101] flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Подтверждение вывода NFT"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setWithdrawItem(null)}
            aria-label="Отмена"
          />
          <div className="relative w-full max-w-[340px] rounded-2xl border border-violet-300/20 bg-[#101018] p-5 text-center shadow-[0_20px_70px_rgba(0,0,0,0.55)]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-300/25 bg-violet-400/10 text-violet-200">
              <Send size={21} />
            </div>
            <h3 className="mb-0 mt-3 text-lg font-extrabold text-white">Вывод NFT</h3>
            <AssetImage
              src={prizeImage(withdrawItem.prizeName, withdrawItem.prizeEmoji)}
              alt={withdrawItem.prizeName}
              className="mx-auto mt-3 h-16 w-16"
              glow="rgba(139,92,246,0.45)"
            />
            <div className="mt-2 w-full truncate text-sm font-bold text-white">
              {withdrawItem.prizeName}
            </div>
            <p className="mb-0 mt-4 rounded-xl border border-amber-300/20 bg-amber-400/[0.07] px-3 py-3 text-xs leading-relaxed text-amber-100/90">
              <strong className="font-extrabold text-amber-100">Внимание! Если вы не написали @RelayerGiftRoll хотя бы одно сообщение, подарок не сможет дойти. Откройте чат и напишите «привет» перед оплатой.</strong>
              {' '}<a className="font-bold text-violet-300 underline" href="https://t.me/RelayerGiftRoll" target="_blank" rel="noreferrer">Открыть @RelayerGiftRoll</a>
              <br /><br /><strong className="text-amber-200">Вывод занимает до 12 часов.</strong> Подарок придет в Telegram от аккаунта @Giftrollgamebot.
              <br /><br />Комиссия сети Telegram за пересылку NFT составит 25 ⭐. Она будет списана перед отправкой.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-xl border border-white/10 bg-white/5 py-2.5 text-sm font-bold text-gray-300 transition hover:bg-white/10"
                onClick={() => setWithdrawItem(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="flex-1 rounded-xl border border-violet-300/30 bg-violet-500/20 py-2.5 text-sm font-extrabold text-violet-100 transition hover:bg-violet-500/30 disabled:opacity-50"
                disabled={busyId === withdrawItem.id}
                onClick={() => void handleWithdraw(withdrawItem)}
              >
                {busyId === withdrawItem.id ? 'Создаём…' : 'Оплатить 25 ⭐'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )

  if (isPage) {
    return (
      <div aria-label="Инвентарь">{content}</div>
    )
  }

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Инвентарь">
      <button type="button" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-label="Закрыть" />
      <div className="relative max-h-[80vh] w-full max-w-[400px] overflow-y-auto rounded-2xl border border-white/10 bg-[#0B0C10] p-4">
        {content}
      </div>
    </div>
  )
}
