import { useRef, useState, type ReactNode } from 'react'

/**
 * 右滑露出佔列寬約 1/6 的打勾按鈕；點打勾觸發 onToggle。
 * 已完成的項目同樣右滑可取消。
 */
export default function SwipeRow({
  done, onToggle, onTap, onLongPress, children,
}: {
  done: boolean
  onToggle: () => void
  onTap: () => void
  onLongPress?: () => void
  children: ReactNode
}) {
  const startX = useRef<number | null>(null)
  const moved = useRef(false)
  const pressTimer = useRef<number>()
  const [open, setOpen] = useState(false)
  const [dx, setDx] = useState(0)
  const rowRef = useRef<HTMLDivElement>(null)
  const revealPx = () => (rowRef.current?.offsetWidth ?? 360) / 6

  return (
    <div className={`swipe ${done ? 'done' : ''}`} ref={rowRef}>
      <button
        className="swipe-check"
        style={{ width: revealPx() }}
        aria-label={done ? '取消完成' : '標為已結束'}
        onClick={() => { setOpen(false); onToggle() }}
      >
        {done ? '↺' : '✓'}
      </button>
      <div
        className="swipe-body"
        style={{ transform: `translateX(${open ? revealPx() : Math.max(0, dx)}px)` }}
        onPointerDown={(e) => {
          startX.current = e.clientX
          moved.current = false
          if (onLongPress) pressTimer.current = window.setTimeout(() => { moved.current = true; onLongPress() }, 550)
        }}
        onPointerMove={(e) => {
          if (startX.current == null) return
          const d = e.clientX - startX.current
          if (Math.abs(d) > 8) { moved.current = true; clearTimeout(pressTimer.current) }
          setDx(open ? revealPx() + d : d)
        }}
        onPointerUp={() => {
          clearTimeout(pressTimer.current)
          setOpen(dx > revealPx() / 2)
          if (!moved.current) open ? setOpen(false) : onTap()
          setDx(0)
          startX.current = null
        }}
        onPointerCancel={() => { clearTimeout(pressTimer.current); setDx(0); startX.current = null }}
      >
        {children}
      </div>
    </div>
  )
}
