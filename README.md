# TOURWEB 旅行助手

多人共用的旅行網站（PWA）。規格見 Claude Docs「旅遊網站功能設計規格」。

## 技術
- 前端：Vite + React + TypeScript，可加入手機主畫面（vite-plugin-pwa），部署在 Cloudflare Pages
- 後端：Supabase（Postgres、Row Level Security、Realtime、Edge Functions），匿名登入
- AI：網站內用 Gemini 免費額度；行程匯入與修改透過 Claude 自訂連接器（MCP）
- 相簿：Google 雲端硬碟（僅網站自建檔案的權限）

## 本機開發
```bash
cp .env.example .env   # 填入 Supabase anon / publishable key
npm install
npm run dev
```

## 資料庫
`supabase/migrations/` 依序執行（Supabase 後台 SQL Editor 貼上執行，或用 Supabase CLI `supabase db push`）。

## 進度
- [x] 資料庫結構與權限（成員審核、可編輯／僅檢視、結束旅行後唯讀、變更紀錄）
- [x] P1 入口、P2 創建、P3 加入、等待審核、權限設定引導
- [x] 主畫面：出發前頁、每日行程、右滑完成、九格功能磚、快速動作列
- [ ] 行程表與手動輸入、機票飯店、記帳分帳、常用語句、備忘錄、旅遊資料、票券、打卡
- [ ] 必辦事項自動產生
- [ ] Claude 自訂連接器
- [ ] 菜單翻譯（Gemini＋額度控管）
- [ ] 相簿（Google 雲端硬碟）
