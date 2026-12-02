import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CalendarDays, Check, Crown, Gift, LoaderCircle, Medal, Snowflake, Trophy } from 'lucide-react'
import { ApiError, claimWinterDaily, getWinterEvent } from '../api/client'
import type { WinterEventState } from '../api/types'
import { errorFeedback, successFeedback, tapFeedback } from '../telegram'

interface TournamentPageProps {
  isBetaMode: boolean
}

interface Countdown {
  days: number
  hours: number
  minutes: number
  seconds: number
}

const EVENT_END_FALLBACK = '2026-12-31T19:00:00.000Z'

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

export default function TournamentPage({ isBetaMode }: TournamentPageProps) {
  const [event, setEvent] = useState<WinterEventState | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())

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

  return (
    <section className="flex flex-col gap-3.5 pb-4">
      <header className="flex items-center justify-between gap-3 px-1 pt-1">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.18em] text-sky-300/70">Зимнее событие GiftRoll</p>
          <h1 className="m-0 flex items-center gap-2 text-2xl font-extrabold text-white">
            <Snowflake size={23} className="text-sky-300" /> Турнир
          </h1>
        </div>
        <span className="rounded-full border border-sky-300/25 bg-sky-300/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
          До 1 января
        </span>
      </header>

      <div className="relative overflow-hidden rounded-3xl border border-sky-200/20 bg-[radial-gradient(ellipse_at_top_right,rgba(76,167,255,.2),transparent_55%),linear-gradient(145deg,rgba(21,31,55,.96),rgba(16,13,31,.98))] p-4 shadow-[0_16px_45px_rgba(30,70,140,.13)]">
        <Snowflake className="pointer-events-none absolute -right-3 -top-4 h-24 w-24 text-sky-100/[0.05]" />
        <div className="relative flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-sky-200/80">
          <CalendarDays size={14} /> Турнир завершится через
        </div>
        <div className="relative mt-3 grid grid-cols-4 gap-2" aria-label="Обратный отсчёт до Нового года">
          {([
            ['дней', countdown.days],
            ['часов', countdown.hours],
            ['минут', countdown.minutes],
            ['секунд', countdown.seconds],
          ] as const).map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-white/10 bg-black/25 px-1 py-2.5 text-center">
              <div className="text-2xl font-black tabular-nums leading-none text-white">{label === 'дней' ? value : pad(value)}</div>
              <div className="mt-1 text-[9px] font-bold uppercase tracking-wider text-sky-100/55">{label}</div>
            </div>
          ))}
        </div>
        <p className="relative mb-0 mt-2 text-[10px] font-medium text-sky-100/55">Итоги зафиксируются автоматически 1 января 2027 года, 00:00 (время Кызылорды).</p>
      </div>

      {isBetaMode && (
        <div className="flex items-start gap-2 rounded-2xl border border-violet-300/25 bg-violet-400/10 px-3 py-2.5 text-xs font-semibold text-violet-100" role="status">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          Бета-режим не участвует в турнире. Отключите его, чтобы зарабатывать снежки.
        </div>
      )}
      {notice && <div className="rounded-2xl border border-emerald-300/25 bg-emerald-400/10 px-3 py-2.5 text-xs font-bold text-emerald-200" role="status">{notice}</div>}
      {error && <div className="rounded-2xl border border-red-300/25 bg-red-400/10 px-3 py-2.5 text-xs font-semibold text-red-200" role="alert">{error}</div>}

      {loading ? (
        <div className="glass-card flex items-center justify-center gap-2 p-7 text-sm font-semibold text-gray-400">
          <LoaderCircle size={17} className="animate-spin" /> Загружаем турнир…
        </div>
      ) : event ? (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="glass-card border-sky-300/15 p-3.5">
              <p className="m-0 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-200/65"><Snowflake size={13} /> Мои снежки</p>
              <p className="mb-0 mt-1 text-3xl font-black tabular-nums text-white">{event.current.snowballs}</p>
              <p className="mb-0 mt-1 text-[10px] text-gray-500">{event.current.rank ? `Место в рейтинге: ${event.current.rank}` : 'Пока нет места в рейтинге'}</p>
              <p className="mb-0 mt-1 text-[9px] text-sky-100/45">
                Кейсы: {event.current.caseSpendStars.toLocaleString('ru-RU')} / {event.current.nextCaseMilestoneStars?.toLocaleString('ru-RU') ?? '—'} ⭐
              </p>
            </div>
            <div className="glass-card border-sky-300/15 p-3.5">
              <p className="m-0 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-200/65"><CalendarDays size={13} /> Ежедневная серия</p>
              <p className="mb-0 mt-1 text-3xl font-black tabular-nums text-white">{event.current.streakDay}<span className="ml-1 text-sm text-gray-500">/ 5</span></p>
              <p className="mb-0 mt-1 text-[10px] leading-snug text-gray-500">
                {!event.current.hasCompletedDeposit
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
              disabled={!event.current.dailyClaimAvailable || busy || isBetaMode}
              onClick={() => void handleDailyClaim()}
            >
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Snowflake size={17} />}
              {busy
                ? 'Зачисляем…'
                : !event.current.hasCompletedDeposit
                  ? 'Пополните баланс для стрика'
                  : event.current.dailyClaimAvailable
                    ? 'Забрать снежок сегодня'
                    : 'Снежок на сегодня получен'}
            </button>
          )}

          {event.settled && event.results.length > 0 && (
            <section className="glass-card border-emerald-300/15 p-3.5">
              <h2 className="m-0 flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wider text-emerald-200"><Check size={16} /> Итоги турнира</h2>
              <div className="mt-2 flex flex-col gap-1.5">
                {event.results.map((result) => (
                  <p key={result.place} className="m-0 text-xs text-gray-300">{result.place}. {result.username ? `@${result.username}` : result.firstName} — {result.prize}</p>
                ))}
              </div>
            </section>
          )}

          <section className="glass-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="m-0 flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wider text-white"><Trophy size={16} className="text-sky-200" /> Таблица турнира</h2>
              <span className="shrink-0 rounded-full border border-sky-200/15 bg-sky-200/[0.07] px-2 py-1 text-[10px] font-bold text-sky-100/70">{(event.participantCount ?? event.leaderboard.length).toLocaleString('ru-RU')} участников</span>
            </div>
            <div className="mt-3 overflow-hidden rounded-2xl border border-sky-200/10 bg-[#090e17]/65">
              <div className="grid grid-cols-[32px_minmax(0,1fr)_54px_minmax(72px,auto)] items-center gap-1.5 border-b border-white/[0.07] bg-white/[0.025] px-2 py-2 text-[9px] font-extrabold uppercase tracking-wider text-gray-500">
                <span>#</span><span>Участник</span><span className="text-right">❄️</span><span className="text-right">Приз</span>
              </div>
              <div className="flex flex-col">
                {Array.from({ length: Math.max(Math.min(event.leaderboard.length, 20), event.prizes.length) }, (_, index) => {
                  const place = index + 1
                  const player = event.leaderboard[index] ?? null
                  const prize = event.prizes.find((item) => item.place === place)
                  return (
                    <div key={place} className={`grid grid-cols-[32px_minmax(0,1fr)_54px_minmax(72px,auto)] items-center gap-1.5 border-b border-white/[0.055] px-2 py-2 last:border-b-0 ${player?.isMe ? 'bg-sky-300/[0.08]' : ''}`}>
                      <span className={`flex h-7 w-7 items-center justify-center rounded-lg text-[10px] font-black ${place === 1 ? 'bg-amber-300/15 text-amber-200' : place === 2 ? 'bg-slate-200/10 text-slate-200' : place === 3 ? 'bg-orange-300/10 text-orange-200' : 'bg-white/[0.045] text-gray-500'}`}>
                        {place === 1 ? <Crown size={13} /> : place === 2 ? <Medal size={13} /> : place === 3 ? <Trophy size={12} /> : place}
                      </span>
                      <span className="flex min-w-0 items-center gap-2">
                        {player?.photoUrl ? (
                          <img src={player.photoUrl} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" referrerPolicy="no-referrer" />
                        ) : player ? (
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-300/25 to-blue-500/20 text-[10px] font-extrabold text-sky-100">{player.firstName?.trim().charAt(0).toUpperCase() || '?'}</span>
                        ) : (
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.035] text-[10px] text-gray-600">·</span>
                        )}
                        <span className={`min-w-0 truncate text-[11px] font-bold ${player?.isMe ? 'text-sky-100' : player ? 'text-gray-200' : 'text-gray-600'}`}>
                          {player ? `${player.username ? `@${player.username}` : player.firstName}${player.isMe ? ' · вы' : ''}` : 'Свободное место'}
                        </span>
                      </span>
                      <span className={`flex items-center justify-end gap-1 text-[11px] font-black tabular-nums ${player ? 'text-white' : 'text-gray-700'}`}>
                        {player?.snowballs ?? '—'}{player && <Snowflake size={12} className="shrink-0 text-sky-300" />}
                      </span>
                      <span className="flex min-w-0 items-center justify-end gap-1 text-right" title={prize ? `${prize.name} — ${placeLabel(prize.place)}` : 'Приз не предусмотрен'}>
                        {prize ? <><span className="shrink-0 text-sm">{prize.emoji}</span><span className="max-w-[72px] truncate text-[9px] font-extrabold text-gray-300">{prize.name}</span></> : <span className="text-[10px] text-gray-700">—</span>}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          <section className="glass-card p-3.5">
            <h2 className="m-0 flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wider text-white"><Gift size={16} className="text-sky-200" /> Как собирать снежки</h2>
            <ul className="mb-0 mt-2.5 flex list-none flex-col gap-2 p-0 text-[11px] leading-relaxed text-gray-400">
              <li>• Пополнения: 1 снежок за каждые 10 ⭐ эквивалента фактически оплаченной суммы. Бонусные звёзды не считаются.</li>
              <li>• Кейсы: за траты 100 / 250 / 500 / 1 000 / 2 000 / 5 000 ⭐ суммарно выдаётся 3 / 5 / 8 / 15 / 20 / 30 снежков. Апгрейдер не учитывается.</li>
              <li>• PvP: учитывается только чистая прибыль после комиссии — 1 снежок за каждые 10 ⭐. Остаток переносится на следующий выигрыш.</li>
              <li>• Ежедневная серия: день 1–5 даёт 1–5 снежков; после пропуска серия начинается заново.</li>
              <li>• Раунды PvP с тестовым ботом и действия в бета-режиме в рейтинг не идут.</li>
            </ul>
            <p className="mb-0 mt-3 flex items-center gap-1.5 border-t border-white/[0.06] pt-2.5 text-[10px] font-semibold text-gray-500"><Snowflake size={12} className="text-sky-300" /> Рейтинг и призы турнира считаются в снежинках.</p>
          </section>
        </>
      ) : (
        <div className="glass-card p-5 text-center text-sm text-gray-400">Турнир сейчас недоступен</div>
      )}
    </section>
  )
}
