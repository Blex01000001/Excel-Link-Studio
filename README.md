# Excel Link Studio

離線的報表串接工具：把 Smart 3D 管線報表（Pipeline、Piperun、Pipe Part Length、Instrument、Piping Support）的 Excel（.xlsx）或 CSV 以指定的欄位串接，挑欄位、做彙總，輸出 xlsx。

## 離線保證

- 純前端，**載入後不連任何網路**：建置結果是單一 `dist/index.html`，所有函式庫（Papa Parse、fflate、saxes、SheetJS、Tabulator）都已內嵌，沒有 CDN。
- 頁面內建 CSP（`connect-src 'none'`），建置時 `scripts/check-offline.mjs` 會檢查 `dist/` 沒有外部資源。
- 資料只在你的瀏覽器記憶體中處理；設定 JSON 只存欄名與設定，不含任何報表資料。

## 在 GitHub Pages 上使用

網址：<https://blex01000001.github.io/Excel-Link-Studio/>（用瀏覽器開啟即可，不必安裝）

- 網站只提供程式本身。報表在你的瀏覽器內讀取與處理，不會上傳；頁面載入後不再連網。
- 網址與程式碼是公開的，請勿把實際報表檔案 commit 到 repo。

**首次設定（只需一次，需 repo 管理權限）**

1. 到 repo 的 **Settings → Pages**，把 **Build and deployment → Source** 設為 **GitHub Actions**。
2. 合併到 `main` 後會自動測試、建置並發佈（`.github/workflows/deploy-pages.yml`）。若設定前已合併，到 **Actions → Deploy to GitHub Pages → Run workflow** 手動執行一次。

## 使用

1. 開啟上面的網址，或下載／建置後雙擊 `dist/index.html`（`file://` 可用）。
2. **步驟 1 報表**：拖入 .xlsx 或 CSV（可一次多檔）。.xlsx 的每個工作表各成一份報表，欄名不在第 1 列時會自動尋找，也可在卡片上指定第幾列。自動辨識類型與鍵欄，可在卡片上修改；CSV 編碼自動偵測 UTF-8／Big5，可手動切換。
3. **步驟 2 欄位對應與檢查**：上方直接選「A 報表的哪一欄＝B 報表的哪一欄」，可加多組（全部相同才算對應），也可還原自動。下方看各報表與 Pipeline 之間「只在 A／只在 B」的鍵，可單項或全部匯出。最下方的「Pipe Part → Piperun 對應」可匯出無法唯一對應（附候選 Piperun）與找不到對應（附原因）的 Pipe Part 明細。
4. **步驟 3 欄位**：選基準（每條 Pipeline 或每段 Piperun 一列），從左側勾選欄位，右側拖曳排序、改欄名；一對多的欄位選彙總（計數、加總、最大、最小、第一筆、不重複值串接）。
5. **步驟 4 預覽與匯出**：可排序、篩選，匯出 xlsx；頂端可儲存／載入設定 JSON。

## 開發

```bash
npm install
npm test            # vitest（只使用 samples/ 內的假資料）
npm run build       # tsc + vite build + 離線檢查 → dist/index.html
npm run smoke       # 對建置結果跑瀏覽器冒煙測試（需自行安裝 Playwright）
npm run smoke -- --http   # 同上，改以 HTTP 在 /Excel-Link-Studio/ 路徑下測試（同 GitHub Pages）
```

## 效能

檔案解析、串接、彙總、匯出都在 Web Worker 執行。實測（合計 19 萬列：Support 10 萬、Pipe Part 5 萬、Piperun 2 萬…）：載入約 0.4 秒、步驟 3 串接約 0.4 秒、2 萬列排序約 40 毫秒、匯出約 0.6 秒，主執行緒無明顯卡頓。

## 已知限制

見 [docs/TODO.md](docs/TODO.md)。
