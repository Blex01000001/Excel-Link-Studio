# TODO

## 已完成
- 階段 0：專案骨架、單一 HTML 建置、離線檢查腳本（`npm run build`）
- 階段 1：CSV 讀取（編碼自動偵測與手動切換、引號、空欄名、全空欄、尾端空列、全文字），已接進 Worker

## 待辦
1. 階段 2：報表類型與鍵欄猜測、1:1 / 1:N 判斷、步驟 1 卡片
2. 階段 3：串接檢查（Pipeline 對各報表；Piperun 與 Support 用 (Pipeline, Piperun) 複合鍵）
3. 階段 4：彙總引擎（Worker）與 Pipe Part 近似對應
4. 階段 5：步驟 3 UI（欄位選擇、拖曳排序、改名、彙總）
5. 階段 6：預覽、xlsx 匯出、設定 JSON 存取
6. 階段 7：大資料效能（5 萬列）

## 已知問題 / 限制
- `xlsx@0.18.5`（npm 最後版）有已公告的高風險漏洞，影響「讀取不受信任的檔案」；本專案只用它寫出 xlsx，不讀，風險有限。
- bundle 內含 `fetch` / `XMLHttpRequest` 字串（Papa Parse、SheetJS 的遠端功能），不會被呼叫；CSP 設 `connect-src 'none'` 作為雙重保護。
- Worker 必須用 IIFE 格式，ES module 格式的 inline Worker 在 `file://` 會靜默失敗。
- 目前 `src/main.ts` 只是階段 1 的驗證頁（拖入檔案、顯示解析摘要、切換編碼），階段 2 會換成正式的報表卡片。
- 檔案中間的空白列會保留（只忽略結尾空白列）；若實際報表會出現，需決定是否一併略過。
- 只支援逗號分隔；分號或 Tab 分隔的 CSV 目前不會被辨識。
- UTF-16 編碼不支援（自動偵測只在 UTF-8 與 Big5 之間判斷）。
- Big5 以瀏覽器內建解碼；罕用造字可能顯示為 �，此時需人工確認。
