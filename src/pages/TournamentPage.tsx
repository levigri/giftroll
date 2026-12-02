import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CalendarDays, Check, ChevronDown, Crown, Gift, LoaderCircle, Medal, Snowflake, Trophy, Users } from 'lucide-react'
import { ApiError, claimWinterDaily, getWinterEvent } from '../api/client'
import type { WinterEventState, WinterLeaderboardEntry } from '../api/types'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'
import { FALLBACK_PRIZE_IMAGE, prizeImage } from '../utils/assets'

interface TournamentPageProps {
  isBetaMode: boolean
  isAdmin: boolean
  adminProfile: { username: string | null; firstName: string; photoUrl: string | null } | null
}

interface Countdown {
  days: number
  hours: number
  minutes: number
  seconds: number
}

const EVENT_END_FALLBACK = '2026-12-31T19:00:00.000Z'
const ADMIN_PREVIEW_LEADERBOARD: WinterLeaderboardEntry[] = [
  { rank: 1, username: 'winter_test_01', firstName: 'Тестовый игрок 1', snowballs: 185, isMe: false },
  { rank: 2, username: 'winter_test_02', firstName: 'Тестовый игрок 2', snowballs: 147, isMe: false },
  { rank: 3, username: 'winter_test_03', firstName: 'Тестовый игрок 3', snowballs: 121, isMe: false },
  { rank: 4, username: 'winter_test_04', firstName: 'Тестовый игрок 4', snowballs: 98, isMe: false },
  { rank: 5, username: 'winter_test_05', firstName: 'Тестовый игрок 5', snowballs: 73, isMe: false },
  { rank: 6, username: 'winter_test_06', firstName: 'Тестовый игрок 6', snowballs: 65, isMe: false },
  { rank: 7, username: 'winter_test_07', firstName: 'Тестовый игрок 7', snowballs: 53, isMe: false },
  { rank: 8, username: 'winter_test_08', firstName: 'Тестовый игрок 8', snowballs: 42, isMe: false },
  { rank: 9, username: 'winter_test_09', firstName: 'Тестовый игрок 9', snowballs: 26, isMe: false },
  { rank: 10, username: 'winter_test_10', firstName: 'Тестовый игрок 10', snowballs: 12, isMe: false },
]

function getCountdown(endAt: string, now: number): Countdown {
  const left = Math.max(0, new Date(endAt).getTime() - now)
  return {
    days: Math.floor(left / 86_400_000),
    hours: Math.floor((left % 86_400_000) / 3_600_000),
    minutes: Math.floor((left % 3_600_000) / 60_000),
    seconds: Math.floor((left % 60_000) / 1_000),
  }
}

function pad(value: number): string {
  return value.toString().padStart(2, '0')
}

function placeLabel(place: number): string {
  return `${place} место`
}

export default function TournamentPage({ isBetaMode, isAdmin, adminProfile }: TournamentPageProps) {
  const [event, setEvent] = useState<WinterEventState | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const [rulesOpen, setRulesOpen] = useState(false)
  const [adminPreview, setAdminPreview] = useState(false)
  const [previewDailyClaimed, setPreviewDailyClaimed] = useState(false)

  const loadEvent = useCallback(async () => {
    try {
      setError(null)
      setEvent(await getWinterEvent())
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось загрузить турнир')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadEvent()
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    const refresh = window.setInterval(() => void loadEvent(), 30_000)
    const onFocus = () => void loadEvent()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(tick)
      window.clearInterval(refresh)
      window.removeEventListener('focus', onFocus)
    }
  }, [loadEvent])

  const handleDailyClaim = async () => {
    tapFeedback('medium')
    if (isAdmin && adminPreview) {
      setPreviewDailyClaimed(true)
      setNotice('Тест: +4 снежка. Реальный рейтинг и данные турнира не изменены.')
      successFeedback()
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await claimWinterDaily()
      successFeedback()
      setNotice(`Получено снежков: +${result.snowballs}. Серия: день ${result.streakDay}/5.`)
      await loadEvent()
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Не удалось получить снежок'
      setError(message)
      errorFeedback()
      if (err instanceof ApiError && ['ALREADY_CLAIMED', 'DEPOSIT_REQUIRED'].includes(err.code)) {
        await loadEvent()
      }
    } finally {
      setBusy(false)
    }
  }

  const eventEnd = event?.eventEndsAt ?? EVENT_END_FALLBACK
  const countdown = getCountdown(eventEnd, now)
  const active = event?.active !== false && countdown.days + countdown.hours + countdown.minutes + countdown.seconds > 0
  const previewSnowballs = previewDailyClaimed ? 102 : 98
  const displayLeaderboard = isAdmin && adminPreview
    ? ADMIN_PREVIEW_LEADERBOARD.map((entry) => entry.rank === 4
      ? {
          ...entry,
          username: adminProfile?.username ?? null,
          firstName: adminProfile?.firstName ?? 'Вы (тест)',
          photoUrl: adminProfile?.photoUrl,
          snowballs: previewSnowballs,
          isMe: true,
        }
      : { ...entry, isMe: false })
    : event?.leaderboard ?? []
  const displayParticipantCount = isAdmin && adminPreview
    ? ADMIN_PREVIEW_LEADERBOARD.length
    : event?.participantCount ?? event?.leaderboard.length ?? 0
  const visibleLeaderboard = displayLeaderboard.slice(0, 10)
  const privateAdminEntry = isAdmin && !adminPreview
    ? displayLeaderboard.find((entry) => entry.isMe && entry.rank > 10)
    : undefined
  if (privateAdminEntry) visibleLeaderboard.push(privateAdminEntry)

  return (
    <section className="flex flex-col gap-3.5 pb-4">
      <header className="flex items-center justify-between gap-3 px-1 pt-1">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.18em] text-sky-300/70">Зимнее событие GiftRoll</p>
          <h1 className="m-0 flex items-center gap-2 text-xl font-extrabold text-white">
            <Snowflake size={22} className="text-sky-300" /> Новогодний турнир
          </h1>
        </div>
        <span className="rounded-full border border-sky-300/25 bg-sky-300/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
          🎄 Зимний сезон
        </span>
      </header>

      {isBetaMode && (
        <div className="flex items-start gap-2 rounded-2xl border border-violet-300/25 bg-violet-400/10 px-3 py-2.5 text-xs font-semibold text-violet-100" role="status">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          Бета-режим не участвует в турнире. Отключите его, чтобы зарабатывать снежки.
        </div>
      )}
      {isAdmin && (
        <section className="rounded-2xl border border-violet-300/20 bg-violet-400/[0.06] p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 text-xs font-extrabold text-violet-100">Тестовый предпросмотр</p>
              <p className="mb-0 mt-1 text-[10px] leading-snug text-violet-100/55">Вымышленные участники видны только в вашей админ-сессии и не влияют на турнир.</p>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-xl border border-violet-200/25 bg-violet-300/10 px-3 py-2 text-[10px] font-extrabold text-violet-100"
              aria-pressed={adminPreview}
              onClick={() => { tapFeedback('light'); setAdminPreview((enabled) => !enabled); setPreviewDailyClaimed(false); setNotice(null) }}
            >
              {adminPreview ? 'Скрыть тест' : 'Показать тест'}
            </button>
          </div>
          {adminPreview && <p className="mb-0 mt-2 text-[9px] font-extrabold uppercase tracking-wider text-violet-200/70">Только для вас · демонстрационный топ-10</p>}
        </section>
      )}
      {notice && <div className="rounded-2xl border border-emerald-300/25 bg-emerald-400/10 px-3 py-2.5 text-xs font-bold text-emerald-200" role="status">{notice}</div>}
      {error && <div className="rounded-2xl border border-red-300/25 bg-red-400/10 px-3 py-2.5 text-xs font-semibold text-red-200" role="alert">{error}</div>}

      {loading ? (
        <div className="glass-card flex items-center justify-center gap-2 p-7 text-sm font-semibold text-gray-400">
          <LoaderCircle size={17} className="animate-spin" /> Загружаем турнир…
        </div>
      ) : event ? (
        <>
          <section className="relative overflow-hidden rounded-2xl border border-sky-200/15 bg-[linear-gradient(135deg,rgba(18,32,47,.92),rgba(16,17,27,.95))] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="m-0 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-100/70"><Crown size={13} className="text-amber-200" /> Лидеры турнира</h2>
              <span className="text-[9px] font-bold text-gray-500">Топ-3</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 3 }, (_, index) => {
                const place = index + 1
                const player = displayLeaderboard.find((entry) => entry.rank === place)
                const prize = event.prizes.find((entry) => entry.place === place)
                return (
                  <article key={place} className={`relative flex min-h-[164px] min-w-0 flex-col items-center overflow-hidden rounded-2xl border p-2 text-center ${place === 1 ? 'border-amber-200/30 bg-[linear-gradient(155deg,rgba(108,77,28,.22),rgba(22,26,39,.94))]' : 'border-sky-100/10 bg-white/[0.035]'}`}>
                    <span className="absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-md bg-white/[0.06] text-[9px] font-black text-gray-400">{place === 1 ? <Crown size={11} /> : place === 2 ? <Medal size={11} /> : <Trophy size={10} />}</span>
                    {player?.photoUrl ? (
                      <img src={player.photoUrl} alt="" className="mt-1 h-9 w-9 rounded-full border border-white/10 object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <span className="mt-1 flex h-9 w-9 items-center justify-center rounded-full border border-sky-100/20 bg-sky-200/[0.08] text-lg font-black text-sky-100">?</span>
                    )}
                    <span className="mt-1.5 max-w-full truncate text-[9px] font-extrabold text-white">{player ? (player.username ? `@${player.username}` : player.firstName) : 'Место свободно'}</span>
                    <span className="mt-0.5 flex items-center gap-1 text-[10px] font-black tabular-nums text-white">{player?.snowballs ?? '—'}{player && <Snowflake size={11} className="text-sky-300" />}</span>
                    {prize && (
                      <>
                        <span className="my-1 h-px w-full bg-white/[0.06]" />
                        <img
                          src={prizeImage(prize.name, prize.emoji, prize.kind === 'NFT' ? 'NFT' : 'BALANCE')}
                          alt={prize.name}
                          className="h-11 w-11 object-contain drop-shadow-[0_4px_10px_rgba(125,211,252,.18)]"
                          loading="lazy"
                          onError={(imageEvent) => {
                            if (imageEvent.currentTarget.src !== FALLBACK_PRIZE_IMAGE) {
                              imageEvent.currentTarget.src = FALLBACK_PRIZE_IMAGE
                            }
                          }}
                        />
                        <span className="mt-auto max-w-full truncate text-[8px] font-bold text-gray-300">{prize.name}</span>
                      </>
                    )}
                  </article>
                )
              })}
            </div>
          </section>

          <div className="relative overflow-hidden rounded-3xl border border-sky-200/20 bg-[radial-gradient(ellipse_at_top_right,rgba(76,167,255,.2),transparent_55%),linear-gradient(145deg,rgba(21,31,55,.96),rgba(16,13,31,.98))] p-3.5 shadow-[0_16px_45px_rgba(30,70,140,.13)]">
            <Snowflake className="pointer-events-none absolute -right-3 -top-4 h-24 w-24 text-sky-100/[0.05]" />
            <div className="relative flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-100/70"><Users size={13} /> {displayParticipantCount.toLocaleString('ru-RU')} участников{isAdmin && !adminPreview ? ' · вы исключены' : ''}</span>
              <span className="rounded-full border border-sky-200/15 bg-sky-200/[0.07] px-2 py-1 text-[9px] font-extrabold uppercase tracking-wider text-sky-100/70">До 1 января</span>
            </div>
            <div className="relative mt-2 grid grid-cols-4 gap-1.5" aria-label="Обратный отсчёт до Нового года">
              {([
                ['дней', countdown.days],
                ['часов', countdown.hours],
                ['минут', countdown.minutes],
                ['секунд', countdown.seconds],
              ] as const).map(([label, value]) => (
                <div key={label} className="rounded-xl border border-white/10 bg-black/25 px-1 py-2 text-center">
                  <div className="text-xl font-black tabular-nums leading-none text-white">{label === 'дней' ? value : pad(value)}</div>
                  <div className="mt-1 text-[8px] font-bold uppercase tracking-wider text-sky-100/55">{label}</div>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-2xl border border-sky-200/20 bg-gradient-to-r from-sky-300/[0.08] to-blue-400/[0.04] p-3 text-left transition hover:border-sky-100/35"
            aria-expanded={rulesOpen}
            onClick={() => { tapFeedback('light'); setRulesOpen((open) => !open) }}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-200/20 bg-sky-200/[0.08] text-sky-100"><Gift size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-xs font-extrabold text-white">Как это работает</span><span className="mt-0.5 block truncate text-[10px] font-semibold text-sky-100/55">Призы, снежки и правила турнира</span></span>
            <ChevronDown size={17} className={`shrink-0 text-sky-100/60 transition-transform ${rulesOpen ? 'rotate-180' : ''}`} />
          </button>
          {rulesOpen && (
            <section className="glass-card -mt-2 p-3.5">
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[11px] leading-relaxed text-gray-400">
                <li>• Пополнения: 1 снежок за каждые 10 ⭐ эквивалента фактически оплаченной суммы. Бонусные звёзды не считаются.</li>
                <li>• Кейсы: за траты 100 / 250 / 500 / 1 000 / 2 000 / 5 000 ⭐ суммарно выдаётся 3 / 5 / 8 / 15 / 20 / 30 снежков. Апгрейдер не учитывается.</li>
                <li>• PvP: 1 снежок за каждые 10 ⭐ чистой прибыли после комиссии. Остаток переносится на следующий выигрыш.</li>
                <li>• Ежедневная серия: день 1–5 даёт 1–5 снежков; после пропуска серия начинается заново. Для получения стрика нужен хотя бы один успешный депозит.</li>
                <li>• Бета-режим и раунды PvP с тестовым ботом в рейтинг не идут.</li>
              </ul>
            </section>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div className="glass-card border-sky-300/15 p-3.5">
              <p className="m-0 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-200/65"><Snowflake size={13} /> Мои снежки</p>
              <p className="mb-0 mt-1 text-3xl font-black tabular-nums text-white">{isAdmin && adminPreview ? previewSnowballs : event.current.snowballs}</p>
              <p className="mb-0 mt-1 text-[10px] text-gray-500">{isAdmin && adminPreview ? 'Тестовое место: 4' : event.current.rank ? `Место в рейтинге: ${event.current.rank}` : 'Пока нет места в рейтинге'}</p>
              <p className="mb-0 mt-1 text-[9px] text-sky-100/45">
                Кейсы: {(isAdmin && adminPreview ? 700 : event.current.caseSpendStars).toLocaleString('ru-RU')} / {isAdmin && adminPreview ? '1 000' : event.current.nextCaseMilestoneStars?.toLocaleString('ru-RU') ?? '—'} ⭐
              </p>
            </div>
            <div className="glass-card border-sky-300/15 p-3.5">
              <p className="m-0 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-200/65"><CalendarDays size={13} /> Ежедневная серия</p>
              <p className="mb-0 mt-1 text-3xl font-black tabular-nums text-white">{isAdmin && adminPreview ? (previewDailyClaimed ? 4 : 3) : event.current.streakDay}<span className="ml-1 text-sm text-gray-500">/ 5</span></p>
              <p className="mb-0 mt-1 text-[10px] leading-snug text-gray-500">
                {isAdmin && adminPreview
                  ? previewDailyClaimed ? 'В демо-серии уже получено 4 снежка.' : 'Тестовая серия доступна: нажмите кнопку ниже.'
                  : isAdmin
                    ? 'Аккаунт администратора не участвует в турнире.'
                    : !event.current.hasCompletedDeposit
                  ? 'Пополните баланс один раз на любую сумму, чтобы получать снежки за стрик.'
                  : event.current.dailyClaimAvailable
                    ? 'Забирай снежок сегодня'
                    : 'На сегодня уже получено'}
              </p>
            </div>
          </div>

          {active && (
            <button
              type="button"
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-sky-200/35 bg-gradient-to-r from-sky-200 to-blue-300 px-4 py-3 text-sm font-black text-[#101827] shadow-[0_8px_28px_rgba(95,174,255,.18)] transition active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={isAdmin ? !adminPreview || previewDailyClaimed || busy : !event.current.dailyClaimAvailable || busy || isBetaMode}
              onClick={() => void handleDailyClaim()}
            >
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Snowflake size={17} />}
              {busy
                ? 'Зачисляем…'
                : isAdmin && adminPreview
                  ? previewDailyClaimed ? 'Тестовый снежок получен' : 'Проверить получение снежка'
                  : isAdmin
                    ? 'Администратор не участвует'
                    : !event.current.hasCompletedDeposit
                  ? 'Пополните баланс для стрика'
                  : event.current.dailyClaimAvailable
                    ? 'Забрать снежок сегодня'
                    : 'Снежок на сегодня получен'}
            </button>
          )}

          {((event.settled && event.results.length > 0) || (isAdmin && adminPreview)) && (
            <section className="glass-card border-emerald-300/15 p-3.5">
              <h2 className="m-0 flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wider text-emerald-200"><Check size={16} /> {isAdmin && adminPreview ? 'Пример итогов · тест' : 'Итоги турнира'}</h2>
              <div className="mt-2 flex flex-col gap-1.5">
                {isAdmin && adminPreview
                  ? displayLeaderboard.slice(0, 5).map((player, index) => (
                      <p key={player.rank} className="m-0 text-xs text-gray-300">{index + 1}. {player.isMe ? 'Вы (тест)' : player.username ? `@${player.username}` : player.firstName} — {event.prizes[index]?.name ?? 'приз'}</p>
                    ))
                  : event.results.map((result) => (
                      <p key={result.place} className="m-0 text-xs text-gray-300">{result.place}. {result.username ? `@${result.username}` : result.firstName} — {result.prize}</p>
                    ))}
              </div>
            </section>
          )}

          <section className="glass-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="m-0 flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wider text-white"><Trophy size={16} className="text-sky-200" /> Список участников</h2>
              <span className="shrink-0 text-[9px] font-bold uppercase tracking-wider text-gray-500">Рейтинг по снежинкам</span>
            </div>
            <div className="mt-2.5 flex flex-col">
              {displayLeaderboard.length === 0 ? (
                <p className="mb-0 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-4 text-center text-xs text-gray-500">Пока нет участников. Забери снежок и стань первым!</p>
              ) : visibleLeaderboard.map((player) => {
                const prize = event.prizes.find((item) => item.place === player.rank)
                return (
                  <div key={`${player.rank}-${player.username ?? player.firstName}`} className={`grid grid-cols-[24px_30px_minmax(0,1fr)_auto_26px] items-center gap-2 border-b border-white/[0.06] py-2 last:border-b-0 ${player.isMe ? 'rounded-lg bg-sky-300/[0.07] px-1 text-sky-100' : 'text-gray-300'}`}>
                    <span className={`text-[10px] font-black tabular-nums ${player.rank <= 3 ? 'text-amber-200' : 'text-gray-500'}`}>{player.rank}</span>
                    {player.photoUrl ? (
                      <img src={player.photoUrl} alt="" className="h-8 w-8 rounded-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-[10px] font-extrabold text-gray-300">{player.firstName?.trim().charAt(0).toUpperCase() || '?'}</span>
                    )}
                    <span className="min-w-0 truncate text-[11px] font-bold">{player.username ? `@${player.username}` : player.firstName}{player.isMe ? (isAdmin && adminPreview ? ' · вы · тест' : ' · вы') : ''}</span>
                    <span className="flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-white">{player.snowballs.toLocaleString('ru-RU')} <Snowflake size={12} className="text-sky-300" /></span>
                    <span className="text-right text-sm" title={prize ? `${placeLabel(player.rank)}: ${prize.name}` : 'Приз не предусмотрен'}>{prize?.emoji ?? ''}</span>
                  </div>
                )
              })}
            </div>
          </section>
        </>
      ) : (
        <div className="glass-card p-5 text-center text-sm text-gray-400">Турнир сейчас недоступен</div>
      )}
    </section>
  )
}
