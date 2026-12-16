/** Supabase 一次最多回 1000 筆；分頁抓完全部 */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>, size = 1000): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1)
    if (error || !data) break
    out.push(...(data as T[]))
    if (data.length < size) break
  }
  return out
}
