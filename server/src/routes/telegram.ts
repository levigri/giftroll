import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { Bot, webhookCallback } from 'grammy'
import { z } from 'zod'
import { env } from '../config/env.js'
import { prisma } from '../db/prisma.js'
import { authenticateTelegram } from '../middleware/auth.js'
import { parseBody } from '../utils/validators.js'
import { bindReferrer } from '../services/referral.js'
import { upsertUserFromTelegram } from '../utils/telegram.js'
import { claimWinterSnowflakeGift, isWinterEventActive } from '../services/winterEvent.js'
import {
  DepositError,
  callTelegramApi,
  handleWebhook,
  setWebhook,
  type TelegramUpdate,
} from '../services/deposit.js'

const setupWebhookSchema = z.object({
  publicUrl: z.string().url('publicUrl must be a valid URL'),
})
const SNOWFLAKE_GIFT_CAMPAIGN_ID = 'winter-snowflake-gift-2026-12-10'

export const telegramRoutes: FastifyPluginAsync = async (fastify) => {
  const bot = new Bot(env.BOT_TOKEN)
  type BroadcastContent = { text: string; photoFileId?: string }
  /** Кому отправляем: всем, затихшим 3+ дня или тем, кто хоть раз пополнял баланс. */
  type BroadcastAudience = 'all' | 'inactive' | 'depositors'
  type BroadcastState =
    | { stage: 'awaiting_text' }
    | {
        stage: 'awaiting_audience'
        content: BroadcastContent
        counts: { all: number; inactive: number; depositors: number }
      }
    | {
        stage: 'awaiting_recipient_count'
        content: BroadcastContent
        audience: BroadcastAudience
        totalUsers: number
      }
    | {
        stage: 'awaiting_confirmation'
        content: BroadcastContent
        audience: BroadcastAudience
        recipientLimit: number | null
      }
  let broadcastState: BroadcastState | null = null
  let broadcastRunning = false
  let snowflakeGiftRunning = false

  const isAdmin = (telegramId: number | undefined): boolean =>
    telegramId !== undefined && env.ADMIN_ID !== undefined && BigInt(telegramId) === env.ADMIN_ID

  const delay = (milliseconds: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, milliseconds))

  /** Сколько дней тишины считаем «давно не заходил». */
  const INACTIVE_DAYS = 3
  // updatedAt трогается служебными апдейтами, поэтому последнюю активность считаем
  // по реальным действиям пользователя в приложении.
  const LAST_ACTIVITY_SQL = Prisma.raw(`GREATEST(
    u."createdAt",
    COALESCE((SELECT max(t."createdAt") FROM transactions t WHERE t."userId" = u.id), to_timestamp(0)),
    COALESCE((SELECT max(c."createdAt") FROM case_opens c WHERE c."userId" = u.id), to_timestamp(0)),
    COALESCE((SELECT max(a."createdAt") FROM upgrader_attempts a WHERE a."userId" = u.id), to_timestamp(0)),
    COALESCE((SELECT max(p."joinedAt") FROM pvp_participants p WHERE p."userId" = u.id), to_timestamp(0)),
    COALESCE((SELECT max(d."lastClaimedAt") FROM daily_bonuses d WHERE d."userId" = u.id), to_timestamp(0)),
    COALESCE((SELECT max(i."createdAt") FROM inventory_items i WHERE i."userId" = u.id), to_timestamp(0))
  )`)
  const INACTIVE_USERS_WHERE = Prisma.sql`u."isBanned" = false AND ${LAST_ACTIVITY_SQL} < now() - make_interval(days => ${INACTIVE_DAYS}::int)`

  const countInactiveUsers = async (): Promise<number> => {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM users u WHERE ${INACTIVE_USERS_WHERE}
    `
    return Number(rows[0]?.count ?? 0n)
  }

  const findInactiveUserIds = async (): Promise<Array<{ id: bigint }>> =>
    prisma.$queryRaw<Array<{ id: bigint }>>`
      SELECT u.id FROM users u WHERE ${INACTIVE_USERS_WHERE} ORDER BY u."createdAt" ASC
    `

  const findActiveUserIds = async (): Promise<bigint[]> => {
    const rows = await prisma.$queryRaw<Array<{ id: bigint }>>`
      SELECT u.id FROM users u
      WHERE u."isBanned" = false
        AND ${LAST_ACTIVITY_SQL} >= now() - make_interval(days => ${INACTIVE_DAYS}::int)
    `
    return rows
      .map(({ id }) => id)
      .filter((id) => env.ADMIN_ID === undefined || id !== env.ADMIN_ID)
  }

  const shuffle = <T,>(values: T[]): T[] => {
    for (let index = values.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1))
      ;[values[index], values[swapIndex]] = [values[swapIndex], values[index]]
    }
    return values
  }

  // «Пополняли» — есть хотя бы одно успешное пополнение в любой валюте.
  const DEPOSITORS_WHERE = Prisma.sql`u."isBanned" = false AND EXISTS (
    SELECT 1 FROM deposits d WHERE d."userId" = u.id AND d.status = 'completed'
  )`

  const countDepositors = async (): Promise<number> => {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM users u WHERE ${DEPOSITORS_WHERE}
    `
    return Number(rows[0]?.count ?? 0n)
  }

  const findDepositorIds = async (): Promise<Array<{ id: bigint }>> =>
    prisma.$queryRaw<Array<{ id: bigint }>>`
      SELECT u.id FROM users u WHERE ${DEPOSITORS_WHERE} ORDER BY u."createdAt" ASC
    `

  bot.command('snowgift', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return
    if (snowflakeGiftRunning) {
      await ctx.reply('Рассылка снежинок уже выполняется.')
      return
    }
    if (!isWinterEventActive()) {
      await ctx.reply('Зимний турнир уже завершён, снежинки получить нельзя.')
      return
    }

    snowflakeGiftRunning = true
    await ctx.reply('❄️ Подготавливаю личные подарки со снежинками…')

    void (async () => {
      let sent = 0
      let failed = 0
      let activeCount = 0
      let randomCount = 0
      const campaignId = SNOWFLAKE_GIFT_CAMPAIGN_ID

      try {
        let claims = await prisma.winterSnowflakeGift.findMany({ where: { campaignId } })
        if (claims.length === 0) {
          const activeIds = await findActiveUserIds()
          activeCount = activeIds.length
          const activeSet = new Set(activeIds.map(String))
          const everyone = await prisma.user.findMany({
            where: { isBanned: false },
            select: { id: true },
          })
          const randomPool = shuffle(everyone
            .map(({ id }) => id)
            .filter((id) =>
              !activeSet.has(String(id)) &&
              (env.ADMIN_ID === undefined || id !== env.ADMIN_ID),
            ))
          const randomIds = randomPool.slice(0, 5)
          randomCount = randomIds.length
          const rows: Prisma.WinterSnowflakeGiftCreateManyInput[] = [
            ...activeIds.map((userId) => ({
              id: randomUUID(),
              userId,
              campaignId,
              recipientType: 'ACTIVE',
              snowballs: 1 + Math.floor(Math.random() * 5),
            })),
            ...randomIds.map((userId) => ({
              id: randomUUID(),
              userId,
              campaignId,
              recipientType: 'RANDOM',
              snowballs: 2,
            })),
          ]
          if (rows.length > 0) {
            await prisma.winterSnowflakeGift.createMany({ data: rows, skipDuplicates: true })
          }
          claims = await prisma.winterSnowflakeGift.findMany({ where: { campaignId } })
        }

        const pending = claims.filter((claim) => !claim.sentAt)
        for (const claim of pending) {
          try {
            await bot.api.sendPhoto(
              claim.userId.toString(),
              'https://giftroll-six.vercel.app/winter-snowflake-reward.jpeg',
              {
                caption: '❄️ Для тебя подготовлен подарок в Новогоднем турнире GiftRoll. Нажми «Получить», чтобы добавить снежинки в рейтинг.',
                reply_markup: {
                  inline_keyboard: [[{
                    text: '❄️ Получить',
                    callback_data: `snowgift:${claim.id}`,
                  }]],
                },
              },
            )
            await prisma.winterSnowflakeGift.update({
              where: { id: claim.id },
              data: { sentAt: new Date() },
            })
            sent += 1
          } catch (error: unknown) {
            failed += 1
            const message = error instanceof Error ? error.message : String(error)
            fastify.log.warn(`[SnowflakeGift] delivery failed for user ${claim.userId}: ${message}`)
          }
          await delay(50)
        }

        const summary = claims.length === 0
          ? 'Не нашёл подходящих игроков для подарков.'
          : pending.length === 0
            ? `Для акции ${campaignId} все личные сообщения уже были отправлены.`
            : `✅ Подарки со снежинками отправлены.\nАктивные игроки (до 3 дней): ${activeCount || claims.filter((claim) => claim.recipientType === 'ACTIVE').length} · 1–5 ❄️\nСлучайные игроки: ${randomCount || claims.filter((claim) => claim.recipientType === 'RANDOM').length} · по 2 ❄️\nОтправлено: ${sent}\nОшибок: ${failed}${failed > 0 ? '\nНеотправленные можно повторить командой /snowgift.' : ''}`
        await ctx.api.sendMessage(ctx.chat.id, summary).catch((error: unknown) => {
          fastify.log.error(error, '[SnowflakeGift] could not report campaign result')
        })
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        fastify.log.error(`[SnowflakeGift] campaign failed: ${message}`)
        await ctx.api.sendMessage(ctx.chat.id, `❌ Не удалось подготовить подарки: ${message.slice(0, 300)}`).catch(() => undefined)
      } finally {
        snowflakeGiftRunning = false
      }
    })()
  })

  bot.command('chatid', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return
    await ctx.reply(`ID чата: ${ctx.chat.id}`)
  })

  bot.command('broadcast', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return
    if (broadcastRunning) {
      await ctx.reply('Рассылка уже выполняется. Дождись отчёта перед запуском следующей.')
      return
    }

    broadcastState = { stage: 'awaiting_text' }
    await ctx.reply('Пришли текст или фото с подписью для рассылки. Чтобы отменить, отправь /cancel.')
  })

  bot.command('cancel', async (ctx) => {
    if (!isAdmin(ctx.from?.id) || !broadcastState) return
    broadcastState = null
    await ctx.reply('Создание рассылки отменено.')
  })

  bot.on('message', async (ctx, next) => {
    if (!isAdmin(ctx.from?.id) || !broadcastState) {
      await next()
      return
    }
    const message = ctx.message
    const messageText = 'text' in message && typeof message.text === 'string'
      ? message.text.trim()
      : ('caption' in message ? (message.caption ?? '').trim() : '')
    const photoFileId = 'photo' in message && Array.isArray(message.photo)
      ? message.photo.at(-1)?.file_id
      : undefined

    if (messageText.startsWith('/')) {
      await next()
      return
    }

    if (broadcastState.stage === 'awaiting_text') {
      if (!messageText && !photoFileId) {
        await ctx.reply('Пришли текст или фото с подписью.')
        return
      }
      const maxLength = photoFileId ? 1024 : 3800
      if (messageText.length > maxLength) {
        await ctx.reply(`Текст слишком длинный. Максимум ${maxLength} символов${photoFileId ? ' для подписи фото' : ''}.`)
        return
      }

      const [allUsers, inactiveUsers, depositors] = await Promise.all([
        prisma.user.count(),
        countInactiveUsers(),
        countDepositors(),
      ])
      if (allUsers === 0) {
        broadcastState = null
        await ctx.reply('В базе пока нет пользователей для рассылки.')
        return
      }

      const content: BroadcastContent = {
        text: messageText,
        ...(photoFileId ? { photoFileId } : {}),
      }
      broadcastState = {
        stage: 'awaiting_audience',
        content,
        counts: { all: allUsers, inactive: inactiveUsers, depositors },
      }
      await ctx.reply(
        `Кому отправить?\n• Все пользователи — ${allUsers}\n• Не заходили ${INACTIVE_DAYS}+ дня — ${inactiveUsers}\n• Хоть раз пополняли — ${depositors}\n\nЧтобы отменить — /cancel.`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: `Все · ${allUsers}`, callback_data: 'admin_broadcast:audience:all' }],
              [
                {
                  text: `Не заходили ${INACTIVE_DAYS}+ дня · ${inactiveUsers}`,
                  callback_data: 'admin_broadcast:audience:inactive',
                },
                { text: `Пополняли · ${depositors}`, callback_data: 'admin_broadcast:audience:depositors' },
              ],
            ],
          },
        },
      )
      return
    }

    if (broadcastState.stage === 'awaiting_recipient_count') {
      if (!('text' in message)) {
        await ctx.reply('Теперь отправь число получателей или напиши «всем».')
        return
      }
      const draft = broadcastState
      const recipientLimit = /^всем$/i.test(messageText) ? null : Number(messageText)
      if (recipientLimit !== null && (!Number.isInteger(recipientLimit) || recipientLimit < 1 || recipientLimit > draft.totalUsers)) {
        await ctx.reply(`Введи целое число от 1 до ${draft.totalUsers} или напиши «всем».`)
        return
      }

      const recipientCount = recipientLimit ?? draft.totalUsers
      broadcastState = {
        stage: 'awaiting_confirmation',
        content: draft.content,
        audience: draft.audience,
        recipientLimit,
      }
      const replyMarkup = {
        inline_keyboard: [[
          { text: `Опубликовать · ${recipientCount}`, callback_data: 'admin_broadcast:confirm' },
          { text: 'Отмена', callback_data: 'admin_broadcast:cancel' },
        ]],
      }
      const previewText = `Предпросмотр рассылки (${recipientCount} из ${draft.totalUsers} пользователей):${draft.content.text ? `\n\n${draft.content.text}` : ''}`

      if (draft.content.photoFileId) {
        await ctx.replyWithPhoto(draft.content.photoFileId, {
          ...(draft.content.text ? { caption: draft.content.text } : {}),
        })
      }
      await ctx.reply(previewText, { reply_markup: replyMarkup })
    }
  })

  bot.callbackQuery(/^admin_broadcast:audience:(all|inactive|depositors)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) {
      await ctx.answerCallbackQuery({ text: 'Недостаточно прав', show_alert: true })
      return
    }

    const audience: BroadcastAudience =
      ctx.match[1] === 'inactive' ? 'inactive' : ctx.match[1] === 'depositors' ? 'depositors' : 'all'
    if (broadcastState?.stage !== 'awaiting_audience') {
      await ctx.answerCallbackQuery({ text: 'Черновик устарел, начни заново: /broadcast', show_alert: true })
      return
    }

    const { content, counts } = broadcastState
    const totalUsers = counts[audience]
    if (totalUsers === 0) {
      broadcastState = null
      await ctx.answerCallbackQuery({ text: 'В этой аудитории нет получателей', show_alert: true })
      await ctx.editMessageText('В выбранной аудитории нет получателей. Рассылка отменена.').catch(() => undefined)
      return
    }

    broadcastState = { stage: 'awaiting_recipient_count', content, audience, totalUsers }
    const audienceLabel =
      audience === 'all'
        ? 'Все пользователи'
        : audience === 'inactive'
          ? `Не заходили ${INACTIVE_DAYS}+ дня`
          : 'Хоть раз пополняли'
    await ctx.answerCallbackQuery({ text: audienceLabel })
    await ctx
      .editMessageText(
        `Получателей: ${totalUsers}. Скольким отправить? Напиши число от 1 до ${totalUsers} или «всем».\nЧтобы отменить — /cancel.`,
        { reply_markup: { inline_keyboard: [] } },
      )
      .catch(() => undefined)
  })

  bot.callbackQuery(/^admin_broadcast:(confirm|cancel)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) {
      await ctx.answerCallbackQuery({ text: 'Недостаточно прав', show_alert: true })
      return
    }

    const action = ctx.match[1]
    if (action === 'cancel') {
      broadcastState = null
      await ctx.answerCallbackQuery({ text: 'Рассылка отменена' })
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => undefined)
      await ctx.editMessageText('Рассылка отменена.').catch(() => undefined)
      return
    }

    if (broadcastRunning || broadcastState?.stage !== 'awaiting_confirmation') {
      await ctx.answerCallbackQuery({ text: 'Рассылка уже запущена или черновик устарел', show_alert: true })
      return
    }

    const { content, audience, recipientLimit } = broadcastState
    broadcastState = null
    broadcastRunning = true
    await ctx.answerCallbackQuery({ text: 'Запускаю рассылку' }).catch((error: unknown) => {
      fastify.log.warn(error, '[Broadcast] callback acknowledgement failed')
    })
    await ctx.editMessageText('⏳ Рассылка запускается…\nПодготовлю получателей и обновлю это сообщение результатом.').catch((error: unknown) => {
      fastify.log.warn(error, '[Broadcast] could not update confirmation message')
    })
    const statusMessage = ctx.callbackQuery.message

    void (async () => {
      let sent = 0
      let failed = 0
      let firstDeliveryError: string | null = null
      try {
        const allUsers = audience === 'inactive'
          ? await findInactiveUserIds()
          : audience === 'depositors'
            ? await findDepositorIds()
            : await prisma.user.findMany({ select: { id: true } })
        // Перемешиваем список, чтобы при ограниченной рассылке не выбирать каждый раз
        // только одних и тех же пользователей в порядке ID.
        for (let index = allUsers.length - 1; index > 0; index -= 1) {
          const swapIndex = Math.floor(Math.random() * (index + 1))
          const user = allUsers[index]
          allUsers[index] = allUsers[swapIndex]
          allUsers[swapIndex] = user
        }
        const users = recipientLimit === null ? allUsers : allUsers.slice(0, recipientLimit)
        for (const user of users) {
          try {
            const options = {
              reply_markup: {
                inline_keyboard: [[{
                  text: '🎮 Запустить GiftRoll',
                  web_app: { url: 'https://giftroll-six.vercel.app/?v=2' },
                }]],
              },
            }
            if (content.photoFileId) {
              await bot.api.sendPhoto(user.id.toString(), content.photoFileId, {
                ...options,
                ...(content.text ? { caption: content.text } : {}),
              })
            } else {
              await bot.api.sendMessage(user.id.toString(), content.text, options)
            }
            sent += 1
          } catch (error: unknown) {
            failed += 1
            const message = error instanceof Error ? error.message : String(error)
            firstDeliveryError ??= message
            fastify.log.warn(`[Broadcast] delivery failed for user ${user.id}: ${message}`)
          }
          await delay(50)

          const processed = sent + failed
          if (statusMessage && processed % 100 === 0 && processed < users.length) {
            await bot.api.editMessageText(
              statusMessage.chat.id,
              statusMessage.message_id,
              `⏳ Рассылка выполняется…\nОбработано: ${processed}/${users.length}\nДоставлено: ${sent}\nОшибок доставки: ${failed}`,
            ).catch((error: unknown) => fastify.log.warn(error, '[Broadcast] progress update failed'))
          }
        }

        const summary = `✅ Рассылка завершена.\nДоставлено: ${sent}\nОшибок доставки: ${failed}\nВыбрано получателей: ${users.length}${firstDeliveryError ? `\nПример ошибки: ${firstDeliveryError.slice(0, 250)}` : ''}`
        if (statusMessage) {
          await bot.api.editMessageText(statusMessage.chat.id, statusMessage.message_id, summary).catch(async (error: unknown) => {
            fastify.log.warn(error, '[Broadcast] could not update final status')
            await bot.api.sendMessage(env.ADMIN_ID!.toString(), summary).catch((sendError: unknown) => {
              fastify.log.error(sendError, '[Broadcast] could not send final report')
            })
          })
        } else {
          await bot.api.sendMessage(env.ADMIN_ID!.toString(), summary)
        }
        fastify.log.info(`[Broadcast] completed: sent=${sent}, failed=${failed}, total=${users.length}`)
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        fastify.log.error(`[Broadcast] aborted: ${message}`)
        const failure = `❌ Рассылка остановлена.\nДоставлено: ${sent}\nОшибок доставки: ${failed}\nПричина: ${message.slice(0, 500)}`
        if (statusMessage) {
          await bot.api.editMessageText(statusMessage.chat.id, statusMessage.message_id, failure).catch(() => undefined)
        }
        await bot.api.sendMessage(env.ADMIN_ID!.toString(), failure).catch(() => undefined)
      } finally {
        broadcastRunning = false
      }
    })()
  })

  bot.callbackQuery(/^snowgift:([0-9a-f-]{36})$/i, async (ctx) => {
    const result = await claimWinterSnowflakeGift(BigInt(ctx.from.id), ctx.match[1])
    if (result.status === 'CLAIMED') {
      await ctx.answerCallbackQuery({ text: `Получено +${result.snowballs} ❄️` })
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => undefined)
      return
    }

    const text = result.status === 'ALREADY_CLAIMED'
      ? 'Этот подарок уже получен.'
      : result.status === 'EXPIRED'
        ? 'Срок получения подарка закончился.'
        : 'Эта кнопка предназначена другому аккаунту.'
    await ctx.answerCallbackQuery({ text, show_alert: true })
  })

  // Always stop Telegram's button spinner, including callbacks from stale keyboards.
  bot.on('callback_query:data', async (ctx) => {
    await ctx.answerCallbackQuery().catch((error: unknown) => {
      fastify.log.warn(error, '[Telegram] callback acknowledgement failed')
    })
  })

  bot.command('start', async (ctx) => {
    const telegramUser = ctx.from
    if (telegramUser && !telegramUser.is_bot && ctx.chat.type === 'private') {
      try {
        const telegramId = BigInt(telegramUser.id)
        const existingUser = await prisma.user.findUnique({
          where: { id: telegramId },
          select: { id: true },
        })
        const user = await upsertUserFromTelegram({
          id: telegramUser.id,
          firstName: telegramUser.first_name,
          lastName: telegramUser.last_name,
          username: telegramUser.username,
        })
        const startPayload = typeof ctx.match === 'string' ? ctx.match.trim() : ''
        const referralMatch = /^ref_\d{1,20}$/.exec(startPayload)

        if (referralMatch && !existingUser) {
          const result = await bindReferrer(user.id, referralMatch[0])
          if (result.ok) {
            console.info(`[REFERRAL] /start attributed user=${user.id} code=${referralMatch[0]}`)
          } else {
            console.info(`[REFERRAL] /start not attributed user=${user.id}: ${result.reason}`)
          }
        } else if (referralMatch && existingUser) {
          console.info(`[REFERRAL] ignored existing GiftRoll account user=${user.id}`)
        }
      } catch (error) {
        // Referral attribution must not prevent the bot from showing its welcome message.
        console.error('[REFERRAL] failed to process /start payload:', error)
      }
    }

    const welcomeText = `👋 Добро пожаловать в GiftRoll!\n\n🎁 Открывай кейсы, собирай реальные NFT из Telegram Gifts и зарабатывай звёзды.\n\n🚨 Мультиаккаунты запрещены\n📢 Наш канал: t.me/NewsGiftRoll\n\nЖми на кнопку ниже, чтобы начать!`
    const replyMarkup = {
      inline_keyboard: [
        [{ text: '🎮 Играть в GiftRoll', web_app: { url: 'https://giftroll-six.vercel.app/?v=2' } }],
      ],
    }

    try {
      await ctx.replyWithPhoto('https://giftroll-six.vercel.app/welcome.png', {
        caption: welcomeText,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      })
    } catch {
      await ctx.reply(welcomeText, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      })
    }
  })

  const handleTelegramWebhook = webhookCallback(bot, 'fastify', {
    secretToken: env.WEBHOOK_SECRET,
  })

  // POST /api/telegram/webhook — вызывается Telegram, без нашей auth.
  // Ошибка обработки должна дойти до Telegram, чтобы update был повторён.
  fastify.post('/api/telegram/webhook', async (request, reply) => {
    const secret = env.WEBHOOK_SECRET
    const rawHeader = request.headers['x-telegram-bot-api-secret-token']
    const provided = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader

    if (!secret || provided !== secret) {
      request.log.warn('[WEBHOOK] rejected: invalid secret token')
      return reply.code(403).send({ ok: false })
    }

    try {
      await handleTelegramWebhook(request, reply)
    } catch (error) {
      request.log.error(error, '[WEBHOOK] grammY update failed')
      throw error
    }

    try {
      await handleWebhook(request.body as TelegramUpdate)
    } catch (error) {
      // Тело update может содержать платёжные данные — логируем только ошибку.
      request.log.error(error, '[WEBHOOK] handleWebhook failed')
    }

    return reply
  })

  // Включите inline mode через @BotFather (/setinline).
  fastify.post(
    '/api/telegram/prepare-share',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ ok: false, error: 'Unauthorized' })
      }

      const userId = Number(user.id)
      if (!Number.isSafeInteger(userId)) {
        return reply.code(400).send({ ok: false, error: 'Invalid Telegram user ID' })
      }
      const referralLink = `https://t.me/Giftrollgamebot?startapp=ref_${user.id.toString()}`

      try {
        const preparedMessage = await callTelegramApi<{
          id: string
          expiration_date: number
        }>('savePreparedInlineMessage', {
          user_id: userId,
          result: {
            type: 'photo',
            id: `share_${Date.now()}`,
            photo_url: 'https://giftroll-six.vercel.app/free-case-banner.jpg',
            thumbnail_url: 'https://giftroll-six.vercel.app/free-case-banner.jpg',
            title: 'GiftRoll',
            description: 'Открывай кейсы и получай NFT!',
            caption: 'Залетай в GiftRoll! Открывай кейсы и получай NFT!',
            reply_markup: {
              inline_keyboard: [[{
                text: '🎮 Открыть бота',
                url: referralLink,
              }]],
            },
          },
          allow_user_chats: true,
          allow_bot_chats: true,
          allow_group_chats: true,
          allow_channel_chats: true,
        })

        return { preparedMessageId: preparedMessage.id }
      } catch (error) {
        request.log.error(error, '[TELEGRAM] failed to prepare share message')
        const statusCode = error instanceof DepositError ? error.statusCode : 502
        const message = error instanceof Error ? error.message : 'Failed to prepare share message'
        return reply.code(statusCode).send({ ok: false, error: message })
      }
    },
  )

  // POST /api/telegram/setup-webhook — однократная настройка после деплоя
  fastify.post(
    '/api/telegram/setup-webhook',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }

      const parsed = parseBody(setupWebhookSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({
          error: parsed.error,
          code: 'VALIDATION_ERROR',
        })
      }

      try {
        const ok = await setWebhook(parsed.data.publicUrl)
        return { ok }
      } catch (err) {
        if (err instanceof DepositError) {
          return reply.code(err.statusCode).send({
            error: err.message,
            code: err.code,
          })
        }
        throw err
      }
    },
  )
}
