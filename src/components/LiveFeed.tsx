import { useEffect, useRef, useState } from 'react'
import type { DropEvent } from '../api/types'
import { getDropsFeed } from '../api/client'
import { prizeImage } from '../utils/assets'

const POLL_MS = 3000

interface LiveFeedCard {
  drop: DropEvent
  featured?: boolean
}

const iceCreamPromo: DropEvent = {
  id: 'featured-ice-cream',
  userId: '',
  eventType: 'case',
  itemName: 'Ice Cream',
  itemEmoji: '🍦',
  itemPrice: 364,
  sourceName: null,
  sourceEmoji: null,
  createdAt: '',
}

/** Horizontal, anonymous feed that advances only when new drops arrive. */
export default function LiveFeed() {
  const [drops, setDrops] = useState<LiveFeedCard[]>([])
  const viewportRef = useRef<HTMLDivElement>(null)
  const seenIdsRef = useRef<Set<string>>(new Set())
  const initializedRef = useRef(false)
  const pendingScrollRef = useRef<ScrollBehavior | null>(null)

  useEffect(() => {
    let cancelled = false
    let loading = false

    const load = async () => {
      if (loading) return
      loading = true
      try {
        const next = await getDropsFeed(10)
        if (cancelled) return
        const iceCreamDrop = next.find((drop) => drop.itemName.trim().toLowerCase() === 'ice cream')
        const latestDrops = next.filter((drop) => drop.id !== iceCreamDrop?.id)
        const ordered = (iceCreamDrop ? [iceCreamDrop, ...latestDrops] : next)
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt))

        if (!initializedRef.current) {
          initializedRef.current = true
          for (const drop of ordered) seenIdsRef.current.add(drop.id)
          setDrops([
            { drop: iceCreamPromo, featured: true },
            ...ordered.slice(-9).map((drop) => ({ drop })),
          ])
          return
        }

        const additions = ordered.filter((drop) => !seenIdsRef.current.has(drop.id))
        for (const drop of ordered) seenIdsRef.current.add(drop.id)
        if (additions.length > 0) {
          pendingScrollRef.current = 'smooth'
          setDrops((current) => [
            current[0] ?? { drop: iceCreamPromo, featured: true },
            ...[...current.slice(1), ...additions.map((drop) => ({ drop }))].slice(-9),
          ])
        }
      } catch {
        // Keep the previous feed on a temporary network error.
      } finally {
        loading = false
      }
    }

    void load()
    const timer = window.setInterval(() => void load(), POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const behavior = pendingScrollRef.current
    const viewport = viewportRef.current
    if (!behavior || !viewport) return
    pendingScrollRef.current = null
    viewport.scrollTo({ left: viewport.scrollWidth, behavior })
  }, [drops])

  if (drops.length === 0) return null

  const renderDrop = ({ drop, featured }: LiveFeedCard) => (
    <li className={`live-feed__card${featured ? ' live-feed__card--featured' : ''}`} key={drop.id}>
      {featured && <span className="live-feed__badge">ПРИЗ</span>}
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
      <div className="live-feed__viewport" ref={viewportRef}>
        <ul className="live-feed__track" aria-label="Последние выигранные подарки">
          {drops.map(renderDrop)}
        </ul>
      </div>
    </aside>
  )
}
