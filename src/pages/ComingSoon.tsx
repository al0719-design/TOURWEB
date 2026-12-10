import { Link, useParams } from 'react-router-dom'

export default function ComingSoon({ title }: { title: string }) {
  const { tripId } = useParams()
  return (
    <div className="page">
      <header className="topbar">
        <Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link>
        <h1>{title}</h1>
      </header>
      <div className="card muted">這一頁還在建置中。</div>
    </div>
  )
}
