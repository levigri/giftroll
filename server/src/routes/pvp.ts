import type { FastifyReply, FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { authenticateTelegram } from '../middleware/auth.js'
import { parseBody } from '../utils/validators.js'
import { GameError } from '../services/game.js'
import {
  MAX_BET_STARS,
  MIN_BET_STARS,
  addToBet,
  displayName,
  getCurrentRound,
  getMyHistory,
  getRecentHistory,
  leaveWaitingRound,
  joinRound,
} from '../services/pvp.js'

const joinSchema = z.object({
  stars: z
    .number()
    .finite('stars must be finite')
    .positive('stars must be positive'),
  currency: z.enum(['STARS', 'GRAMS', 'CRYPTO']).default('STARS'),
  game: z.enum(['pvp', 'ice']).default('pvp'),
})

const addBetSchema = z.object({
  roundId: z.string().min(1, 'roundId is required'),
  extraStars: z
    .number()
    .finite('extraStars must be finite')
    .positive('extraStars must be positive'),
})

const leaveSchema = z.object({ roundId: z.string().min(1, 'roundId is required') })

function sendGameError(reply: FastifyReply, err: unknown) {
  if (err instanceof GameError) {
    return reply.code(err.statusCode).send({
      error: err.message,
      code: err.code,
    })
  }
  throw err
}

export const pvpRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/pvp/current - текущее лобби (polling раз в секунду)
  fastify.get(
    '/api/pvp/current',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }

      try {
        const query = request.query as { currency?: unknown; game?: unknown } | undefined
        const rawCurrency = query?.currency
        const currency = rawCurrency === 'GRAMS' || rawCurrency === 'CRYPTO' ? rawCurrency : 'STARS'
        const game = query?.game === 'ice' ? 'ice' : 'pvp'
        return await getCurrentRound(user.id, currency, game)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )

  // POST /api/pvp/join - войти в игру со ставкой stars
  fastify.post(
    '/api/pvp/join',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }

      const parsed = parseBody(joinSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({
          error: parsed.error,
          code: 'VALIDATION_ERROR',
        })
      }

      try {
        return await joinRound(
          user.id,
          displayName(user),
          parsed.data.stars,
          parsed.data.currency,
          parsed.data.game,
        )
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )

  // POST /api/pvp/add-bet - докинуть ⭐ к своей ставке, пока раунд открыт
  fastify.post(
    '/api/pvp/add-bet',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }

      const parsed = parseBody(addBetSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({
          error: parsed.error,
          code: 'VALIDATION_ERROR',
        })
      }

      try {
        return await addToBet(user.id, parsed.data.roundId, parsed.data.extraStars)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )

  // POST /api/pvp/leave - отменить одиночное ожидание и вернуть ставку.
  fastify.post(
    '/api/pvp/leave',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }

      const parsed = parseBody(leaveSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error, code: 'VALIDATION_ERROR' })
      }

      try {
        return await leaveWaitingRound(user.id, parsed.data.roundId)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )

  // GET /api/pvp/history - последние игры игрока
  fastify.get(
    '/api/pvp/history',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }

      try {
        return await getMyHistory(user.id)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )

  // GET /api/pvp/recent - общая лента последних игр (кто с кем играл и кто победил)
  fastify.get(
    '/api/pvp/recent',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }

      try {
        return await getRecentHistory(user.id)
      } catch (err) {
        return sendGameError(reply, err)
      }
    },
  )
}
