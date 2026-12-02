import type { FastifyPluginAsync } from 'fastify'
import { authenticateTelegram } from '../middleware/auth.js'
import { allCases, WINTER_CASE_ID, WINTER_EVENT_END_AT } from '../data/cases.js'
import { nftCatalog } from '../data/nftCatalog.js'
import { getTelegramMarketPrice } from '../services/userbot.js'

export const casesRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/api/cases',
    { preHandler: authenticateTelegram },
    async () => {
      const liveCatalog = await Promise.all(
        nftCatalog.map(async (prize) => ({
          ...prize,
          // Keep the catalog price available when both live sources are offline.
          price: await getTelegramMarketPrice(prize.name) ?? prize.price,
        })),
      )
      const now = Date.now()
      const availableCases = allCases
        .filter((item) => item.id !== WINTER_CASE_ID || now < WINTER_EVENT_END_AT.getTime())
        .map((item) =>
          item.id === WINTER_CASE_ID
            ? { ...item, availableUntil: WINTER_EVENT_END_AT.toISOString() }
            : item,
        )
      return { cases: availableCases, nftCatalog: liveCatalog }
    },
  )
}
