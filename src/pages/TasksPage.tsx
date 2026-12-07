import { useCallback, useEffect, useState } from 'react'
import { Check, CircleHelp, LoaderCircle, Star, Target, X } from 'lucide-react'
import { ApiError, checkTask, claimTask, getTasks, prepareMonthlyStoryCase } from '../api/client'
import type { TaskItem } from '../api/types'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'

interface TasksPageProps {
  balance: number
  onBalanceChange: (newBalance: number) => void
}

function openChannel(channelUsername?: string | null): void {
  const username = (channelUsername || 'NewsGiftRoll').replace(/^@/, '')
  openTelegramLink(`https://t.me/${encodeURIComponent(username)}`)
}

interface TelegramTasksBridge {
  openTelegramLink?: (link: string) => void
  shareToStory?: (
    mediaUrl: string,
    params?: { text?: string; widget_link?: { url: string; name?: string } },
  ) => void
}

function getTelegramWebApp(): TelegramTasksBridge | undefined {
  return (window as unknown as { Telegram?: { WebApp?: TelegramTasksBridge } }).Telegram?.WebApp
}

function openTelegramLink(url: string): void {
  const webApp = getTelegramWebApp()

  if (webApp?.openTelegramLink) {
    webApp.openTelegramLink(url)
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

export default function TasksPage({ balance, onBalanceChange }: TasksPageProps) {
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [nicknameDetailsOpen, setNicknameDetailsOpen] = useState(false)

  const loadTasks = useCallback(async () => {
    try {
      setError(null)
      const response = await getTasks()
      setTasks(response.tasks)
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Не удалось загрузить задания'
      setError(message)
      errorFeedback()
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadTasks()

    const onFocus = () => void loadTasks()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void loadTasks()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [loadTasks])

  const handleClaim = async (task: TaskItem) => {
    tapFeedback('medium')
    setBusyId(task.id)
    setError(null)
    setNotice(null)
    try {
      const result = await claimTask(task.id)
      onBalanceChange(result.newBalance)
      successFeedback()
      setNotice(result.prize
        ? `Кейс открыт: ${result.prize.emoji} ${result.prize.label} ⭐`
        : `+${result.reward} ⭐ зачислено`)
      await loadTasks()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_CLAIMED') {
        await loadTasks()
      }
      const message =
        err instanceof ApiError && err.code === 'TASK_NOT_COMPLETED' && task.id === 'task-nickname'
          ? 'Профиль не прошёл проверку или окно получения награды закончилось. Проверь имя и био.'
          : err instanceof ApiError
            ? err.message
            : 'Не удалось забрать награду'
      setError(message)
      errorFeedback()
    } finally {
      setBusyId(null)
    }
  }

  const handleMonthlyStoryShare = async (task: TaskItem) => {
    tapFeedback('medium')
    const webApp = getTelegramWebApp()
    if (!webApp?.shareToStory) {
      setError('Открой GiftRoll в актуальном Telegram, чтобы поделиться в Истории.')
      errorFeedback()
      return
    }
    if (!task.referralCode) {
      setError('Не удалось загрузить персональную ссылку. Обнови задания.')
      errorFeedback()
      return
    }

    const botUsername = (import.meta.env.VITE_BOT_USERNAME?.trim() || 'Giftrollgamebot').replace(/^@/, '')
    const referralLink = `https://t.me/${botUsername}?startapp=${encodeURIComponent(task.referralCode)}`
    const storyImageUrl = new URL('/monthly-case-story.png', window.location.origin).toString()

    setBusyId(task.id)
    setError(null)
    setNotice(null)
    try {
      webApp.shareToStory(storyImageUrl, {
        text: `🎁 Загляни в GiftRoll — открывай кейсы и выигрывай подарки! ${referralLink}`,
        widget_link: { url: referralLink, name: 'Открыть GiftRoll' },
      })
      await prepareMonthlyStoryCase()
      await loadTasks()
      setNotice('Редактор Истории открыт. После публикации вернись и нажми «Открыть кейс».')
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Не удалось открыть редактор Историй'
      setError(message)
      errorFeedback()
    } finally {
      setBusyId(null)
    }
  }

  const handleCheck = async (taskId: string) => {
    tapFeedback('light')
    setBusyId(taskId)
    setError(null)
    try {
      await checkTask(taskId)
      await loadTasks()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось проверить задание')
      errorFeedback()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="flex flex-col gap-4 pb-3">
      <header className="flex items-center justify-between gap-3 px-1 pt-1">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.18em] text-gray-500">GiftRoll</p>
          <h1 className="m-0 flex items-center gap-2 text-2xl font-extrabold text-white">
            <Target size={23} className="text-[#FFD700]" /> Задания
          </h1>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-[#FFD700]/20 bg-[#FFD700]/[0.07] px-3 py-2 text-sm font-extrabold text-white">
          <Star size={15} className="text-[#FFD700]" fill="currentColor" />
          {balance.toLocaleString('ru-RU')}
        </div>
      </header>

      {notice && (
        <div className="rounded-2xl border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-2.5 text-sm font-bold text-emerald-300" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-red-400/25 bg-red-400/10 px-3.5 py-2.5 text-sm font-semibold text-red-300" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className="glass-card flex items-center justify-center gap-2 p-8 text-sm font-semibold text-gray-400">
          <LoaderCircle size={17} className="animate-spin" /> Загружаем задания…
        </div>
      ) : tasks.length === 0 ? (
        <div className="glass-card p-5 text-center text-sm text-gray-400">Заданий пока нет</div>
      ) : (
        <div className="flex flex-col gap-3">
          {tasks.map((task) => {
            const busy = busyId === task.id
            return (
              <article key={task.id} className="glass-card flex items-center gap-3 p-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/30 text-2xl">
                  {task.type === 'monthly_story_case'
                    ? <img src="/monthly-case-story.png" alt="Баннер ежемесячного кейса" className="h-full w-full object-cover" />
                    : task.emoji}
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="m-0 truncate text-[15px] font-extrabold text-white">{task.title}</h2>
                  {task.type !== 'nickname_streak' && (
                    <p className="mb-2 mt-1 text-xs leading-snug text-gray-400">{task.description}</p>
                  )}
                  {task.type === 'nickname_streak' && (
                    <button
                      type="button"
                      className="mb-2 inline-flex items-center gap-1 text-xs font-bold text-sky-300"
                      onClick={() => { tapFeedback('light'); setNicknameDetailsOpen(true) }}
                    >
                      <CircleHelp size={13} /> Подробнее
                    </button>
                  )}
                  {task.type === 'monthly_story_case' ? (
                    <div className="mb-2 text-xs font-extrabold text-[#FFD700]">🎁 Бесплатный кейс · 1 раз в месяц</div>
                  ) : (
                    <div className="mb-2 flex items-center gap-1 text-xs font-extrabold text-[#FFD700]">
                      <Star size={12} fill="currentColor" /> {task.type === 'nickname_streak' ? 'До 30 ⭐' : `+${task.reward} ⭐`}
                    </div>
                  )}

                  {task.progressTarget !== undefined && !task.completed && (
                    <div className="mb-2">
                      <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#FFD700] to-[#FFA500] transition-[width] duration-300"
                          style={{ width: `${Math.min(100, ((task.progressCurrent ?? 0) / task.progressTarget) * 100)}%` }}
                        />
                      </div>
                      <p className="mb-0 mt-1 text-[10px] text-gray-500">
                        День {task.progressCurrent ?? 0}/{task.progressTarget}
                      </p>
                    </div>
                  )}

                  {task.maxCompletions !== null && task.maxCompletions !== undefined && (
                    <p className="mb-2 mt-0 text-[10px] text-gray-500">
                      Выполнили: {task.completedByCount ?? 0}/{task.maxCompletions}
                    </p>
                  )}

                  {task.type === 'monthly_story_case' ? (
                    <div className="flex flex-col items-start gap-2">
                      {!task.available ? (
                        <span className="text-xs font-semibold text-gray-400">
                          Следующий кейс: {task.nextAvailableAt
                            ? new Date(task.nextAvailableAt).toLocaleString('ru-RU', {
                                day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
                              })
                            : 'через месяц'}
                        </span>
                      ) : task.completed ? (
                        <button type="button" className="gold-btn px-3 py-2 text-xs" disabled={busy} onClick={() => void handleClaim(task)}>
                          {busy ? 'Открываем…' : 'Открыть кейс'}
                        </button>
                      ) : (
                        <button type="button" className="ghost-btn px-3 py-2 text-xs" disabled={busy} onClick={() => void handleMonthlyStoryShare(task)}>
                          {busy ? 'Открываем Истории…' : 'Добавить в Историю'}
                        </button>
                      )}
                      {task.available && (
                        <p className="m-0 text-[10px] leading-snug text-gray-500">
                          После публикации вернись сюда и нажми «Открыть кейс».
                        </p>
                      )}
                    </div>
                  ) : task.type === 'nickname_streak' ? (
                    task.completed ? (
                      <button type="button" className="gold-btn px-3 py-2 text-xs" disabled={busy} onClick={() => void handleClaim(task)}>
                        {busy ? 'Зачисляем…' : `Забрать +${task.reward} ⭐`}
                      </button>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="ghost-btn px-3 py-2 text-xs" disabled={busy} onClick={() => void handleCheck(task.id)}>
                          {busy ? 'Проверяем профиль…' : 'Проверить профиль'}
                        </button>
                        <button type="button" className="ghost-btn px-3 py-2 text-xs" onClick={() => { tapFeedback('light'); openTelegramLink('https://t.me/settings/edit') }}>
                          Открыть настройки
                        </button>
                      </div>
                    )
                  ) : task.claimed ? (
                    <button type="button" disabled className="inline-flex cursor-not-allowed items-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-xs font-bold text-emerald-300">
                      <Check size={14} /> Получено
                    </button>
                  ) : !task.available ? (
                    <span className="inline-flex rounded-xl border border-gray-500/20 bg-white/[0.04] px-3 py-2 text-xs font-bold text-gray-500">
                      Лимит выполнений достигнут
                    </span>
                  ) : task.completed ? (
                    <button type="button" className="gold-btn px-3 py-2 text-xs" disabled={busy} onClick={() => void handleClaim(task)}>
                      {busy ? 'Зачисляем…' : `Забрать +${task.reward} ⭐`}
                    </button>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="ghost-btn px-3 py-2 text-xs" disabled={busy} onClick={() => void handleCheck(task.id)}>
                        {busy ? 'Проверяем…' : 'Проверить'}
                      </button>
                      {task.type === 'channel_subscription' && (
                        <button type="button" className="ghost-btn px-3 py-2 text-xs" onClick={() => { tapFeedback('light'); openChannel(task.channelUsername) }}>
                          Подписаться
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {nicknameDetailsOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center"
          role="presentation"
          onClick={() => setNicknameDetailsOpen(false)}
        >
          <section
            className="glass-card relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nickname-task-details-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-gray-300"
              aria-label="Закрыть"
              onClick={() => setNicknameDetailsOpen(false)}
            >
              <X size={18} />
            </button>
            <p className="mb-1 mt-0 text-[11px] font-bold uppercase tracking-[0.16em] text-sky-300">Ежедневное задание</p>
            <h2 id="nickname-task-details-title" className="mb-4 mt-0 pr-10 text-xl font-extrabold text-white">GiftRoll в профиле</h2>
            <div className="space-y-3 text-sm leading-relaxed text-gray-300">
              <p className="m-0">Добавь слово <b className="text-white">GiftRoll</b> в имя или фамилию, а в био Telegram — <b className="text-white">@giftrollgamebot</b>. В имени бот не нужен: там достаточно слова GiftRoll.</p>
              <p className="m-0">Проверяем профиль раз в 24 часа. Когда награда станет доступна, забери её в течение <b className="text-amber-300">10 часов</b>. Если не успеть, она сгорит и начнётся новый 24-часовой цикл — награды не накапливаются.</p>
              <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                <p className="mb-2 mt-0 font-extrabold text-white">Награда за проверку</p>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-white/[0.04] p-2">Уровень 0 <b className="float-right text-[#FFD700]">3 ⭐</b></div>
                  <div className="rounded-xl bg-white/[0.04] p-2">Уровни 1–4 <b className="float-right text-[#FFD700]">5 ⭐</b></div>
                  <div className="rounded-xl bg-white/[0.04] p-2">Уровни 5–9 <b className="float-right text-[#FFD700]">20 ⭐</b></div>
                  <div className="rounded-xl bg-white/[0.04] p-2">Уровень 10+ <b className="float-right text-[#FFD700]">30 ⭐</b></div>
                </div>
                <p className="mb-0 mt-2 text-[11px] text-gray-500">Уровень определяется рейтингом Telegram Stars.</p>
              </div>
              <p className="m-0 text-xs text-gray-500">Если убрать GiftRoll из имени или фамилии либо @giftrollgamebot из био, прогресс сбросится и отсчёт начнётся заново после следующей успешной проверки.</p>
            </div>
            <button type="button" className="gold-btn mt-5 w-full py-3 text-sm" onClick={() => setNicknameDetailsOpen(false)}>Понятно</button>
          </section>
        </div>
      )}
    </section>
  )
}
