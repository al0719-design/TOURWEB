import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { flushTrackQueue, getTrackCfg, recordPosition, trackActive } from '../lib/tracker'

/** 掛在最外層：在任何旅行頁面、網站在前景且設定開啟時記錄足跡 */
export default function TrackRecorder() {
  const { pathname } = useLocation()
  const tripId = pathname.match(/^\/trip\/([0-9a-f-]{36})/)?.[1]
  const [tick, setTick] = useState(0)
  const [visible, setVisible] = useState(document.visibilityState === 'visible')

  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible')
    const onCfg = () => setTick((n) => n + 1)
    const onOnline = () => flushTrackQueue()
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('tourweb-track-cfg', onCfg)
    window.addEventListener('online', onOnline)
    flushTrackQueue()
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('tourweb-track-cfg', onCfg)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  useEffect(() => {
    if (!tripId || !visible || !navigator.geolocation || !trackActive(getTrackCfg(tripId))) return
    const id = navigator.geolocation.watchPosition((p) => recordPosition(tripId, p), () => { /* 沒權限或抓不到：略過 */ },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 60000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [tripId, visible, tick])

  return null
}
