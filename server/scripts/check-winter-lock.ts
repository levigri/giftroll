import { prisma } from '../src/db/prisma.js'

async function main() {
  // 1. Проверяем исправленный вариант блокировки (откатываем транзакцию).
  try {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw`SELECT pg_advisory_xact_lock(2026120801) IS NULL AS locked`
      console.log('fixed lock query OK:', rows)
      throw new Error('rollback')
    })
  } catch (err) {
    console.log('rollback expected:', (err as Error).message)
  }

  // 2. Что сломано с момента коммита (2026-12-09 04:32 UTC): депозиты и кейсы за сегодня.
  const since = new Date('2026-12-09T04:30:00Z')
  const deposits = await prisma.deposit.findMany({
    where: { createdAt: { gte: since } },
    select: { id: true, userId: true, amount: true, status: true, currency: true, createdAt: true, completedAt: true },
    orderBy: { createdAt: 'desc' },
  })
  console.log('\ndeposits since 04:30Z:', deposits.length)
  for (const d of deposits) console.log(' ', d.createdAt.toISOString(), d.status, d.currency, d.amount, d.userId.toString())

  const pending = await prisma.deposit.count({ where: { status: 'pending' } })
  console.log('pending deposits total:', pending)

  const ledger = await prisma.winterEventLedger.findMany({
    where: { createdAt: { gte: since } },
    select: { sourceType: true, createdAt: true, snowballs: true },
    orderBy: { createdAt: 'desc' },
    take: 10,
  })
  console.log('winter ledger since 04:30Z:', ledger.length)

  const lastLedger = await prisma.winterEventLedger.findFirst({ orderBy: { createdAt: 'desc' } })
  console.log('last winter ledger entry:', lastLedger?.createdAt.toISOString(), lastLedger?.sourceType)

  await prisma.$disconnect()
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
