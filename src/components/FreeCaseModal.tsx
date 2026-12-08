import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle, Circle, Gift, Send, Share2 } from 'lucide-react'
import type { ClaimDailyResponse, MonthlyStoryCaseState } from '../api/types'
import {
  checkSubscription,
  claimDaily,
  getMonthlyStoryCase,
  getReferralStats,
  prepareMonthlyStoryCase,
  prepareTelegramShare,
  resetMonthlyStoryTask,
} from '../api/client'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'

const CHANNEL_URL = 'https://t.me/NewsGiftRoll'
const SHARE_TEXT = 'Залетай в GiftRoll! Открывай кейсы и получай NFT!'

interface TelegramWebAppBridge {
  openTelegramLink?: (url: string) => void
  shareMessage?: (preparedMessageId: string, callback?: (sent: boolean) => void) => void
  shareToStory?: (
    mediaUrl: string,
    params?: { text?: string; widget_link?: { url: string; name?: string } },
  ) => void
}

function getTelegramWebApp(): TelegramWebAppBridge | undefined {
  try {
    if (typeof window === 'undefined') {
      return undefined
    }
    return (window as unknown as { Telegram?: { WebApp?: TelegramWebAppBridge } }).Telegram?.WebApp
  } catch {
    return undefined
  }
}

function openLink(url: string): void {
  const webApp = getTelegramWebApp()
  if (webApp?.openTelegramLink) {
    webApp.openTelegramLink(url)
    return
  }
  window.open(url, '_blank', 'noopener')
}

export interface FreeCaseModalProps {
  onClose: () => void
  onClaimed: (result: ClaimDailyResponse) => void
  dailyAvailable: boolean
  dailyAvailableAt: string | null
}

/**
 * Условия бесплатного кейса: подписка на @NewsGiftRoll (проверяет сервер)
 * и нажатие «Поделиться». После успеха отдаём приз наверх — там крутится
 * та же анимация, что и для ежедневного бонуса.
 */
export default function FreeCaseModal({
  onClose,
  onClaimed,
  dailyAvailable,
  dailyAvailableAt,
}: FreeCaseModalProps) {
  const [subscribed, setSubscribed] = useState<boolean | null>(null)
  const [subscriptionConfirmed, setSubscriptionConfirmed] = useState(false)
  const [shared, setShared] = useState(false)
  const [refLink, setRefLink] = useState<string | null>(null)
  const [preparedMessageId, setPreparedMessageId] = useState<string | null>(null)
  const [sharePreparing, setSharePreparing] = useState(true)
  const [sharePrepareError, setSharePrepareError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [monthlyCase, setMonthlyCase] = useState<MonthlyStoryCaseState | null>(null)
  const [monthlyLoading, setMonthlyLoading] = useState(true)
  const [monthlyBusy, setMonthlyBusy] = useState(false)
  const [monthlyNotice, setMonthlyNotice] = useState<string | null>(null)
  const subscribeButtonClicked = useRef(false)

  const refreshSubscription = useCallback(async () => {
    try {
      const res = await checkSubscription()
      setSubscribed(res.subscribed)
      if (res.subscribed && subscribeButtonClicked.current) {
        setSubscriptionConfirmed(true)
      } else if (!res.subscribed) {
        setSubscriptionConfirmed(false)
      }
    } catch {
      // Сеть моргнула — оставляем прежнее значение, проверим при следующем фокусе.
    }
  }, [])

  const refreshMonthlyCase = useCallback(async () => {
    try {
      const state = await getMonthlyStoryCase()
      setMonthlyCase(state)
      if (state.sharePrepared) {
        setMonthlyNotice('Готово — нажми «Забрать бонус».')
      } else if (!state.sharePending) {
        setMonthlyNotice(null)
      }
    } catch (error) {
      console.error('[GiftRoll] Failed to load monthly case state', error)
    } finally {
      setMonthlyLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!monthlyCase) return
    const target = monthlyCase.sharePending
      ? monthlyCase.shareReadyAt
      : monthlyCase.sharePrepared
        ? monthlyCase.shareExpiresAt
        : null
    if (!target) return
    const delay = Math.max(0, Date.parse(target) - Date.now()) + 50
    const timer = window.setTimeout(() => void refreshMonthlyCase(), delay)
    return () => window.clearTimeout(timer)
  }, [monthlyCase, refreshMonthlyCase])

  useEffect(() => {
    let isMounted = true

    void prepareTelegramShare()
      .then(({ preparedMessageId: id }) => {
        if (isMounted) {
          setPreparedMessageId(id)
          setSharePrepareError(null)
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'неизвестная ошибка Bot API'
        console.warn('[GiftRoll] Could not prepare share message', error)
        if (isMounted) setSharePrepareError(message)
      })
      .finally(() => {
        if (isMounted) setSharePreparing(false)
      })

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    void refreshSubscription()
    void refreshMonthlyCase()

    // Возврат из канала/шеринга: перепроверяем подписку и месячный кейс.
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshSubscription()
        void refreshMonthlyCase()
      }
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refreshSubscription, refreshMonthlyCase])

  useEffect(() => {
    let isWithinTimeout = true
    const timeoutId = window.setTimeout(() => {
      isWithinTimeout = false
    }, 3000)

    void getReferralStats()
      .then((stats) => {
        if (!isWithinTimeout) return
        const botUsername = (import.meta.env.VITE_BOT_USERNAME?.trim() || 'Giftrollgamebot').replace(/^@/, '')
        setRefLink(`https://t.me/${botUsername}?startapp=${encodeURIComponent(stats.refCode)}`)
      })
      .catch((err: unknown) => console.error('Failed to load referral link', err))

    return () => {
      isWithinTimeout = false
      window.clearTimeout(timeoutId)
    }
  }, [])

  const handleSubscribe = () => {
    tapFeedback('light')
    subscribeButtonClicked.current = true
    setNotice(null)

    // Всегда открываем канал; статус проверим после возвращения в приложение.
    openLink(CHANNEL_URL)
    window.setTimeout(() => void refreshSubscription(), 2000)
  }

  const handleShare = () => {
    tapFeedback('light')

    const fallbackShare = (reason: string) => {
      setNotice(reason)
      const targetUrl = refLink ?? CHANNEL_URL
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(targetUrl)}&text=${encodeURIComponent(SHARE_TEXT)}`
      openLink(shareUrl)
      setShared(true)
    }

    if (sharePreparing) {
      setNotice('Готовим картинку для отправки. Попробуй нажать ещё раз через секунду.')
      return
    }

    const webApp = getTelegramWebApp()
    if (preparedMessageId && webApp?.shareMessage) {
      try {
        // ID уже подготовлен при открытии модалки: вызываем нативный диалог
        // прямо в обработчике клика, не теряя пользовательский жест на fetch.
        webApp.shareMessage(preparedMessageId, (sent) => {
          if (sent) {
            setShared(true)
          } else {
            console.warn('[GiftRoll] Telegram shareMessage returned sent=false')
            fallbackShare('Telegram не подтвердил отправку фото; открыт запасной вариант без картинки.')
          }
        })
      } catch (error) {
        console.warn('[GiftRoll] shareMessage failed', error)
        const message = error instanceof Error ? error.message : 'ошибка Telegram WebApp'
        fallbackShare(`Telegram не открыл отправку фото: ${message}. Открыт запасной вариант без неё.`)
      }
      return
    }

    if (sharePrepareError) {
      fallbackShare(`Не удалось подготовить картинку: ${sharePrepareError}. Открыт запасной вариант без неё.`)
      return
    }

    fallbackShare(
      'Этот Telegram-клиент не поддерживает отправку подготовленной картинки; открыт запасной вариант без неё.',
    )
  }

  const handleClaim = async () => {
    if (busy) {
      return
    }
    if (!subscribed || !subscriptionConfirmed) {
      errorFeedback()
      setNotice('Нажми «Подписаться», чтобы подтвердить подписку на канал')
      return
    }
    if (!shared) {
      errorFeedback()
      setNotice('Нажми «Поделиться», чтобы забрать бонус')
      return
    }
    if (monthlyCase?.available && monthlyCase.sharePending) {
      errorFeedback()
      setMonthlyNotice('Подожди 5 секунд после нажатия «Добавить в Историю».')
      return
    }
    if (monthlyCase?.available && !monthlyCase.sharePrepared) {
      errorFeedback()
      setMonthlyNotice('Сначала добавь баннер GiftRoll в Историю')
      return
    }

    setBusy(true)
    setNotice(null)
    try {
      const res = await claimDaily()
      successFeedback()
      onClaimed(res)
    } catch (err: unknown) {
      errorFeedback()
      const code = (err as { code?: string } | null)?.code
      if (code === 'NOT_SUBSCRIBED') {
        setSubscribed(false)
        setSubscriptionConfirmed(false)
        setNotice('Сначала подпишись на канал')
      } else if (code === 'BONUS_NOT_READY') {
        setNotice('Бонус ещё не доступен')
      } else if (code === 'STORY_SHARE_REQUIRED') {
        setMonthlyNotice('Сначала добавь баннер GiftRoll в Историю')
        void refreshMonthlyCase()
      } else if (code === 'STORY_SHARE_PENDING') {
        setMonthlyNotice('Подожди 5 секунд после нажатия «Добавить в Историю».')
        void refreshMonthlyCase()
      } else {
        setNotice(err instanceof Error ? err.message : 'Не удалось забрать бонус')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleMonthlyStory = async () => {
    if (monthlyBusy || monthlyLoading || !dailyAvailable || !monthlyCase?.available) return
    const webApp = getTelegramWebApp()
    if (!webApp?.shareToStory) {
      setMonthlyNotice('Открой GiftRoll в актуальном Telegram, чтобы добавить баннер в Историю.')
      errorFeedback()
      return
    }

    const botUsername = (import.meta.env.VITE_BOT_USERNAME?.trim() || 'Giftrollgamebot').replace(/^@/, '')
    const referralLink = `https://t.me/${botUsername}?startapp=${encodeURIComponent(monthlyCase.referralCode)}`
    const imageUrl = new URL('/monthly-case-story.png', window.location.origin).toString()
    setMonthlyBusy(true)
    setMonthlyNotice(null)
    try {
      webApp.shareToStory(imageUrl, {
        text: `🎁 Загляни в GiftRoll — открывай кейсы и выигрывай подарки! ${referralLink}`,
        widget_link: { url: referralLink, name: 'Открыть GiftRoll' },
      })
      await prepareMonthlyStoryCase()
      setMonthlyNotice('Подожди 5 секунд, затем нажми «Забрать бонус».')
      await refreshMonthlyCase()
    } catch (error) {
      setMonthlyNotice(error instanceof Error ? error.message : 'Не удалось открыть Истории')
      errorFeedback()
    } finally {
      setMonthlyBusy(false)
    }
  }

  const handleClose = () => {
    if (busy || monthlyBusy) return
    if (monthlyCase?.available && (monthlyCase.sharePrepared || monthlyCase.sharePending)) {
      void resetMonthlyStoryTask().catch((error: unknown) => {
        console.warn('[GiftRoll] Failed to reset unfinished Story task', error)
      })
    }
    tapFeedback('light')
    onClose()
  }

  return (
    <div className="roulette" role="dialog" aria-modal="true" aria-label="Бесплатный кейс">
      <div className="roulette__backdrop" onClick={handleClose} />

      <div className="roulette__panel">
        <h2 className="roulette__title inline-flex items-center justify-center gap-2">
          <Gift size={18} className="text-[#FFD700]" />
          Бесплатный кейс
        </h2>

        {dailyAvailable ? (
        <div className="mb-1 flex flex-col gap-2">
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-3 py-3 transition ${
              subscriptionConfirmed
                ? 'border-emerald-400/40 bg-emerald-400/10'
                : 'border-white/10 bg-white/5'
            }`}
          >
            {subscriptionConfirmed ? (
              <CheckCircle size={20} className="shrink-0 text-green-500" />
            ) : (
              <Circle size={20} className="shrink-0 text-gray-500" />
            )}
            <div className="min-w-0 flex-1">
              <p className="m-0 text-sm font-extrabold text-white">Подписка на @NewsGiftRoll</p>
              <p className="m-0 text-xs text-gray-400">
                {subscriptionConfirmed
                  ? 'Подписка подтверждена'
                  : subscribed === null
                    ? 'Проверяем подписку…'
                    : 'Перейди в канал и подпишись'}
              </p>
            </div>
            {!subscriptionConfirmed && (
              <button
                type="button"
                className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#48A9FF]/40 bg-[#48A9FF]/15 px-3 py-2 text-xs font-extrabold text-[#A9D8FF] transition hover:brightness-110"
                onClick={handleSubscribe}
              >
                <Send size={14} />
                Перейти в канал
              </button>
            )}
          </div>

          <div
            className={`flex items-center gap-2.5 rounded-xl border px-3 py-3 transition ${
              shared ? 'border-emerald-400/40 bg-emerald-400/10' : 'border-white/10 bg-white/5'
            }`}
          >
            {shared ? (
              <CheckCircle size={20} className="shrink-0 text-green-500" />
            ) : (
              <Circle size={20} className="shrink-0 text-gray-500" />
            )}
            <div className="min-w-0 flex-1">
              <p className="m-0 text-sm font-extrabold text-white">Поделись с другом</p>
              <p className="m-0 text-xs text-gray-400">
                {shared ? 'Выполнено' : 'Отправь пост в Telegram'}
              </p>
            </div>
            {!shared && (
              <button
                type="button"
                className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#8A2BE2]/40 bg-[#8A2BE2]/20 px-3 py-2 text-xs font-extrabold text-violet-200 transition hover:brightness-110"
                onClick={handleShare}
                disabled={sharePreparing}
              >
                <Share2 size={14} />
                {sharePreparing ? 'Готовим…' : 'Поделиться'}
              </button>
            )}
          </div>

        </div>
        ) : (
          <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-center text-xs font-semibold text-gray-400">
            Ежедневный кейс снова будет доступен{dailyAvailableAt
              ? ` ${new Date(dailyAvailableAt).toLocaleString('ru-RU', {
                  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                })}`
              : ' позже'}
          </div>
        )}

        {monthlyCase?.available && <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-3 py-3">
          {monthlyCase.sharePrepared ? (
            <CheckCircle size={20} className="shrink-0 text-green-500" />
          ) : (
            <Circle size={20} className="shrink-0 text-gray-500" />
          )}
          <div className="min-w-0 flex-1">
            <p className="m-0 text-sm font-extrabold text-white">Добавить в Историю</p>
            <p className="m-0 text-xs text-gray-400">
              {!dailyAvailable
                ? 'Дождись доступности бесплатного кейса'
                : monthlyCase.sharePending
                  ? 'Проверяем задание — подожди 5 секунд'
                  : monthlyCase.sharePrepared
                    ? 'Готово — забери бесплатный кейс'
                    : 'Поделись баннером GiftRoll'}
            </p>
          </div>
          {dailyAvailable && !monthlyCase.sharePrepared && !monthlyCase.sharePending && (
            <button
              type="button"
              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#8A2BE2]/40 bg-[#8A2BE2]/20 px-3 py-2 text-xs font-extrabold text-violet-200 transition hover:brightness-110"
              onClick={() => void handleMonthlyStory()}
              disabled={monthlyLoading || monthlyBusy}
            >
              {monthlyBusy ? '...' : 'Добавить в Историю'}
            </button>
          )}
        </div>}

        {monthlyNotice && (
          <p className="m-0 rounded-xl border border-violet-400/30 bg-violet-400/10 px-3 py-2 text-center text-xs font-bold text-violet-100">
            {monthlyNotice}
          </p>
        )}

        {notice && (
          <p className="m-0 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-center text-xs font-bold text-red-200">
            {notice}
          </p>
        )}

        {dailyAvailable && <button
          type="button"
          className="gold-btn w-full py-3.5 text-base"
          disabled={busy || subscribed === null || monthlyLoading || monthlyCase?.sharePending}
          onClick={() => void handleClaim()}
        >
          {busy ? 'Забираем…' : 'Забрать бонус'}
        </button>}

        <button
          type="button"
          className="ghost-btn w-full py-2.5 text-sm"
          onClick={handleClose}
        >
          Закрыть
        </button>
      </div>
    </div>
  )
}
