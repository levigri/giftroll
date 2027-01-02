import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Check, ChevronDown, Crown, Gift, LoaderCircle, Medal, Snowflake, Trophy, Users } from 'lucide-react'
import { ApiError, getWinterEvent } from '../api/client'
import type { WinterEventState } from '../api/types'
import { tapFeedback } from '../telegram'
import { FALLBACK_PRIZE_IMAGE, STAR_ICON, prizeImage } from '../utils/assets'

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

const EVENT_END_FALLBACK = '2027-01-14T19:00:00.000Z'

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

function tournamentPrizeImage(prize: { name: string; emoji: string }): string {
  const name = prize.name.toLowerCase()
  if (name.includes('случайн') || name.includes('random')) return '/ui/prize-random.svg'
  if (name.includes('алмаз') || name.includes('diamond') || prize.emoji === '💎' || prize.emoji === '💍') return '/ui/prize-diamond.png'
  if (name.includes('ракет') || name.includes('rocket') || prize.emoji === '🚀') return '/ui/prize-rocket.png'
  if (name.includes('мишк') || name.includes('bear') || prize.emoji === '🧸') return '/ui/prize-bear.png'
  return prizeImage(prize.name, prize.emoji, 'NFT')
}

function tournamentPrizeAnimClass(prize: { name: string; emoji: string }): string {
  const name = prize.name.toLowerCase()
  if (name.includes('алмаз') || name.includes('diamond') || prize.emoji === '💎') return 'gr-prize-diamond'
  if (name.includes('ракет') || name.includes('rocket') || prize.emoji === '🚀') return 'gr-prize-rocket'
  if (name.includes('мишк') || name.includes('bear') || prize.emoji === '🧸') return 'gr-prize-bear'
  return 'gr-prize-bob'
}

export default function TournamentPage({ isBetaMode, isAdmin, adminProfile }: TournamentPageProps) {
  const [event, setEvent] = useState<WinterEventState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const [rulesOpen, setRulesOpen] = useState(false)
  const [adminPreview, setAdminPreview] = useState(false)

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
    const refresh = window.setInterval(() => void loadEvent(), isAdmin && adminPreview ? 5_000 : 30_000)
    const onFocus = () => void loadEvent()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(tick)
      window.clearInterval(refresh)
      window.removeEventListener('focus', onFocus)
    }
  }, [loadEvent, isAdmin, adminPreview])

  const eventEnd = event?.eventEndsAt ?? EVENT_END_FALLBACK
  const countdown = getCountdown(eventEnd, now)
  const active = event?.active !== false && countdown.days + countdown.hours + countdown.minutes + countdown.seconds > 0
  const displayLeaderboard = event?.leaderboard ?? []
  const displayParticipantCount = event?.participantCount ?? event?.leaderboard.length ?? 0
  const visibleLeaderboard = displayLeaderboard.slice(0, 10)
  const endDateLabel = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Asia/Qyzylorda' }).format(new Date(eventEnd))

  return (
    <section className="flex flex-col gap-3.5 pb-4">
      <header className="flex items-center justify-between gap-3 px-1 pt-1">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.18em] text-sky-300/70">Турнир GiftRoll</p>
          <h1 className="m-0 flex items-center gap-2 text-xl font-extrabold text-white">
            <Trophy size={22} className="text-sky-300" /> Турнир 2027
          </h1>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300/25 bg-sky-300/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
          <Trophy size={11} className="text-amber-300" /> 12 дней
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
              <p className="m-0 text-xs font-extrabold text-violet-100">Личный режим администратора</p>
              <p className="mb-0 mt-1 text-[10px] leading-snug text-violet-100/55">Кнопка покажет ваш настоящий аккаунт и число снежков. Эта строка видна только вам и не входит в общий топ или призы.</p>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-xl border border-violet-200/25 bg-violet-300/10 px-3 py-2 text-[10px] font-extrabold text-violet-100"
              aria-pressed={adminPreview}
              onClick={() => {
                tapFeedback('light')
                const willShow = !adminPreview
                setAdminPreview(willShow)
                setNotice(null)
                if (willShow) void loadEvent()
              }}
            >
              {adminPreview ? 'Скрыть тест' : 'Показать тест'}
            </button>
          </div>
          {adminPreview && <p className="mb-0 mt-2 text-[9px] font-extrabold uppercase tracking-wider text-violet-200/70">Личные снежки обновляются каждые 5 секунд · без ботов</p>}
        </section>
      )}
      {notice && <div className="rounded-2xl border border-emerald-300/25 bg-emerald-400/10 px-3 py-2.5 text-xs font-bold text-emerald-200" role="status">{notice}</div>}
      {error && <div className="rounded-2xl border border-red-300/25 bg-red-400/10 px-3 py-2.5 text-xs font-semibold text-red-200" role="alert">{error}</div>}

      {loading ? (
        <div className="glass-card flex items-center justify-center gap-2 p-7 text-sm font-semibold text-gray-400">
          <LoaderCircle size={17} className="animate-spin" /> Загружаем турнир…
        </div>
      ) : event ? (!active ? (
        <>
          <section className="glass-card border-sky-300/15 p-5 text-center">
            <h2 className="m-0 flex items-center justify-center gap-2 text-lg font-extrabold text-white"><Trophy size={20} className="text-sky-200" /> Турнир завершён</h2>
            <p className="mb-0 mt-1 text-xs text-gray-400">Турнир закончился. Призы уже начислены.</p>
          </section>
          <section className="glass-card border-emerald-300/15 p-3.5">
            <h2 className="m-0 flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wider text-emerald-200"><Check size={16} /> Результаты</h2>
            {event.results.length > 0 ? (
              <div className="mt-2 flex flex-col gap-1.5">
                {event.results.map((result) => (
                  <p key={result.place} className="m-0 text-xs text-gray-300">{result.place}. {result.username ? `@${result.username}` : result.firstName} — {result.prize}</p>
                ))}
              </div>
            ) : (
              <p className="mb-0 mt-2 text-xs text-gray-400">Результаты скоро появятся.</p>
            )}
            {(event.bonusWinners?.length ?? 0) > 0 && (
              <div className="mt-3 border-t border-white/[0.06] pt-2">
                <p className="m-0 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-200/80"><Gift size={12} /> Случайный приз +10 ⭐</p>
                <p className="mb-0 mt-1 text-[11px] leading-relaxed text-gray-300">
                  {(event.bonusWinners ?? []).map((lucky) => (lucky.username ? `@${lucky.username}` : lucky.firstName)).join(', ')}
                </p>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <section className="gr-card-enter relative overflow-hidden rounded-[24px] border border-sky-200/15 bg-[radial-gradient(ellipse_at_50%_0%,rgba(251,191,36,0.12),transparent_60%),linear-gradient(150deg,rgba(18,28,44,.95),rgba(13,14,21,.98))] p-3.5 shadow-[0_14px_38px_rgba(0,0,0,0.45)]">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="m-0 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-sky-100/85"><Crown size={14} className="gr-crown-bob text-amber-300" /> Пьедестал лидеров</h2>
              <span className="rounded-full border border-amber-300/25 bg-amber-400/10 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-amber-200">Топ-3</span>
            </div>
            {/* Классический пьедестал: 2 место слева — 1 место выше по центру — 3 место справа */}
            <div className="grid grid-cols-3 items-end gap-2">
              {([2, 1, 3] as const).map((place) => {
                const player = displayLeaderboard.find((entry) => entry.rank === place)
                const prize = event.prizes.find((entry) => entry.place === place)
                const isFirst = place === 1
                const isSecond = place === 2
                const delay = isFirst ? '0.2s' : isSecond ? '0.1s' : '0.02s'
                const heightClass = isFirst ? 'min-h-[196px]' : isSecond ? 'min-h-[172px]' : 'min-h-[160px]'
                const cardClass = isFirst
                  ? 'gr-podium-gold gr-card-sheen border-amber-300/60 bg-[linear-gradient(160deg,rgba(168,118,22,0.34),rgba(24,22,28,0.96)_72%)]'
                  : isSecond
                    ? 'gr-podium-rise border-slate-300/35 bg-[linear-gradient(160deg,rgba(148,163,184,0.18),rgba(20,22,32,0.95)_75%)]'
                    : 'gr-podium-rise border-orange-400/30 bg-[linear-gradient(160deg,rgba(194,104,48,0.18),rgba(20,20,28,0.95)_75%)]'
                const badgeClass = isFirst
                  ? 'bg-gradient-to-br from-amber-300 to-amber-500 text-[#1c1400] shadow-[0_0_12px_rgba(251,191,36,0.6)]'
                  : isSecond
                    ? 'bg-slate-200/20 text-slate-100 border border-slate-200/30'
                    : 'bg-orange-400/20 text-orange-200 border border-orange-300/30'

                return (
                  <article
                    key={place}
                    className={`relative flex ${heightClass} min-w-0 flex-col items-center overflow-hidden rounded-2xl border p-2 text-center ${cardClass}`}
                    style={isFirst ? undefined : { animationDelay: delay }}
                  >
                    <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-black ${badgeClass}`}>
                      {isFirst ? <Crown size={12} className="gr-crown-bob" /> : isSecond ? <Medal size={12} /> : <Trophy size={11} />}
                    </span>
                    {player?.photoUrl ? (
                      <img
                        src={player.photoUrl}
                        alt=""
                        className={`mt-1.5 rounded-full object-cover ${isFirst ? 'h-11 w-11 ring-2 ring-amber-300/75 shadow-[0_0_14px_rgba(251,191,36,0.45)]' : 'h-9 w-9 border border-white/15'}`}
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className={`mt-1.5 flex items-center justify-center rounded-full border border-sky-100/20 bg-sky-200/[0.08] font-black text-sky-100 ${isFirst ? 'h-11 w-11 text-xl ring-2 ring-amber-300/50' : 'h-9 w-9 text-base'}`}>?</span>
                    )}
                    <span className="mt-1.5 max-w-full truncate text-[9.5px] font-extrabold text-white">
                      {player ? (player.username ? `@${player.username}` : player.firstName) : 'Свободно'}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1 text-[10px] font-black tabular-nums text-white">
                      {player?.snowballs ?? '—'}
                      {player && <Snowflake size={11} className="text-sky-300" />}
                    </span>
                    {prize && (
                      <>
                        <span className="my-1.5 h-px w-full bg-white/[0.08]" />
                        <img
                          src={tournamentPrizeImage(prize)}
                          alt={prize.name}
                          className={`${tournamentPrizeAnimClass(prize)} object-contain drop-shadow-[0_6px_14px_rgba(125,211,252,.25)] ${isFirst ? 'h-14 w-14' : 'h-11 w-11'}`}
                          style={{ animationDelay: isFirst ? '0s' : isSecond ? '-0.8s' : '-1.6s' }}
                          loading="lazy"
                          onError={(imageEvent) => {
                            if (imageEvent.currentTarget.src !== FALLBACK_PRIZE_IMAGE) {
                              imageEvent.currentTarget.src = FALLBACK_PRIZE_IMAGE
                            }
                          }}
                        />
                        <span className="mt-auto max-w-full truncate pt-1 text-[8px] font-bold text-gray-200">{prize.name}</span>
                      </>
                    )}
                  </article>
                )
              })}
            </div>
          </section>

          <section className="gr-card-sheen relative flex items-center gap-3 overflow-hidden rounded-2xl border border-amber-300/35 bg-[linear-gradient(120deg,rgba(251,191,36,.18),rgba(16,185,129,.12))] px-3 py-3">
            <img src={STAR_ICON} alt="" className="gr-prize-bob h-10 w-10 shrink-0 object-contain drop-shadow-[0_4px_12px_rgba(251,191,36,.55)]" loading="lazy" />
            <div className="min-w-0 flex-1">
              <p className="m-0 text-[11px] font-extrabold leading-tight text-amber-100">Случайный приз среди участников</p>
              <p className="m-0 mt-0.5 text-[10px] font-semibold leading-snug text-emerald-100/80">{event.randomStars?.winners ?? 10} случайных игроков получат звёзды</p>
            </div>
            <span className="shrink-0 rounded-lg border border-amber-200/25 bg-amber-300/15 px-2 py-1 text-[11px] font-black text-amber-100">+{event.randomStars?.amount ?? 10} ⭐</span>
          </section>

          <div className="relative overflow-hidden rounded-3xl border border-sky-200/20 bg-[radial-gradient(ellipse_at_top_right,rgba(76,167,255,.2),transparent_55%),linear-gradient(145deg,rgba(21,31,55,.96),rgba(16,13,31,.98))] p-3.5 shadow-[0_16px_45px_rgba(30,70,140,.13)]">
            <Snowflake className="pointer-events-none absolute -right-3 -top-4 h-24 w-24 text-sky-100/[0.05]" />
            <div className="relative flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-100/70"><Users size={13} /> {displayParticipantCount.toLocaleString('ru-RU')} участников</span>
              <span className="rounded-full border border-sky-200/15 bg-sky-200/[0.07] px-2 py-1 text-[9px] font-extrabold uppercase tracking-wider text-sky-100/70">До {endDateLabel}</span>
            </div>
            <div className="relative mt-2 grid grid-cols-4 gap-1.5" aria-label="Обратный отсчёт до конца турнира">
              {([
                ['дней', countdown.days],
                ['часов', countdown.hours],
                ['минут', countdown.minutes],
                ['секунд', countdown.seconds],
              ] as const).map(([label, value]) => (
                <div key={label} className="rounded-xl border border-white/10 bg-black/30 px-1 py-2 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                  <div
                    key={`${label}-${value}`}
                    className={`text-xl font-black tabular-nums leading-none text-white ${label === 'секунд' ? 'gr-tick-pop' : ''}`}
                  >
                    {label === 'дней' ? value : pad(value)}
                  </div>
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
                <li>• Призы: 1 место — случайный NFT; 2 место — Алмаз (100 ⭐); 3 место — Ракета (50 ⭐); 4–5 места — Мишка (15 ⭐).</li>
                <li>• Случайный приз: среди всех участников случайно выберем 10 игроков — каждый получит по 10 ⭐.</li>
                <li>• Пополнения: 1 снежок за каждые 10 ⭐ эквивалента фактически оплаченной суммы. Бонусные звёзды не считаются.</li>
                <li>• Кейсы: за каждое оплаченное открытие отдельно (до 100 ⭐ — 0; 100–249 — +3; 250–499 — +5; 500–999 — +8; 1 000–1 999 — +15; 2 000–4 999 — +20; от 5 000 ⭐ — +30).</li>
                <li>• Слоты: за каждый выигрышный спин (выплата больше ставки) снежки начисляются по уровню ставки в ⭐.</li>
                <li>• Мины: за реальный раунд с множителем от 1.2× (10–99 ⭐ — +1; 100–249 — +3; 250–499 — +5; 500–999 — +8; 1 000–1 999 — +15; 2 000–4 999 — +20; от 5 000 ⭐ — +30). Первый такой раунд даёт +3 бонусом.</li>
                <li>• PvP и Айс Арена: 1 снежок за каждые 10 ⭐ чистой прибыли после комиссии. Остаток переносится на следующий выигрыш.</li>
                <li>• Рейд и Апгрейдер: снежки не начисляются.</li>
                <li>• Бета-режим и раунды PvP с тестовым ботом в рейтинг не идут.</li>
              </ul>
            </section>
          )}

          <div className="glass-card flex items-center justify-between gap-3 border-sky-300/20 bg-[linear-gradient(135deg,rgba(19,35,54,0.85),rgba(16,16,22,0.95))] p-4">
            <div>
              <p className="m-0 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-200/75"><Snowflake size={13} className="text-sky-300" /> Мои снежки</p>
              <p className="mb-0 mt-1 text-3xl font-black tabular-nums leading-none text-white">{event.current.snowballs.toLocaleString('ru-RU')}</p>
            </div>
            <div className="text-right">
              <p className="m-0 text-[10px] font-extrabold uppercase tracking-wider text-gray-400">Позиция</p>
              <p className="mb-0 mt-1 text-sm font-black text-sky-200">
                {isAdmin ? 'Личный счёт' : event.current.rank ? `#${event.current.rank}` : 'Вне топа'}
              </p>
              <p className="mb-0 mt-0.5 text-[9.5px] font-semibold text-gray-500">
                {isAdmin ? 'вне общего топа' : 'Слоты · Айс · Мины'}
              </p>
            </div>
          </div>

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
              <h2 className="m-0 flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wider text-white"><Trophy size={16} className="text-sky-200" /> Список участников</h2>
              <span className="shrink-0 text-[9px] font-bold uppercase tracking-wider text-gray-500">Рейтинг по снежинкам</span>
            </div>
            <div className="mt-2.5 flex flex-col">
              {displayLeaderboard.length === 0 ? (
                <p className="mb-0 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-4 text-center text-xs text-gray-500">Пока нет участников. Сыграй в новый режим и стань первым!</p>
              ) : visibleLeaderboard.map((player, index) => {
                const prize = event.prizes.find((item) => item.place === player.rank)
                return (
                  <div
                    key={`${player.rank}-${player.username ?? player.firstName}`}
                    className={`gr-rank-in grid grid-cols-[24px_30px_minmax(0,1fr)_auto_26px] items-center gap-2 border-b border-white/[0.06] py-2 last:border-b-0 transition-colors hover:bg-white/[0.025] ${player.isMe ? 'rounded-lg bg-sky-300/[0.09] px-1 text-sky-100' : 'text-gray-300'}`}
                    style={{ animationDelay: `${Math.min(index, 9) * 45}ms` }}
                  >
                    <span className={`text-[10px] font-black tabular-nums ${player.rank <= 3 ? 'text-amber-200' : 'text-gray-500'}`}>{player.rank}</span>
                    {player.photoUrl ? (
                      <img src={player.photoUrl} alt="" className="h-8 w-8 rounded-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-[10px] font-extrabold text-gray-300">{player.firstName?.trim().charAt(0).toUpperCase() || '?'}</span>
                    )}
                    <span className="min-w-0 truncate text-[11px] font-bold">{player.username ? `@${player.username}` : player.firstName}{player.isMe ? ' · вы' : ''}</span>
                    <span className="flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-white">{player.snowballs.toLocaleString('ru-RU')} <Snowflake size={12} className="text-sky-300" /></span>
                    <span className="flex justify-end" title={prize ? `${placeLabel(player.rank)}: ${prize.name}` : 'Приз не предусмотрен'}>
                      {prize && (
                        <img
                          src={tournamentPrizeImage(prize)}
                          alt={prize.name}
                          className="h-6 w-6 object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,.35)]"
                          loading="lazy"
                          onError={(imageEvent) => {
                            if (imageEvent.currentTarget.src !== FALLBACK_PRIZE_IMAGE) {
                              imageEvent.currentTarget.src = FALLBACK_PRIZE_IMAGE
                            }
                          }}
                        />
                      )}
                    </span>
                  </div>
                )
              })}
            </div>
            {isAdmin && adminPreview && (
              <div className="mt-2 grid grid-cols-[24px_30px_minmax(0,1fr)_auto_26px] items-center gap-2 rounded-xl border border-violet-300/20 bg-violet-400/[0.07] px-1 py-2" role="status">
                <span className="text-[6px] font-black uppercase tracking-tighter text-violet-200">ТЕСТ</span>
                {adminProfile?.photoUrl ? (
                  <img src={adminProfile.photoUrl} alt="" className="h-8 w-8 rounded-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-200/10 text-[10px] font-extrabold text-violet-100">{adminProfile?.firstName.trim().charAt(0).toUpperCase() || '?'}</span>
                )}
                <span className="min-w-0 truncate text-[11px] font-bold text-violet-100">{adminProfile?.username ? `@${adminProfile.username}` : adminProfile?.firstName ?? 'Вы'} · вы</span>
                <span className="flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-white">{event.current.snowballs.toLocaleString('ru-RU')} <Snowflake size={12} className="text-sky-300" /></span>
                <span className="text-center text-[10px] text-violet-200" title="Личный тестовый счёт, не входит в общий топ">●</span>
              </div>
            )}
          </section>
        </>
      )) : (
        <div className="glass-card p-5 text-center text-sm text-gray-400">Турнир сейчас недоступен</div>
      )}
    </section>
  )
}
