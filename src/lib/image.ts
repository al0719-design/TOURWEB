/** 把照片縮到長邊 maxPx、轉成 JPEG，避免上傳太大、也加快辨識 */
export async function compressImage(file: File, maxPx = 1800, quality = 0.85): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, maxPx / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return new Promise((res) => canvas.toBlob((b) => res(b!), 'image/jpeg', quality))
}

/** 美西今天的日期（Gemini 免費額度的計算日） */
export function pacificToday() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

/** 額度恢復時間（美西午夜）換成手機當地時間，例如「下午 4:00」 */
export function quotaResetLabel() {
  const now = new Date()
  const la = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }))
  const msToMidnight = (24 * 3600e3) - ((la.getHours() * 3600 + la.getMinutes() * 60 + la.getSeconds()) * 1000)
  return new Date(now.getTime() + msToMidnight).toLocaleTimeString('zh-TW', { hour: 'numeric', minute: '2-digit' })
}

/** Blob → base64（不含 data: 前綴），分段處理避免大檔爆堆疊 */
export async function toB64(b: Blob) {
  const bytes = new Uint8Array(await b.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
