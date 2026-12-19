import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { authenticateTelegram } from '../middleware/auth.js'
import { parseBody } from '../utils/validators.js'
import { GameError } from '../services/game.js'
import {
  cashoutMines,
  getActiveMinesRound,
  openMinesCell,
  startMinesRound,
} from '../services/mines.js'

const currencySchema = z.enum(['STARS', 'GRAMS', 'CRYPTO']).default('STARS')

const startSchema = z.object({
  bet: z.number().finite('bet must be a finite number').positive('bet must be > 0'),
  currency: currencySchema,
  boardDimension: z.number().int('boardDimension must be an integer'),
  mineCount: z.number().int('mineCount must be an integer'),
})

const openSchema = z.object({
  roundId: z.string().min(1, 'roundId is required'),
  cell: z.number().int('cell must be an integer').min(0, 'cell must be >= 0'),
})

const cashoutSchema = z.object({
  roundId: z.string().min(1, 'roundId is required'),
})

export const minesRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/mines/active — незавершённый раунд игрока (если есть)
  fastify.get(
    '/api/mines/active',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      const round = await getActiveMinesRound(user.id)
      return { round }
    },
  )

  // POST /api/mines/start — списать ставку и начать раунд
  fastify.post(
    '/api/mines/start',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      const parsed = parseBody(startSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error, code: 'VALIDATION_ERROR' })
      }
      try {
        const round = await startMinesRound(
          user.id,
          parsed.data.bet,
          parsed.data.currency,
          parsed.data.boardDimension,
          parsed.data.mineCount,
        )
        return round
      } catch (err) {
        if (err instanceof GameError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code })
        }
        throw err
      }
    },
  )

  // POST /api/mines/open — открыть клетку
  fastify.post(
    '/api/mines/open',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      const parsed = parseBody(openSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error, code: 'VALIDATION_ERROR' })
      }
      try {
        return await openMinesCell(user.id, parsed.data.roundId, parsed.data.cell)
      } catch (err) {
        if (err instanceof GameError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code })
        }
        throw err
      }
    },
  )

  // POST /api/mines/cashout — забрать выигрыш
  fastify.post(
    '/api/mines/cashout',
    { preHandler: authenticateTelegram },
    async (request, reply) => {
      const user = request.telegramUser
      if (!user) {
        return reply.code(401).send({ error: 'Unauthorized', code: 'AUTH_REQUIRED' })
      }
      const parsed = parseBody(cashoutSchema, request.body)
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error, code: 'VALIDATION_ERROR' })
      }
      try {
        return await cashoutMines(user.id, parsed.data.roundId)
      } catch (err) {
        if (err instanceof GameError) {
          return reply.code(err.statusCode).send({ error: err.message, code: err.code })
        }
        throw err
      }
    },
  )
}
