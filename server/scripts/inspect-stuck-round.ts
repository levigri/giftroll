import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const round = await prisma.pvpRound.findUnique({
    where: { id: 'cmxek232t000dzqzakwfr2s2d' },
    include: { participants: true },
  })
  console.log(JSON.stringify(round, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2))

  for (const p of round?.participants ?? []) {
    const user = await prisma.user.findUnique({
      where: { id: p.userId },
      select: { id: true, username: true, firstName: true, balance: true, isBetaMode: true, createdAt: true },
    })
    console.log('user', JSON.stringify(user, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)))
  }

  const cfg = await prisma.winterEventConfig?.findFirst?.().catch(() => null)
  console.log('winter config', cfg)

  await prisma.$disconnect()
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
