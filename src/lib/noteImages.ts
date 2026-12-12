import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { compressImage } from './image'

/** 備忘錄圖片（購物清單、優惠券）：存在私人儲存桶 notes，並在手機留一份供離線使用 */
const CACHE = 'tourweb-notes'
const key = (path: string) => `https://offline.tourweb/notes/${path}`

export async function uploadNoteImage(tripId: string, file: File) {
  const blob = await compressImage(file, 1600, 0.85)
  const path = `${tripId}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from('notes').upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  if ('caches' in window) (await caches.open(CACHE)).put(key(path), new Response(blob, { headers: { 'Content-Type': 'image/jpeg' } })).catch(() => {})
  return path
}

export async function removeNoteImage(path: string | null) {
  if (!path) return
  await supabase.storage.from('notes').remove([path])
  if ('caches' in window) (await caches.open(CACHE)).delete(key(path)).catch(() => {})
}

/** 把路徑換成可顯示的網址：先看手機裡的離線副本，沒有就下載並存一份 */
export function useNoteImages(paths: (string | null)[]) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const sig = paths.filter(Boolean).sort().join('|')
  useEffect(() => {
    let alive = true
    ;(async () => {
      const c = 'caches' in window ? await caches.open(CACHE) : null
      for (const p of paths) {
        if (!p || urls[p]) continue
        let blob: Blob | null = null
        const hit = await c?.match(key(p))
        if (hit) blob = await hit.blob()
        else if (navigator.onLine) {
          const { data } = await supabase.storage.from('notes').download(p)
          if (data) { blob = data; c?.put(key(p), new Response(data, { headers: { 'Content-Type': data.type } })).catch(() => {}) }
        }
        if (blob && alive) { const u = URL.createObjectURL(blob); setUrls((m) => ({ ...m, [p]: u })) }
      }
    })()
    return () => { alive = false }
  }, [sig])
  return urls
}
