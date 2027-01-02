import {
  Crown,
  Flame,
  Gem,
  Gift,
  Heart,
  Sparkles,
  Star,
  Target,
  Trophy,
  Zap,
} from 'lucide-react'

type SymbolStyle = {
  bg: string
  ring: string
  glow: string
  color: string
  icon: typeof Gem
}

const SYMBOL_MAP: Record<string, SymbolStyle> = {
  bear: {
    bg: 'radial-gradient(circle at 30% 25%, #fde68a 0%, #f59e0b 48%, #78350f 100%)',
    ring: 'rgba(253, 224, 71, 0.55)',
    glow: '0 6px 16px rgba(245, 158, 11, 0.35)',
    color: '#fffbeb',
    icon: Crown,
  },
  hat: {
    bg: 'radial-gradient(circle at 30% 25%, #c4b5fd 0%, #7c3aed 52%, #2e1065 100%)',
    ring: 'rgba(196, 181, 253, 0.55)',
    glow: '0 6px 16px rgba(139, 92, 246, 0.38)',
    color: '#f5f3ff',
    icon: Sparkles,
  },
  diamond: {
    bg: 'radial-gradient(circle at 30% 25%, #bae6fd 0%, #0ea5e9 52%, #0c4a6e 100%)',
    ring: 'rgba(125, 211, 252, 0.6)',
    glow: '0 6px 16px rgba(14, 165, 233, 0.42)',
    color: '#f0f9ff',
    icon: Gem,
  },
  fire: {
    bg: 'radial-gradient(circle at 30% 25%, #fecaca 0%, #f43f5e 50%, #881337 100%)',
    ring: 'rgba(251, 113, 133, 0.58)',
    glow: '0 6px 16px rgba(244, 63, 94, 0.4)',
    color: '#fff1f2',
    icon: Flame,
  },
  heart: {
    bg: 'radial-gradient(circle at 30% 25%, #fbcfe8 0%, #ec4899 52%, #831843 100%)',
    ring: 'rgba(244, 114, 182, 0.58)',
    glow: '0 6px 16px rgba(236, 72, 153, 0.38)',
    color: '#fdf2f8',
    icon: Heart,
  },
  gift: {
    bg: 'radial-gradient(circle at 30% 25%, #f5d0fe 0%, #c026d3 52%, #4a044e 100%)',
    ring: 'rgba(232, 121, 249, 0.58)',
    glow: '0 6px 16px rgba(192, 38, 211, 0.42)',
    color: '#fdf4ff',
    icon: Gift,
  },
  star: {
    bg: 'radial-gradient(circle at 30% 25%, #fef08a 0%, #eab308 52%, #713f12 100%)',
    ring: 'rgba(250, 204, 21, 0.6)',
    glow: '0 6px 16px rgba(234, 179, 8, 0.42)',
    color: '#fefce8',
    icon: Star,
  },
  bonus: {
    bg: 'radial-gradient(circle at 30% 25%, #fef9c3 0%, #f59e0b 45%, #b45309 100%)',
    ring: 'rgba(253, 224, 71, 0.85)',
    glow: '0 0 20px rgba(251, 191, 36, 0.65)',
    color: '#1c1400',
    icon: Zap,
  },
  trophy: {
    bg: 'radial-gradient(circle at 30% 25%, #fef08a 0%, #f59e0b 52%, #78350f 100%)',
    ring: 'rgba(253, 224, 71, 0.65)',
    glow: '0 6px 18px rgba(245, 158, 11, 0.42)',
    color: '#fffbeb',
    icon: Trophy,
  },
  target: {
    bg: 'radial-gradient(circle at 30% 25%, #a7f3d0 0%, #10b981 52%, #064e3b 100%)',
    ring: 'rgba(52, 211, 153, 0.6)',
    glow: '0 6px 16px rgba(16, 185, 129, 0.4)',
    color: '#ecfdf5',
    icon: Target,
  },
}

const FALLBACK_KEYS = ['gem', 'star', 'fire', 'heart', 'hat', 'gift', 'bear']

function resolveStyle(id: string): SymbolStyle {
  const key = id.toLowerCase()
  if (SYMBOL_MAP[key]) return SYMBOL_MAP[key]
  if (key.includes('gem') || key.includes('diam') || key.includes('ring') || key.includes('ice')) return SYMBOL_MAP.diamond
  if (key.includes('fire') || key.includes('rocket') || key.includes('torch')) return SYMBOL_MAP.fire
  if (key.includes('heart') || key.includes('rose') || key.includes('love')) return SYMBOL_MAP.heart
  if (key.includes('hat') || key.includes('cap') || key.includes('magic')) return SYMBOL_MAP.hat
  if (key.includes('gift') || key.includes('box') || key.includes('cake')) return SYMBOL_MAP.gift
  if (key.includes('star') || key.includes('gold') || key.includes('coin')) return SYMBOL_MAP.star
  if (key.includes('crown') || key.includes('bear') || key.includes('plush')) return SYMBOL_MAP.bear
  if (key.includes('bonus') || key.includes('zap')) return SYMBOL_MAP.bonus
  if (key.includes('trophy') || key.includes('cup')) return SYMBOL_MAP.trophy
  if (key.includes('target')) return SYMBOL_MAP.target

  let hash = 0
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  const fallback = FALLBACK_KEYS[hash % FALLBACK_KEYS.length]
  return SYMBOL_MAP[fallback] ?? SYMBOL_MAP.diamond
}

/** Глянцевый 3D-значок вместо обычных эмодзи в слотах, рейде и айс-арене. */
export default function GameSymbol({
  id,
  size = 34,
  className = '',
}: {
  id: string
  size?: number
  className?: string
}) {
  const style = resolveStyle(id)
  const Icon = style.icon
  const iconSize = Math.round(size * 0.56)

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl transition-transform duration-200 ${className}`}
      style={{
        width: size,
        height: size,
        background: style.bg,
        border: `1px solid ${style.ring}`,
        boxShadow: `${style.glow}, inset 0 1px 1px rgba(255,255,255,0.45)`,
        color: style.color,
      }}
      aria-hidden="true"
    >
      <Icon size={iconSize} strokeWidth={2.4} className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]" />
    </span>
  )
}
