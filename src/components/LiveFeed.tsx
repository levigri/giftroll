import { useEffect, useState } from 'react'
import type { DropEvent } from '../api/types'
import { getDropsFeed } from '../api/client'
import { prizeImage } from '../utils/assets'

const POLL_MS = 3000

/** Horizontal, anonymous ticker of recent gifts. */
export default function LiveFeed() {
  const [drops, setDrops] = useState<DropEvent[]>([])

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const next = await getDropsFeed(10)
        if (cancelled) return
        const iceCreamDrop = next.find((drop) => drop.itemName.trim().toLowerCase() === 'ice cream')
        const latestDrops = next.filter((drop) => drop.id !== iceCreamDrop?.id)
        setDrops(iceCreamDrop ? [iceCreamDrop, ...latestDrops] : next)
      } catch {
        // Keep the previous feed on a temporary network error.
      }
    }

    void load()
    const timer = window.setInterval(() => void load(), POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  if (drops.length === 0) return null

  const renderDrop = (drop: DropEvent, copy: string) => (
    <li className="live-feed__card" key={`${copy}-${drop.id}`}>
      <img src={prizeImage(drop.itemName, drop.itemEmoji)} alt={drop.itemName} className="live-feed__image" />
      <span className="live-feed__name" title={drop.itemName}>{drop.itemName}</span>
      <span className="live-feed__price">
        {drop.itemPrice.toLocaleString('ru-RU')} <span aria-label="звёзд">⭐</span>
      </span>
    </li>
  )

  return (
    <aside className="live-feed" aria-label="Лента последних выигрышей">
      <div className="live-feed__head">
        <span className="live-feed__dot" aria-hidden="true" />
        <span className="live-feed__title">LIVE DROPS</span>
      </div>
      <div className="live-feed__viewport">
        <ul className="live-feed__track" aria-label="Последние выигранные подарки">
          {drops.map((drop) => renderDrop(drop, 'original'))}
          {drops.map((drop) => renderDrop(drop, 'copy'))}
        </ul>
      </div>
    </aside>
  )
}
