import type { ReactNode } from 'react'

/** 底部彈出面板 */
export default function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="btn small ghost-inline" onClick={onClose}>關閉</button>
        </div>
        {children}
      </div>
    </div>
  )
}
