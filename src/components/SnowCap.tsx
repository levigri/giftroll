/** Декоративная снежная шапка поверх карточек и нижней навигации. */
export function SnowCap({
  className = '',
  width = 88,
}: {
  className?: string
  width?: number
}) {
  return (
    <svg
      className={`pointer-events-none select-none ${className}`}
      width={width}
      height={Math.round(width * 0.22)}
      viewBox="0 0 120 26"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="gr-snow-grad" x1="0" y1="0" x2="0" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="68%" stopColor="#DCE8FF" />
          <stop offset="100%" stopColor="#8DB4F0" />
        </linearGradient>
      </defs>
      <path
        d="M4 18C2 12 10 8 18 9C24 2 38 1 46 7C54 2 68 3 74 9C83 4 98 6 104 12C112 11 118 15 116 20C114 24 102 25 94 22C86 25 74 23 66 20C57 25 41 25 32 20C22 24 8 24 4 18Z"
        fill="url(#gr-snow-grad)"
      />
      <path
        d="M16 11C24 5 37 5 44 10C53 5 66 6 72 11C82 7 95 9 102 14"
        stroke="rgba(255,255,255,0.9)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Тонкая полоса сугробов поверх док-панели навигации. */
export function NavSnowEdge() {
  return (
    <div
      className="pointer-events-none absolute -top-2.5 left-3 right-3 z-20 flex items-end justify-between overflow-visible"
      aria-hidden="true"
    >
      <SnowCap width={82} />
      <SnowCap width={94} className="-mb-0.5 hidden min-[360px]:block" />
      <SnowCap width={78} />
    </div>
  )
}
