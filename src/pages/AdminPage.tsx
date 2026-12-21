import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Activity, ArrowLeft, CalendarDays, Coins, LoaderCircle, Package, Plus, Save, Search, Shield } from 'lucide-react'
import {
  adminCreateChannelTask,
  adminBanUser,
  adminGetBans,
  adminGetHistory,
  adminGetTasks,
  adminGetUser,
  adminSearchUsers,
  adminSearchUsersForBan,
  adminUnbanUser,
  adminUpdateTask,
  ApiError,
} from '../api/client'
import type {
  AdminHistoryResponse,
  AdminBanUser,
  AdminBalanceCredit,
  AdminTask,
  AdminUserDetails,
  AdminUserSummary,
  GameCurrency,
} from '../api/types'
import { formatCurrency } from '../utils/gameCurrency'

function formatDate(value: string): string {
  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function displayName(user: Pick<AdminUserSummary, 'username' | 'firstName'>): string {
  return user.username ? `@${user.username}` : user.firstName
}

function amountClass(amount: number): string {
  return amount >= 0 ? 'text-emerald-300' : 'text-rose-300'
}

function groupBalanceCredits(credits: AdminBalanceCredit[]) {
  const groups = new Map<string, { source: string; currency: GameCurrency; amount: number }>()
  for (const credit of credits) {
    const key = `${credit.source}:${credit.currency}`
    const group = groups.get(key)
    if (group) group.amount += credit.amount
    else groups.set(key, { source: credit.source, currency: credit.currency, amount: credit.amount })
  }
  return [...groups.values()].sort((left, right) => right.amount - left.amount)
}

export default function AdminPage() {
  const [section, setSection] = useState<'players' | 'history' | 'tasks' | 'bans'>('players')
  const [historyView, setHistoryView] = useState<'deposits' | 'pvp' | 'cases' | 'upgrades' | 'mines'>('deposits')
  const [query, setQuery] = useState('')
  const [userSort, setUserSort] = useState<'balance_desc' | 'balance_asc' | 'username_asc'>('balance_desc')
  const [users, setUsers] = useState<AdminUserSummary[]>([])
  const [bannedUsers, setBannedUsers] = useState<AdminBanUser[]>([])
  const [banSearchResults, setBanSearchResults] = useState<AdminBanUser[]>([])
  const [banQuery, setBanQuery] = useState('')
  const [banReasonDraft, setBanReasonDraft] = useState('Мультиаккаунты')
  const [banSearching, setBanSearching] = useState(false)
  const [banActionId, setBanActionId] = useState<string | null>(null)
  const [selectedUser, setSelectedUser] = useState<AdminUserDetails | null>(null)
  const [history, setHistory] = useState<AdminHistoryResponse>({ deposits: [], pvp: [], cases: [], upgrades: [], mines: [] })
  const [managedTasks, setManagedTasks] = useState<AdminTask[]>([])
  const [rewardDrafts, setRewardDrafts] = useState<Record<string, string>>({})
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({})
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null)
  const [taskNotice, setTaskNotice] = useState<string | null>(null)
  const [newChannel, setNewChannel] = useState('')
  const [newReward, setNewReward] = useState('5')
  const [newLimit, setNewLimit] = useState('100')
  const [searching, setSearching] = useState(false)
  const [loadingUser, setLoadingUser] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const searchSequence = useRef(0)
  const banSearchSequence = useRef(0)

  useEffect(() => {
    let active = true
    void Promise.all([adminGetHistory(), adminGetTasks(), adminGetBans()])
      .then(([activity, tasks, bans]) => {
        if (!active) return
        setHistory(activity)
        setManagedTasks(tasks)
        setBannedUsers(bans)
        setRewardDrafts(Object.fromEntries(tasks.map((task) => [task.id, String(task.reward)])))
        setLimitDrafts(Object.fromEntries(tasks.map((task) => [task.id, task.maxCompletions == null ? '' : String(task.maxCompletions)])))
      })
      .catch(() => {
        if (active) setError('Не удалось загрузить данные админ-панели')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (section !== 'bans') return
    const value = banQuery.trim()
    const sequence = ++banSearchSequence.current
    if (!value) {
      setBanSearchResults([])
      setBanSearching(false)
      return
    }

    setBanSearching(true)
    const timer = window.setTimeout(() => {
      void adminSearchUsersForBan(value)
        .then((items) => {
          if (sequence === banSearchSequence.current) setBanSearchResults(items)
        })
        .catch((err: unknown) => {
          if (sequence === banSearchSequence.current) {
            setError(err instanceof ApiError ? err.message : 'Не удалось найти пользователя')
            setBanSearchResults([])
          }
        })
        .finally(() => {
          if (sequence === banSearchSequence.current) setBanSearching(false)
        })
    }, 250)

    return () => {
      window.clearTimeout(timer)
      banSearchSequence.current += 1
    }
  }, [section, banQuery])

  useEffect(() => {
    const value = query.trim()
    const sequence = ++searchSequence.current
    setSearching(true)
    const timer = window.setTimeout(() => {
      void adminSearchUsers(value, userSort)
        .then((items) => {
          if (sequence === searchSequence.current) {
            setUsers(items.filter((user) => user.firstName.trim().toLowerCase() !== 'dev user' && user.id !== '11111111'))
            setError(null)
          }
        })
        .catch((err: unknown) => {
          if (sequence === searchSequence.current) {
            setError(err instanceof ApiError ? err.message : 'Не удалось найти пользователей')
            setUsers([])
          }
        })
        .finally(() => {
          if (sequence === searchSequence.current) setSearching(false)
        })
    }, 250)

    return () => {
      window.clearTimeout(timer)
      searchSequence.current += 1
    }
  }, [query, userSort])

  const selectUser = async (user: AdminUserSummary) => {
    setLoadingUser(true)
    setError(null)
    try {
      setSelectedUser(await adminGetUser(user.id))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось открыть профиль игрока')
    } finally {
      setLoadingUser(false)
    }
  }

  const changeSection = (next: 'players' | 'history' | 'tasks' | 'bans') => {
    setSection(next)
    setSelectedUser(null)
    setQuery('')
    setError(null)
  }

  const toggleUserBan = async (user: AdminBanUser) => {
    const reason = banReasonDraft.trim()
    if (!user.isBanned && !reason) {
      setError('Укажи причину блокировки')
      return
    }

    setBanActionId(user.id)
    setError(null)
    setTaskNotice(null)
    try {
      if (user.isBanned) {
        await adminUnbanUser(user.id)
        setBannedUsers((current) => current.filter((item) => item.id !== user.id))
        setBanSearchResults((current) => current.map((item) => item.id === user.id ? { ...item, isBanned: false, banReason: null } : item))
        setTaskNotice(`Блокировка снята: ${displayName(user)}`)
      } else {
        const banned = await adminBanUser(user.id, reason)
        setBannedUsers((current) => [banned, ...current.filter((item) => item.id !== banned.id)])
        setBanSearchResults((current) => current.map((item) => item.id === banned.id ? banned : item))
        setTaskNotice(`Заблокирован ${displayName(banned)} · ${reason}`)
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось изменить блокировку')
    } finally {
      setBanActionId(null)
    }
  }

  const saveTask = async (task: AdminTask) => {
    const reward = Number(rewardDrafts[task.id])
    const rawLimit = limitDrafts[task.id]?.trim() ?? ''
    const maxCompletions = rawLimit ? Number(rawLimit) : null
    if (!Number.isInteger(reward) || reward < 1 || (maxCompletions !== null && (!Number.isInteger(maxCompletions) || maxCompletions < 1))) {
      setError('Награда и лимит должны быть положительными целыми числами')
      return
    }

    setSavingTaskId(task.id)
    setError(null)
    setTaskNotice(null)
    try {
      const updated = await adminUpdateTask(task.id, { reward, maxCompletions })
      setManagedTasks((current) => current.map((item) => item.id === updated.id ? updated : item))
      setTaskNotice(`Сохранено: ${updated.title}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось сохранить задание')
    } finally {
      setSavingTaskId(null)
    }
  }

  const toggleTask = async (task: AdminTask) => {
    setSavingTaskId(task.id)
    setError(null)
    setTaskNotice(null)
    try {
      const updated = await adminUpdateTask(task.id, { active: !task.active })
      setManagedTasks((current) => current.map((item) => item.id === updated.id ? updated : item))
      setTaskNotice(updated.active ? `Задание «${updated.title}» опубликовано` : `Задание «${updated.title}» скрыто`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось изменить публикацию задания')
    } finally {
      setSavingTaskId(null)
    }
  }

  const createSubscriptionTask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const reward = Number(newReward)
    const maxCompletions = Number(newLimit)
    if (!newChannel.trim() || !Number.isInteger(reward) || reward < 1 || !Number.isInteger(maxCompletions) || maxCompletions < 1) {
      setError('Укажи канал, целую награду и лимит выполнений')
      return
    }

    setSavingTaskId('new')
    setError(null)
    setTaskNotice(null)
    try {
      const created = await adminCreateChannelTask({
        channelUsername: newChannel.trim(),
        reward,
        maxCompletions,
      })
      setManagedTasks((current) => [...current, created])
      setRewardDrafts((current) => ({ ...current, [created.id]: String(created.reward) }))
      setLimitDrafts((current) => ({ ...current, [created.id]: String(created.maxCompletions ?? '') }))
      setNewChannel('')
      setTaskNotice(`Задание «${created.title}» опубликовано`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось создать задание')
    } finally {
      setSavingTaskId(null)
    }
  }

  return (
    <section className="flex flex-col gap-4 pb-4">
      <header className="flex items-center gap-3 px-1 pt-1">
        {selectedUser ? (
          <button
            type="button"
            onClick={() => setSelectedUser(null)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-gray-300 transition hover:bg-white/10 hover:text-white"
            aria-label="Назад к поиску"
          >
            <ArrowLeft size={18} />
          </button>
        ) : (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-300/20 bg-amber-400/10 text-amber-300">
            <Shield size={19} />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="m-0 truncate text-xl font-extrabold text-white">Админ-панель</h1>
          <p className="m-0 mt-0.5 text-xs text-gray-500">Управление игроками и операциями</p>
        </div>
      </header>

      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-white/10 bg-black/20 p-1">
        {([
          ['players', 'Игроки'],
          ['history', 'История'],
          ['tasks', 'Задания'],
          ['bans', 'Баны'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => changeSection(id)}
            className={`rounded-xl px-2 py-2.5 text-xs font-extrabold transition ${
              section === id ? 'bg-white/10 text-amber-300' : 'text-gray-500 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {section === 'players' && !selectedUser && (
        <div className="flex flex-col gap-2">
          <div className="glass-card flex items-center gap-3 p-3">
            <Search size={18} className="shrink-0 text-gray-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Telegram ID или username"
              className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-gray-600"
              autoComplete="off"
              inputMode="search"
            />
            {searching && <LoaderCircle size={17} className="animate-spin text-amber-300" />}
          </div>
          <label className="glass-card flex items-center justify-between gap-3 px-3 py-2.5 text-xs font-bold text-gray-400">
            Сортировка
            <select
              value={userSort}
              onChange={(event) => setUserSort(event.target.value as typeof userSort)}
              className="max-w-[62%] rounded-lg border border-white/10 bg-[#15161b] px-2 py-1.5 text-xs font-bold text-white outline-none"
            >
              <option value="balance_desc">Общий баланс: больше → меньше</option>
              <option value="balance_asc">Общий баланс: меньше → больше</option>
              <option value="username_asc">Ник: А → Я</option>
            </select>
          </label>
        </div>
      )}

      {error && <div role="alert" className="rounded-xl border border-rose-400/20 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</div>}

      {section === 'bans' && (
        <div className="flex flex-col gap-3">
          <section className="glass-card flex flex-col gap-3 p-3">
            <div>
              <h2 className="m-0 text-sm font-extrabold text-white">Заблокировать игрока</h2>
              <p className="mb-0 mt-1 text-xs text-gray-500">Поиск по Telegram ID, username или имени</p>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2.5">
              <Search size={16} className="shrink-0 text-gray-500" />
              <input
                value={banQuery}
                onChange={(event) => setBanQuery(event.target.value)}
                placeholder="Например, 123456789 или username"
                className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-gray-600"
                autoComplete="off"
                inputMode="search"
              />
              {banSearching && <LoaderCircle size={16} className="animate-spin text-amber-300" />}
            </div>
            <label className="flex flex-col gap-1 text-xs font-bold text-gray-400">
              Причина блокировки
              <input
                value={banReasonDraft}
                onChange={(event) => setBanReasonDraft(event.target.value)}
                maxLength={160}
                placeholder="Например, мультиаккаунты"
                className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-600 focus:border-amber-300/40"
              />
            </label>
          </section>

          {taskNotice && <div role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-sm font-bold text-emerald-300">{taskNotice}</div>}

          {banQuery.trim() && !banSearching && (
            <section className="glass-card p-3">
              <h2 className="mb-2 mt-0 text-sm font-extrabold text-gray-300">Найденные аккаунты · {banSearchResults.length}</h2>
              {banSearchResults.length === 0 ? (
                <p className="m-0 py-2 text-center text-sm text-gray-500">Пользователи не найдены</p>
              ) : (
                <ul className="m-0 list-none divide-y divide-white/5 p-0">
                  {banSearchResults.map((user) => (
                    <li key={user.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${user.isBanned ? 'bg-rose-400/10 text-rose-300' : 'bg-white/[0.05] text-gray-400'}`}>
                        <Shield size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-extrabold text-white">{displayName(user)}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-gray-500">ID {user.id} · {user.balance} ⭐{user.isBanned ? ` · ${user.banReason ?? 'Заблокирован'}` : ''}</span>
                      </span>
                      <button
                        type="button"
                        disabled={banActionId === user.id}
                        onClick={() => void toggleUserBan(user)}
                        className={`shrink-0 rounded-xl border px-3 py-2 text-xs font-extrabold transition disabled:opacity-50 ${user.isBanned ? 'border-emerald-300/20 bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/15' : 'border-rose-300/20 bg-rose-400/10 text-rose-200 hover:bg-rose-400/15'}`}
                      >
                        {banActionId === user.id ? <LoaderCircle size={14} className="animate-spin" /> : user.isBanned ? 'Разбанить' : 'Забанить'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="glass-card p-3">
            <h2 className="mb-2 mt-0 text-sm font-extrabold text-gray-300">
              Заблокированные аккаунты <span className="font-semibold text-gray-500">· {bannedUsers.length}</span>
            </h2>
            {bannedUsers.length === 0 ? (
              <p className="m-0 py-2 text-center text-sm text-gray-500">Заблокированных аккаунтов нет</p>
            ) : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {bannedUsers.map((user) => (
                  <li key={user.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-400/10 text-rose-300"><Shield size={16} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold text-white">{displayName(user)}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-gray-500">ID {user.id} · Причина: {user.banReason ?? 'не указана'}</span>
                      <span className="mt-0.5 block text-[10px] text-gray-600">Обновлён {formatDate(user.updatedAt)}</span>
                    </span>
                    <button
                      type="button"
                      disabled={banActionId === user.id}
                      onClick={() => void toggleUserBan(user)}
                      className="shrink-0 rounded-xl border border-emerald-300/20 bg-emerald-400/10 px-3 py-2 text-xs font-extrabold text-emerald-300 transition hover:bg-emerald-400/15 disabled:opacity-50"
                    >
                      {banActionId === user.id ? <LoaderCircle size={14} className="animate-spin" /> : 'Разбанить'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {section === 'players' && loadingUser && (
        <div className="glass-card flex items-center justify-center gap-2 p-6 text-sm text-gray-400">
          <LoaderCircle size={18} className="animate-spin" /> Загружаю профиль…
        </div>
      )}

      {section === 'players' && !selectedUser && !searching && (
        <section className="glass-card p-3">
          <h2 className="mb-2 mt-0 text-sm font-extrabold text-gray-300">
            {query.trim() ? 'Результаты поиска' : `Баланс от 50 ⭐ или есть NFT`} <span className="font-semibold text-gray-500">· {users.length}</span>
          </h2>
          {users.length === 0 ? (
            <p className="m-0 py-3 text-center text-sm text-gray-500">Подходящих игроков не найдено</p>
          ) : (
            <ul className="m-0 list-none divide-y divide-white/5 p-0">
              {users.map((user) => {
                const inventory = user.inventory ?? []
                const inventoryCount = user.inventoryCount ?? inventory.length
                return <li key={user.id}>
                  <button
                    type="button"
                    onClick={() => void selectUser(user)}
                    className="flex w-full items-center justify-between gap-3 py-3 text-left transition hover:bg-white/[0.03]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold text-white">{displayName(user)}</span>
                      <span className="mt-1 block text-xs text-gray-500">ID {user.id} · {formatDate(user.createdAt)}</span>
                      <span className="mt-1 block truncate text-[11px] text-violet-200/80">
                        {inventoryCount === 0
                          ? 'Инвентарь пуст'
                          : `NFT: ${inventory.map((item) => `${item.prizeEmoji} ${item.prizeName}`).join(' · ')}${inventoryCount > inventory.length ? ` · +${inventoryCount - inventory.length}` : ''}`}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-extrabold text-amber-300">{user.totalBalance ?? user.balance} ⭐</span>
                      <span className="mt-0.5 block text-[10px] text-gray-500">{user.balance} ⭐ + NFT {user.inventoryValue ?? 0} ⭐</span>
                    </span>
                  </button>
                </li>
              })}
            </ul>
          )}
        </section>
      )}

      {section === 'players' && selectedUser && !loadingUser && (
        <>
          <section className="glass-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {selectedUser.user.photoUrl ? (
                  <img src={selectedUser.user.photoUrl} alt="" className="h-12 w-12 rounded-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10 text-lg font-extrabold text-gray-300">
                    {selectedUser.user.firstName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <h2 className="m-0 truncate text-lg font-extrabold text-white">
                    {selectedUser.user.firstName} {selectedUser.user.lastName || ''}
                  </h2>
                  <p className="m-0 mt-0.5 truncate text-sm text-gray-400">
                    {selectedUser.user.username ? `@${selectedUser.user.username}` : 'Без username'} · ID {selectedUser.user.id}
                  </p>
                </div>
              </div>
              {selectedUser.user.isBetaMode && <span className="rounded-full bg-violet-400/10 px-2 py-1 text-[10px] font-bold text-violet-300">БЕТА</span>}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-white/[0.04] p-3">
                <p className="m-0 text-xs text-gray-500">Stars</p>
                <p className="m-0 mt-1 text-lg font-extrabold text-amber-300">{formatCurrency(selectedUser.user.balance, 'STARS')}</p>
              </div>
              <div className="rounded-xl bg-white/[0.04] p-3">
                <p className="m-0 text-xs text-gray-500">Gram</p>
                <p className="m-0 mt-1 text-lg font-extrabold text-sky-300">{formatCurrency(selectedUser.user.gramBalance, 'GRAMS')}</p>
              </div>
              <div className="rounded-xl bg-white/[0.04] p-3">
                <p className="m-0 text-xs text-gray-500">Crypto</p>
                <p className="m-0 mt-1 text-lg font-extrabold text-cyan-300">{formatCurrency(selectedUser.user.cryptoBalance, 'CRYPTO')}</p>
              </div>
              <div className="rounded-xl bg-white/[0.04] p-3">
                <p className="m-0 text-xs text-gray-500">Регистрация</p>
                <p className="m-0 mt-1 text-xs font-bold text-white">{formatDate(selectedUser.user.createdAt)}</p>
              </div>
              <div className="col-span-2 rounded-xl bg-white/[0.04] p-3">
                <p className="m-0 text-xs text-gray-500">Реферальный код · пригласил</p>
                <p className="m-0 mt-1 break-all text-sm font-bold text-white">{selectedUser.user.refCode} · {selectedUser.user.referredBy ?? 'нет'}</p>
              </div>
            </div>
          </section>

          <section className="glass-card p-4">
            <h2 className="mb-3 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Coins size={17} className="text-amber-300" />Депозиты ({selectedUser.deposits.length})</h2>
            {selectedUser.deposits.length === 0 ? <p className="m-0 text-sm text-gray-500">Пополнений нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {selectedUser.deposits.map((deposit) => (
                  <li key={deposit.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-bold text-white">{formatCurrency(
                        deposit.currency === 'GRAMS'
                          ? (deposit.gramsAmount ?? 0) * (1 + (deposit.bonusPercent ?? 0) / 100)
                          : deposit.currency === 'CRYPTO'
                            ? (deposit.cryptoAmount ?? 0)
                            : deposit.amount + Math.floor((deposit.amount * (deposit.bonusPercent ?? 0)) / 100),
                        deposit.currency,
                      )}</span>
                      <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${deposit.status === 'completed' ? 'bg-emerald-400/10 text-emerald-300' : 'bg-white/10 text-gray-300'}`}>{deposit.status}</span>
                    </div>
                    <p className="mb-0 mt-1 text-xs text-gray-500">{formatDate(deposit.createdAt)}{deposit.gramsAmount !== null ? ` · ${deposit.gramsAmount} TON` : ''}</p>
                    {deposit.txHash && <p className="mb-0 mt-1 break-all text-[10px] text-gray-600">TX: {deposit.txHash}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass-card p-4">
            <h2 className="mb-3 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Coins size={17} className="text-emerald-300" />Начисления и источники ({selectedUser.balanceCredits.length})</h2>
            {selectedUser.balanceCredits.length === 0 ? <p className="m-0 text-sm text-gray-500">Начислений пока нет</p> : (
              <>
                <div className="mb-3 grid grid-cols-2 gap-2">
                  {groupBalanceCredits(selectedUser.balanceCredits).map((group) => (
                    <div key={`${group.source}:${group.currency}`} className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-2.5">
                      <p className="m-0 truncate text-[11px] font-semibold text-gray-400">{group.source}</p>
                      <p className="mb-0 mt-1 text-sm font-extrabold text-emerald-300">{formatCurrency(group.amount, group.currency)}</p>
                    </div>
                  ))}
                </div>
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {selectedUser.balanceCredits.map((credit) => (
                  <li key={credit.id} className="flex items-start justify-between gap-3 py-3 last:pb-0">
                    <div className="min-w-0">
                      <p className="m-0 text-sm font-bold text-white">{credit.source}</p>
                      <p className="mb-0 mt-1 text-xs text-gray-400">{credit.details || 'Без описания'}</p>
                      <p className="mb-0 mt-1 text-[11px] text-gray-600">{formatDate(credit.createdAt)}</p>
                    </div>
                    <span className={`shrink-0 text-sm font-extrabold ${amountClass(credit.amount)}`}>+{formatCurrency(credit.amount, credit.currency)}</span>
                  </li>
                ))}
              </ul>
              </>
            )}
          </section>

          <section className="glass-card p-4">
            <h2 className="mb-3 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Package size={17} className="text-amber-300" />Открытия кейсов ({selectedUser.caseOpens.length})</h2>
            {selectedUser.caseOpens.length === 0 ? <p className="m-0 text-sm text-gray-500">Открытий кейсов нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {selectedUser.caseOpens.map((entry) => (
                  <li key={entry.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-xl">{entry.prizeEmoji || '🎁'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold text-white">
                        {entry.isBetaMode ? 'БЕТА · ТЕСТ · ' : 'КЕЙС ОТКРЫТ · ВЫИГРЫШ · '}
                        {entry.prizeType === 'BALANCE' ? `+${formatCurrency(entry.prizePrice, entry.currency)}` : `${entry.prizeName} · ${formatCurrency(entry.prizePrice, entry.currency)}`}
                      </span>
                      <span className="mt-1 block truncate text-xs text-gray-400">Кейс «{entry.caseName}» · потрачено {formatCurrency(entry.casePrice ?? 0, entry.currency)} · {entry.prizeType}{entry.isBetaMode ? ' · не начислено' : ''}</span>
                      <span className="mt-1 block text-[11px] text-gray-600">{formatDate(entry.createdAt)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass-card p-4">
            <h2 className="mb-3 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Activity size={17} className="text-violet-300" />Апгрейдер ({selectedUser.upgraderAttempts.length})</h2>
            {selectedUser.upgraderAttempts.length === 0 ? <p className="m-0 text-sm text-gray-500">Попыток апгрейда нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {selectedUser.upgraderAttempts.map((attempt) => (
                  <li key={attempt.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="m-0 text-sm font-extrabold text-white">
                          {attempt.targetNftEmoji} {attempt.targetNftName}
                          <span className="ml-2 text-xs font-bold text-gray-500">{attempt.chance.toFixed(2)}%</span>
                        </p>
                        <p className="mb-0 mt-1 text-xs text-gray-400">
                          Ставка {formatCurrency(attempt.betAmount, attempt.currency)} · цель {formatCurrency(attempt.targetNftPrice, attempt.currency)}
                        </p>
                        <p className="mb-0 mt-1 text-[11px] text-gray-600">{formatDate(attempt.createdAt)}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-extrabold ${attempt.isBetaMode ? 'bg-violet-400/10 text-violet-300' : attempt.win ? 'bg-emerald-400/10 text-emerald-300' : 'bg-rose-400/10 text-rose-300'}`}>
                        {attempt.isBetaMode ? `БЕТА · ${attempt.win ? 'ПОБЕДА' : 'ПРОИГРЫШ'}` : attempt.win ? 'ПОБЕДА' : 'ПРОИГРЫШ'}
                      </span>
                    </div>
                    <p className="mb-0 mt-2 text-xs text-gray-300">
                      {attempt.win
                        ? attempt.isBetaMode
                          ? `Тестовый результат: выпал бы NFT «${attempt.targetNftName}» (${formatCurrency(attempt.targetNftPrice, attempt.currency)}), расчётная выплата ${formatCurrency(attempt.winAmount, attempt.currency)}.`
                          : `Выигран NFT «${attempt.targetNftName}» (${formatCurrency(attempt.targetNftPrice, attempt.currency)}), выплата ${formatCurrency(attempt.winAmount, attempt.currency)}.`
                        : `${attempt.isBetaMode ? 'БЕТА · ' : ''}АПГРЕЙД ПРОИГРАН · NFT не выпал, ставка ${formatCurrency(attempt.betAmount, attempt.currency)}${attempt.isBetaMode ? ' не списана' : ' сгорела'}.`}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass-card p-4">
            <h2 className="mb-3 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Package size={17} className="text-violet-300" />Инвентарь ({selectedUser.inventory.length})</h2>
            {selectedUser.inventory.length === 0 ? <p className="m-0 text-sm text-gray-500">Предметов нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {selectedUser.inventory.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-xl">{item.prizeEmoji}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-white">{item.prizeName}</span>
                      <span className="mt-1 block text-xs text-gray-500"><CalendarDays size={12} className="mr-1 inline" />{formatDate(item.createdAt)} · {item.status}</span>
                    </span>
                    <span className="shrink-0 text-xs font-bold text-amber-300">{formatCurrency(item.prizePrice, 'STARS')}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {section === 'history' && (
        <>
          <div className="grid grid-cols-5 gap-1 rounded-2xl border border-white/10 bg-black/20 p-1">
            {([
              ['deposits', 'Пополнения'],
              ['pvp', 'PvP'],
              ['cases', 'Кейсы'],
              ['upgrades', 'Апгрейд'],
              ['mines', 'Мины'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setHistoryView(id)}
                className={`rounded-xl px-1 py-2.5 text-[10px] font-extrabold transition ${
                  historyView === id ? 'bg-white/10 text-amber-300 shadow-inner' : 'text-gray-500 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {historyView === 'deposits' && <section className="glass-card p-4">
            <h2 className="mb-2 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Coins size={17} className="text-emerald-300" />Пополнения ({history.deposits.length})</h2>
            {history.deposits.length === 0 ? <p className="m-0 text-sm text-gray-500">Успешных пополнений пока нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {history.deposits.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="m-0 truncate text-sm font-extrabold text-white">{item.username ? `@${item.username}` : item.firstName}</p>
                      <p className="mb-0 mt-1 text-xs text-gray-500">ID {item.userId} · {item.currency} · {formatDate(item.createdAt)}</p>
                    </div>
                    <span className="shrink-0 text-sm font-extrabold text-emerald-300">+{formatCurrency(item.amount, item.currency as GameCurrency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>}

          {historyView === 'pvp' && <section className="glass-card p-4">
            <h2 className="mb-2 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Activity size={17} className="text-sky-300" />Результаты PvP ({history.pvp.length})</h2>
            {history.pvp.length === 0 ? <p className="m-0 text-sm text-gray-500">Завершённых PvP-раундов пока нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {history.pvp.map((item) => (
                  <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="m-0 truncate text-sm font-extrabold text-white">{item.username ? `@${item.username}` : item.firstName} <span className="font-semibold text-gray-500">· ID {item.userId}</span></p>
                        <p className="mb-0 mt-1 text-xs text-gray-400">Раунд {item.roundId} · ставка {formatCurrency(item.betAmount, item.currency)} · банк {formatCurrency(item.totalPot, item.currency)}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-extrabold ${item.outcome === 'WIN' ? 'bg-emerald-400/10 text-emerald-300' : item.outcome === 'REFUND' ? 'bg-amber-400/10 text-amber-300' : 'bg-rose-400/10 text-rose-300'}`}>
                        {item.outcome === 'WIN' ? 'ПОБЕДА' : item.outcome === 'REFUND' ? 'ВОЗВРАТ' : 'ПРОИГРЫШ'}
                      </span>
                    </div>
                    <p className={`mb-0 mt-2 text-sm font-bold ${item.outcome === 'WIN' ? 'text-emerald-200' : item.outcome === 'REFUND' ? 'text-amber-200' : 'text-rose-200'}`}>{item.result}</p>
                    <p className="mb-0 mt-1 text-[11px] text-gray-600">{formatDate(item.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>}

          {historyView === 'cases' && <section className="glass-card p-4">
            <h2 className="mb-2 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Package size={17} className="text-amber-300" />Открытия кейсов ({history.cases.length})</h2>
            {history.cases.length === 0 ? <p className="m-0 text-sm text-gray-500">Открытий пока нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {history.cases.map((item) => (
                  <li key={item.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-xl">{item.prizeEmoji}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold text-white">{item.username ? `@${item.username}` : item.firstName} <span className="font-medium text-gray-500">· {item.title}</span></span>
                      <span className="mt-1 block text-xs text-gray-400">Потрачено: {item.isBetaMode ? `0 ${formatCurrency(0, item.currency)} · БЕТА` : formatCurrency(item.casePrice, item.currency)}</span>
                      <span className={`mt-1 block text-xs font-bold ${item.isBetaMode ? 'text-violet-300' : 'text-emerald-200'}`}>{item.isBetaMode ? 'БЕТА · тестовый результат, приз не начислен' : `Выпало: ${item.prizeType === 'BALANCE' ? `+${formatCurrency(item.prizePrice, item.currency)}` : `${item.prizeEmoji} ${item.prizeName} · ${formatCurrency(item.prizePrice, item.currency)}`}`}</span>
                      <span className="mt-1 block text-[11px] text-gray-600">ID {item.userId} · {formatDate(item.createdAt)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>}

          {historyView === 'mines' && <section className="glass-card p-4">
            <h2 className="mb-2 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Shield size={17} className="text-rose-300" />Игры «Мины» ({history.mines.length})</h2>
            {history.mines.length === 0 ? <p className="m-0 text-sm text-gray-500">Игр в «Мины» пока нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {history.mines.map((item) => {
                  const statusLabel = item.status === 'cashed'
                    ? 'ВЫИГРЫШ'
                    : item.status === 'lost'
                      ? 'ПРОИГРЫШ'
                      : item.status === 'cancelled'
                        ? 'ОТМЕНА'
                        : 'В ИГРЕ'
                  const statusClass = item.status === 'cashed'
                    ? 'bg-emerald-400/10 text-emerald-300'
                    : item.status === 'lost'
                      ? 'bg-rose-400/10 text-rose-300'
                      : item.status === 'cancelled'
                        ? 'bg-amber-400/10 text-amber-300'
                        : 'bg-white/10 text-gray-400'
                  return (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="m-0 truncate text-sm font-extrabold text-white">{item.username ? `@${item.username}` : item.firstName} <span className="font-semibold text-gray-500">· ID {item.userId}</span></p>
                          <p className="mb-0 mt-1 text-xs text-gray-400">Поле {item.boardDimension}×{item.boardDimension} · мин {item.mineCount} · ставка {formatCurrency(item.betStars, item.currency)}</p>
                          <p className="mb-0 mt-1 text-xs text-gray-400">Открыто: {item.revealed.length} · множитель {item.multiplier.toFixed(2)}× · выплата {formatCurrency(item.payout, item.currency)}</p>
                        </div>
                        <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-extrabold ${statusClass}`}>{statusLabel}</span>
                      </div>
                      {item.status !== 'active' && item.mines.length > 0 && <p className="mb-0 mt-2 text-xs text-gray-500">Мины: {item.mines.map((cell) => cell + 1).join(', ')}</p>}
                      {item.revealed.length > 0 && <p className="mb-0 mt-1 text-xs text-gray-500">Клетки: {item.revealed.map((cell) => cell + 1).join(', ')}</p>}
                      <p className="mb-0 mt-1 text-[11px] text-gray-600">{formatDate(item.createdAt)}{item.finishedAt ? ` · завершена ${formatDate(item.finishedAt)}` : ''}</p>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>}

          {historyView === 'upgrades' && <section className="glass-card p-4">
            <h2 className="mb-2 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Activity size={17} className="text-violet-300" />Апгрейдер ({history.upgrades.length})</h2>
            {history.upgrades.length === 0 ? <p className="m-0 text-sm text-gray-500">Попыток апгрейда пока нет</p> : (
              <ul className="m-0 list-none divide-y divide-white/5 p-0">
                {history.upgrades.map((item) => (
                  <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="m-0 truncate text-sm font-extrabold text-white">{item.username ? `@${item.username}` : item.firstName} <span className="font-semibold text-gray-500">· цель {item.targetNftEmoji} {item.targetNftName}</span></p>
                        <p className="mb-0 mt-1 text-xs text-gray-400">Потрачено: {item.isBetaMode ? `0 ${formatCurrency(0, item.currency)} · БЕТА` : formatCurrency(item.betAmount, item.currency)} · шанс {Number.isFinite(item.chance) ? `${item.chance.toFixed(2)}%` : '—'}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-extrabold ${item.isBetaMode ? 'bg-violet-400/10 text-violet-300' : item.won ? 'bg-emerald-400/10 text-emerald-300' : 'bg-rose-400/10 text-rose-300'}`}>
                        {item.isBetaMode ? `БЕТА · ${item.won ? 'ПОБЕДА' : 'ПРОИГРЫШ'}` : item.won ? 'ПОБЕДА' : 'ПРОИГРЫШ'}
                      </span>
                    </div>
                    <p className={`mb-0 mt-2 text-sm font-bold ${item.isBetaMode ? 'text-violet-200' : item.won ? 'text-emerald-200' : 'text-rose-200'}`}>{item.isBetaMode ? item.result : item.won ? `Выигран NFT ${item.targetNftEmoji} ${item.targetNftName} (${formatCurrency(item.targetNftPrice, item.currency)}), выплата ${formatCurrency(item.winAmount, item.currency)}.` : `Проигрыш: ставка ${formatCurrency(item.betAmount, item.currency)} сгорела.`}</p>
                    <p className="mb-0 mt-1 text-[11px] text-gray-600">ID {item.userId} · {formatDate(item.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>}
        </>
      )}

      {section === 'tasks' && (
        <>
          <section className="glass-card p-4">
            <h2 className="mb-1 mt-0 flex items-center gap-2 text-base font-extrabold text-white"><Plus size={17} className="text-emerald-300" />Новое задание на подписку</h2>
            <p className="mb-3 mt-0 text-xs text-gray-500">Бот должен быть администратором канала, чтобы проверять подписку.</p>
            <form className="flex flex-col gap-3" onSubmit={(event) => void createSubscriptionTask(event)}>
              <label className="flex flex-col gap-1 text-xs font-bold text-gray-400">
                Канал
                <input value={newChannel} onChange={(event) => setNewChannel(event.target.value)} placeholder="@channel" className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-300/40" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-xs font-bold text-gray-400">
                  Награда, ⭐
                  <input type="number" min="1" step="1" value={newReward} onChange={(event) => setNewReward(event.target.value)} className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none" />
                </label>
                <label className="flex flex-col gap-1 text-xs font-bold text-gray-400">
                  Лимит игроков
                  <input type="number" min="1" step="1" value={newLimit} onChange={(event) => setNewLimit(event.target.value)} className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none" />
                </label>
              </div>
              <button type="submit" disabled={savingTaskId === 'new'} className="gold-btn flex items-center justify-center gap-2 py-3 text-sm">
                {savingTaskId === 'new' ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />}
                Опубликовать задание
              </button>
            </form>
          </section>

          {taskNotice && <div role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-sm font-bold text-emerald-300">{taskNotice}</div>}

          <section className="flex flex-col gap-3">
            <h2 className="m-0 px-1 text-base font-extrabold text-white">Существующие задания</h2>
            {managedTasks.map((task) => (
              <article key={task.id} className="glass-card p-4">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="m-0 text-sm font-extrabold text-white">{task.emoji} {task.title}</h3>
                    <p className="mb-0 mt-1 text-xs text-gray-500">{task.description}</p>
                    {task.channelUsername && <p className="mb-0 mt-1 text-[11px] text-sky-300">@{task.channelUsername.replace(/^@/, '')}</p>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${task.active ? 'bg-emerald-400/10 text-emerald-300' : 'bg-white/10 text-gray-500'}`}>
                    {task.active ? 'Опубликовано' : 'Выключено'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 text-[11px] font-bold text-gray-500">
                    Награда, ⭐
                    <input type="number" min="1" step="1" value={rewardDrafts[task.id] ?? String(task.reward)} onChange={(event) => setRewardDrafts((current) => ({ ...current, [task.id]: event.target.value }))} className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white outline-none" />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-bold text-gray-500">
                    Лимит (пусто — без лимита)
                    <input type="number" min="1" step="1" value={limitDrafts[task.id] ?? ''} onChange={(event) => setLimitDrafts((current) => ({ ...current, [task.id]: event.target.value }))} className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white outline-none" />
                  </label>
                </div>
                {task.maxCompletions !== null && <p className="mb-0 mt-2 text-[11px] text-gray-500">Выполнено: {task.completedByCount}/{task.maxCompletions}</p>}
                <button type="button" disabled={savingTaskId === task.id} onClick={() => void saveTask(task)} className="ghost-btn mt-3 flex w-full items-center justify-center gap-2 py-2.5 text-xs font-extrabold">
                  {savingTaskId === task.id ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
                  Сохранить награду и лимит
                </button>
                <button type="button" disabled={savingTaskId === task.id} onClick={() => void toggleTask(task)} className="ghost-btn mt-2 flex w-full items-center justify-center gap-2 py-2.5 text-xs font-extrabold">
                  {task.active ? 'Снять с публикации' : 'Опубликовать задание'}
                </button>
              </article>
            ))}
          </section>
        </>
      )}

    </section>
  )
}
