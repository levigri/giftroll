import { prisma } from '../src/db/prisma.js'
import { performSpin } from '../src/services/pvp.js'

const ROUND_ID = 'cmxek232t000dzqzakwfr2s2d'

async function main() {
  for (const id of [7650680513n, 5740406553n]) {
    const progress = await prisma.winterEventProgress.findUnique({ where: { userId: id } })
    console.log('progress', id.toString(), progress ? 'ok' : 'MISSING', progress?.snowballs ?? '')
  }

  const started = Date.now()
  try {
    const res = await performSpin(ROUND_ID)
    console.log('spin ok in', Date.now() - started, 'ms', res)
  } catch (err) {
    console.error('spin FAILED in', Date.now() - started, 'ms')
    console.error(err)
  }

  const after = await prisma.pvpRound.findUnique({ where: { id: ROUND_ID } })
  console.log('after', after?.status, after?.winnerId?.toString(), after?.finishedAt?.toISOString())
  await prisma.$disconnect()
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
