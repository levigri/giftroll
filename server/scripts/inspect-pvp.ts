import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const now = Date.now()

  const rounds = await prisma.pvpRound.findMany({
    orderBy: { createdAt: 'desc' },
    take: 40,
    include: { participants: true },
  })

  console.log('--- last 40 rounds ---')
  for (const r of rounds) {
    const endsAt = r.startedAt ? r.startedAt.getTime() + 10_000 : null
    const spinDelay = endsAt && r.finishedAt ? r.finishedAt.getTime() - endsAt : null
    console.log(
      [
        r.id.slice(0, 8),
        r.status,
        r.currency,
        `total=${r.totalStars}`,
        `parts=${r.participants.length}`,
        `startedAt=${r.startedAt?.toISOString() ?? 'null'}`,
        `created=${r.createdAt.toISOString()}`,
        `finished=${r.finishedAt?.toISOString() ?? 'null'}`,
        `spinDelayMs=${spinDelay}`,
        `ageSec=${Math.round((now - r.createdAt.getTime()) / 1000)}`,
      ].join(' '),
    )
  }

  const active = await prisma.pvpRound.findMany({
    where: { status: { in: ['open', 'spinning'] } },
    include: { participants: true },
  })
  console.log('\n--- active rounds:', active.length, '---')
  for (const r of active) {
    console.log(
      [
        r.id,
        r.status,
        r.currency,
        `parts=${r.participants.length}`,
        `startedAt=${r.startedAt?.toISOString() ?? 'null'}`,
        `created=${r.createdAt.toISOString()}`,
        `ageSec=${Math.round((now - r.createdAt.getTime()) / 1000)}`,
      ].join(' '),
    )
  }

  const since = new Date(now - 24 * 3600 * 1000)
  const byStatus = await prisma.pvpRound.groupBy({
    by: ['status'],
    where: { createdAt: { gte: since } },
    _count: { _all: true },
  })
  console.log('\n--- rounds last 24h by status ---', byStatus)

  const finished = await prisma.pvpRound.findMany({
    where: { createdAt: { gte: since }, status: 'finished', startedAt: { not: null }, finishedAt: { not: null } },
    select: { createdAt: true, startedAt: true, finishedAt: true },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
  const delays = finished
    .map((r) => r.finishedAt!.getTime() - (r.startedAt!.getTime() + 10_000))
    .sort((a, b) => a - b)
  if (delays.length > 0) {
    const p = (q: number) => delays[Math.min(delays.length - 1, Math.floor(delays.length * q))]
    console.log(
      `\n--- spin delay (ms after endsAt), n=${delays.length} min=${delays[0]} p50=${p(0.5)} p90=${p(0.9)} max=${delays[delays.length - 1]}`,
    )
  }

  // Самые медленные раунды за сутки
  const slow = [...finished]
    .map((r) => ({
      created: r.createdAt.toISOString(),
      delayMs: r.finishedAt!.getTime() - (r.startedAt!.getTime() + 10_000),
    }))
    .sort((a, b) => b.delayMs - a.delayMs)
    .slice(0, 10)
  console.log('--- slowest spins 24h ---', slow)

  await prisma.$disconnect()
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
