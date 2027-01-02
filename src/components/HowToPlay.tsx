import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export interface HowToPlaySlide {
  title: string
  text: string
  /** Необязательная визуальная подсказка над текстом. */
  art?: React.ReactNode
}

export interface HowToPlayProps {
  open: boolean
  title?: string
  slides: HowToPlaySlide[]
  onClose: () => void
}

/** Окно «Как играть?» со слайдами и стрелками. */
export default function HowToPlay({ open, title = 'Как играть?', slides, onClose }: HowToPlayProps) {
  const [index, setIndex] = useState(0)
  if (!open) return null
  const slide = slides[Math.min(index, slides.length - 1)]

  return (
    <div
      className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#111217] p-4 shadow-[0_24px_60px_rgba(0,0,0,.55)]">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="m-0 text-lg font-extrabold text-white">{title}</h3>
          <button
            type="button"
            aria-label="Закрыть"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-sm text-gray-300"
          >
            ✕
          </button>
        </div>

        <div className="mb-3 flex items-center justify-center gap-1.5">
          {slides.map((_, dot) => (
            <span
              key={dot}
              className={`h-1.5 rounded-full transition-all ${dot === index ? 'w-4 bg-white' : 'w-1.5 bg-white/30'}`}
            />
          ))}
        </div>

        {slide.art && (
          <div className="mb-3 flex min-h-[110px] items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            {slide.art}
          </div>
        )}

        <p className="mb-3 mt-0 text-center text-sm font-extrabold leading-snug text-white">{slide.text}</p>
        <p className="mb-4 mt-0 text-center text-[11px] font-bold uppercase tracking-wide text-gray-500">{slide.title}</p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Назад"
            disabled={index === 0}
            onClick={() => setIndex((value) => Math.max(0, value - 1))}
            className="flex h-11 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-gray-200 disabled:opacity-30"
          >
            <ChevronLeft size={18} />
          </button>
          {index < slides.length - 1 ? (
            <button
              type="button"
              onClick={() => setIndex((value) => Math.min(slides.length - 1, value + 1))}
              className="flex h-11 flex-1 items-center justify-center gap-1 rounded-2xl bg-gradient-to-r from-[#8A2BE2] to-[#6d22b8] text-sm font-extrabold text-white"
            >
              Дальше <ChevronRight size={16} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-2xl bg-gradient-to-r from-[#8A2BE2] to-[#6d22b8] text-sm font-extrabold text-white"
            >
              Понятно
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
