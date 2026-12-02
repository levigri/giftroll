import type { FastifyPluginAsync } from 'fastify'
import { env } from '../config/env.js'
import { authenticateTelegram } from '../middleware/auth.js'
import { getWinterEventState, claimWinterDaily, isWinterEventActive } from '../services/winterEvent.js'

export const winterEventRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/api/winter-event', { preHandler: authenticateTelegram }, async (request, reply) => {
    const user = request.telegramUser
    if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
    return getWinterEventState(user.id)
  })

  fastify.post('/api/winter-event/daily-claim', { preHandler: authenticateTelegram }, async (request, reply) => {
    const user = request.telegramUser
    if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
    if (!isWinterEventActive()) {
      return reply.code(410).send({ error: 'Событие уже завершено', code: 'EVENT_ENDED' })
    }
    if (env.ADMIN_ID !== undefined && user.id === env.ADMIN_ID) {
      return reply.code(403).send({ error: 'Аккаунт администратора исключён из турнира', code: 'ADMIN_EXCLUDED' })
    }
    if (user.isBetaMode) {
      return reply.code(403).send({ error: 'Отключите бета-режим для участия в турнире', code: 'BETA_RESTRICTED' })
    }

    const result = await claimWinterDaily(user.id)
    if (result.requiresDeposit) {
      return reply.code(403).send({
        error: 'Чтобы получать снежки за стрик, пополните баланс хотя бы один раз',
        code: 'DEPOSIT_REQUIRED',
      })
    }
    if (result.alreadyClaimed) {
      return reply.code(409).send({ error: 'Сегодня снежок уже получен', code: 'ALREADY_CLAIMED' })
    }
    return { ok: true, ...result }
  })
}
