import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { authenticateTelegram } from '../middleware/auth.js'
import { parseBody } from '../utils/validators.js'
import { GameError } from '../services/game.js'
import { getSlotState, spinSlots } from '../services/slots.js'

const currencySchema = z.enum(['STARS', 'GRAMS', 'CRYPTO']).default('STARS')

const spinSchema = z.object({
  // 0 допустим для бесплатного спина: сервер берёт ставку из состояния бонуса.
  bet: z.number().finite('bet must be a finite number').min(0, 'bet must be >= 0'),
  currency: currencySchema,
})

function sendGameError(reply: import('fastify').FastifyReply, err: unknown) {
  if (err instanceof GameError) {
    return reply.code(err.statusCode).send({ error: err.message, code: err.code })
  }
  throw err
}

export const slotsRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/slots/state — бесплатные спины, общий множитель и таблица выплат
  fastify.get(
    '/api/slots/state',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      try {
        return await getSlotState(user.id)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )

  // POST /api/slots/spin — один спин (или бесплатный спин, если они остались)
  fastify.post(
    '/api/slots/spin',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      const parsed = parseBody(spinSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error, code: 'VALIDATION_ERROR' })
      }
      try {
        return await spinSlots(user.id, parsed.data.bet, parsed.data.currency)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )
}
