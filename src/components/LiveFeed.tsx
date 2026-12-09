import { useEffect, useRef, useState } from 'react'
import type { DropEvent } from '../api/types'
import { getDropsFeed } from '../api/client'
import { prizeImage } from '../utils/assets'

const POLL_MS = 3000

/** Horizontal, anonymous feed that advances only when new drops arrive. */
export default function LiveFeed() {
  const [drops, setDrops] = useState<DropEvent[]>([])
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
        // Keep the newest prize first so the visible left edge always starts
        // with the latest drops, even when the WebView ignores scroll requests.
        const ordered = [...next].sort((left, right) => right.createdAt.localeCompare(left.createdAt))

        if (!initializedRef.current) {
          initializedRef.current = true
          for (const drop of ordered) seenIdsRef.current.add(drop.id)
          pendingScrollRef.current = 'auto'
          setDrops(ordered)
          return
        }

        const additions = ordered.filter((drop) => !seenIdsRef.current.has(drop.id))
        for (const drop of ordered) seenIdsRef.current.add(drop.id)
        if (additions.length > 0) {
          pendingScrollRef.current = 'smooth'
          setDrops((current) => [...additions, ...current].slice(0, 20))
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
    // Newest items are placed first, so return to the left edge to show them.
    requestAnimationFrame(() => {
      if (viewportRef.current === viewport) {
        viewport.scrollTo({ left: 0, behavior })
      }
    })
  }, [drops])

  if (drops.length === 0) return null

  const renderDrop = (drop: DropEvent) => (
    <li className="live-feed__card" key={drop.id}>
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
