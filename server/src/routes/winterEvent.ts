import type { FastifyPluginAsync } from 'fastify'
import { authenticateTelegram } from '../middleware/auth.js'
import { getWinterEventState } from '../services/winterEvent.js'

export const winterEventRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/api/winter-event', { preHandler: authenticateTelegram }, async (request, reply) => {
    const user = request.telegramUser
    if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
    return getWinterEventState(user.id)
  })
}
