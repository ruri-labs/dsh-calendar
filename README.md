# dsh-calendar

[English](./README.en.md) | 中文

![行事曆月曆視圖](./docs/preview.svg)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的「行事曆」插件：Apple 行事曆風格的月曆主頁面，左側欄入口開啟。手動行程與 Host 自動化任務即時連動，並可疊加每日 token 用量熱力標示。

- **月曆主頁面**：6×7 月視圖網格、今天以實心圓強調、選取日面板（桌面在右、窄視窗在下方）；事件以彩色 chip 呈現（八色：red/orange/yellow/green/teal/blue/purple/pink），溢出摺疊為「+N 更多」。
- **一般行程**：標題、備註、全天、起迄時間、顏色；可從頁面 dialog 或代理的 `calendar` 工具新增／編輯／刪除。手動行程為單次事件（重複需求請用自動化任務）。
- **自動化任務連動**：月曆上展開顯示排程任務的 upcoming occurrence（時鐘標記）與已執行記錄（核對標記、虛線 chip）；點擊任務開啟卡片，可暫停／恢復、立即執行、刪除，或一鍵導航到「自動化任務」頁做完整編輯（時間規則、投遞目標不在行事曆內重做）。occurrence 展開使用與排程送達引擎相同的 recurrence 引擎（`@deepseek-ai/dsh-util-time` 的 Cron/RRule 與 Temporal 本地牆鐘解析），單任務單月超過 62 個 occurrence 會摺疊為摘要 chip。
- **每日使用量小標示**：可開關；格子角落以熱力圓點顯示當日 token 用量（input/output/cache read/cache write 彙整自各 session 的 `assistant/message` usage），hover 看數字，選取日面板顯示明細。用量彙整有 60 秒快取。
- **代理工具**：`calendar` 工具提供與頁面同一組操作（month/event-list/event-add/event-update/event-delete/usage/schedules/schedule-set/schedule-delete/schedule-run），代理可讀取、新增、編輯行程，並對自動化任務做輕量操作。

## 安裝

在 DSH Web UI 的 **Plugins** → **Add plugin** 選擇本目錄（或對本目錄執行 bundle 安裝）。插件依賴 `schedule`（自動化任務）、`sessionController`／`sessionQuery`（用量彙整）等 Host 服務；缺少時對應功能會降級停用並在日誌提示，月曆與手動行程本體不受影響。

## 需求

- DSH 0.3.x（開發與驗證環境為 0.3.0-rc.3）
- 依賴：`@deepseek-ai/dsh-util-time`、`@js-temporal/polyfill`、`zod`

## 已知限制

- 手動行程 v1 不含重複規則。
- 已執行記錄受限於排程服务的保留政策（delivery history 預設 30 天／200 筆）。
- 用量彙整以 session 列表的活跃時間篩選候選 session（上限 250 個），極長日誌的讀取成本較高，故有 TTL 快取。

## 授權

MIT，見 [LICENSE](./LICENSE)。