import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticateTelegram } from '../middleware/auth.js'
import { parseBody } from '../utils/validators.js'
import { GameError } from '../services/game.js'
import { displayName } from '../services/pvp.js'
import { getCurrentRaid, joinRaid } from '../services/raid.js'

const currencySchema = z.enum(['STARS', 'GRAMS', 'CRYPTO']).default('STARS')

const joinSchema = z.object({
  amount: z.number().finite('amount must be a finite number').positive('amount must be positive'),
  currency: currencySchema,
})

function sendGameError(reply: FastifyReply, err: unknown) {
  if (err instanceof GameError) {
    return reply.code(err.statusCode).send({ error: err.message, code: err.code })
  }
  throw err
}

export const raidRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/raid/current — текущий рейд (polling)
  fastify.get(
    '/api/raid/current',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      try {
        const rawCurrency = (request.query as { currency?: unknown } | undefined)?.currency
        const currency = rawCurrency === 'GRAMS' || rawCurrency === 'CRYPTO' ? rawCurrency : 'STARS'
        return await getCurrentRaid(user.id, currency)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )

  // POST /api/raid/join — сделать взнос в общий банк
  fastify.post(
    '/api/raid/join',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      const parsed = parseBody(joinSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error, code: 'VALIDATION_ERROR' })
      }
      try {
        return await joinRaid(user.id, displayName(user), parsed.data.amount, parsed.data.currency)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )
}
