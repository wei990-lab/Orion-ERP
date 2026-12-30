# Orion ERP｜企業資源整合管理系統

資料庫系統課程期末專題。Orion ERP 將商品、供應商、客戶、採購、銷售、庫存以及操作紀錄集中於同一個網頁管理平台，並使用 Google Sheets 作為資料儲存層。

## 1. 系統功能

| 功能 | 說明 |
| --- | --- |
| 主檔管理 | 新增、查詢與編輯商品、供應商、客戶，並依資料關聯控制停用。 |
| 採購管理 | 建立採購單與商品明細、核准、確認入庫、記錄庫存異動。 |
| 銷售管理 | 建立銷售單與商品明細、核准、出庫前檢查庫存並扣減餘額。 |
| 庫存管理 | 查詢庫存餘額、異動數量、異動後餘額及來源單號。 |
| 營運儀表板 | 顯示完成交易的金額、單據數與庫存相關統計。 |
| 操作稽核與角色 | 採用管理員、主管、作業員及查閱者四種角色；依後端權限控制稽核、交易及帳號管理。 |

## 2. 系統架構

```mermaid
flowchart LR
    A[使用者瀏覽器] <--> B[index.html 前端介面]
    B <-->|google.script.run| C[Google Apps Script 後端]
    C <-->|Google Sheets API| D[Google Sheets 資料層]
```

| 層級 | 使用技術 | 主要責任 |
| --- | --- | --- |
| 前端 | HTML、CSS、JavaScript | 顯示表單、查詢、訂單、報表及操作結果。 |
| 後端 | Google Apps Script | 驗證輸入、處理資料存取與交易流程、更新庫存。 |
| 資料層 | Google Sheets | 保存主檔、單頭、明細、庫存及稽核紀錄。 |

## 3. 原始碼結構

```text
Orion-ERP/
├── README.md      # 技術手冊與部署說明
├── Code.gs        # Apps Script 後端
└── index.html     # 網頁前端
```

`Code.gs` 負責資料表結構、查詢、主檔、進銷單及庫存管理等後端業務邏輯；`index.html` 以 `google.script.run` 呼叫 Apps Script 並將回傳內容呈現在網頁上。兩個檔案須使用相互對應的版本。

## 4. 資料表設計

原始設計使用 10 張核心工作表，每張 30 筆、共 300 筆基線測試資料，實際筆數可因系統操作而改變。

| 工作表名稱 | 主鍵 | 用途及邏輯關聯 |
| --- | --- | --- |
| `products` | `id` | 商品 SKU、品名、成本、售價與安全庫存。 |
| `suppliers` | `id` | 供應商主檔。 |
| `customers` | `id` | 客戶主檔。 |
| `purchase_orders` | `id` | 採購單頭，`supplier_id` 對應供應商。 |
| `purchase_items` | `id` | 採購明細，`order_id` 對應採購單，`product_id` 對應商品。 |
| `sales_orders` | `id` | 銷售單頭，`customer_id` 對應客戶。 |
| `sales_items` | `id` | 銷售明細，`order_id` 對應銷售單，`product_id` 對應商品。 |
| `stock_balances` | `product_id` | 各商品目前庫存餘額。 |
| `stock_movements` | `id` | 商品庫存異動及來源交易紀錄。 |
| `audit_logs` | `id` | 系統操作紀錄。 |

```mermaid
erDiagram
    SUPPLIERS ||--o{ PURCHASE_ORDERS : supplies
    PURCHASE_ORDERS ||--o{ PURCHASE_ITEMS : contains
    PRODUCTS ||--o{ PURCHASE_ITEMS : references
    CUSTOMERS ||--o{ SALES_ORDERS : places
    SALES_ORDERS ||--o{ SALES_ITEMS : contains
    PRODUCTS ||--o{ SALES_ITEMS : references
    PRODUCTS ||--o| STOCK_BALANCES : owns
    PRODUCTS ||--o{ STOCK_MOVEMENTS : records
```

### 工作表表頭（第一列，順序須完全一致）

| 工作表 | 欄位（依序） |
| --- | --- |
| `products` | `id, sku, name, unit, cost_price, sale_price, reorder_level, active` |
| `suppliers` | `id, name, contact, phone, email, active` |
| `customers` | `id, name, contact, phone, email, active` |
| `purchase_orders` | `id, supplier_id, total, status, created_at` |
| `sales_orders` | `id, customer_id, total, status, created_at` |
| `stock_balances` | `product_id, quantity, updated_at` |
| `purchase_items` | `id, order_id, product_id, qty, unit_price, amount` |
| `sales_items` | `id, order_id, product_id, qty, unit_price, amount` |
| `stock_movements` | `id, product_id, order_type, order_id, change_qty, balance_after, created_at, actor` |
| `audit_logs` | `id, action, entity, entity_id, detail, created_at, actor` |

Google Sheets 並非原生關聯式資料庫。表間的主鍵、外鍵與唯一性為邏輯約束，須由後端程式維護。

## 5. 部署說明

### 準備環境

1. 準備 Google 帳號及一份獨立的 Google 試算表，切勿直接使用正式營運資料測試。
2. 在試算表中開啟「擴充功能 → Apps Script」。
3. 將後端 `Code.gs` 與 HTML 檔案 `index.html` 放入同一個 Apps Script 專案，確認檔名及呼叫的函式相互對應。
4. 依程式中的試算表設定位置，填入自己擁有的測試試算表 ID；請勿在公開 GitHub 提交實際私有 ID、帳密、登入權杖或使用者資料。
5. 在 Apps Script 左側「服務」加入 Google Sheets API（識別碼 `Sheets`），必要時啟用相應 Google Cloud API。依上方表頭建立十張工作表；`initSheets_()` 僅讀取並驗證表頭及筆數，不會自動建立工作表。
6. 首次部署須於專案設定的 Script Properties 建立初始管理員。屬性鍵為 `ORION_ACCOUNT_<username>`（帳號為 3–40 個小寫英數字，可含句點、底線、連字號）；屬性值為 `admin:<hash>`，其中 `<hash>` 為 `orion-password-v1:` 加上自建的隨機 32 位小寫十六進位臨時密碼後，計算得到的 SHA-256 小寫十六進位摘要。臨時密碼不得公開，首次登入後須改密碼，再從帳號管理建立其他使用者。
7. 儲存 Apps Script，選擇「部署 → 新增部署作業 → 網頁應用程式」。執行身分及可存取對象應符合實際授權政策；不要將可以寫入資料且缺少後端授權檢查的系統開放給所有人。
8. 取得部署後的 `/exec` 網址，於瀏覽器開啟測試。

> 本 Repository 用於原始碼與技術文件展示。Apps Script 程式必須在 Google Apps Script 環境執行，不能只點開 GitHub 上的 HTML 檔案就取得試算表資料。

## 6. 操作流程

### 採購入庫

1. 建立或選擇供應商及商品。
2. 建立採購單，輸入商品明細、數量與單價。
3. 確認單據後執行核准及入庫。
4. 查詢商品庫存與異動紀錄，核對來源單號。

### 銷售出庫

1. 建立或選擇客戶及商品。
2. 建立銷售單，輸入商品明細。
3. 核准並執行出庫；應避免扣成負庫存。
4. 查詢即時庫存與交易統計。

### 角色權限

| 角色 | 權限 |
| --- | --- |
| 查閱者（viewer） | 讀取 |
| 作業員（operator） | 讀取、建立單據 |
| 主管（manager） | 讀取、建立單據、主檔管理、交易處理、稽核 |
| 管理員（admin） | 主管權限、刪除與帳號管理 |

對外部署時，所有寫入後端函式必須驗證權限，不應僅依前端是否顯示管理按鈕判斷。

## 7. 功能測試與驗收

| 項目 | 驗收重點 |
| --- | --- |
| F1 主檔管理 | 重複 SKU、主檔關聯、停用及角色限制。 |
| F2 採購入庫 | 入庫後庫存增加、重複完成防護及單據紀錄。 |
| F3 銷售出庫 | 庫存不足阻擋、出庫後餘額及異動。 |
| F4 庫存與異動查詢 | 商品與日期篩選、來源單號及空結果處理。 |
| F5 儀表板與稽核 | 完成單據加總、低庫存提示及稽核存取限制。 |

學生確認已完成 F1–F5 的功能驗收，系統完成日期為 2026 年 12 月 23 日。上述為課程驗收項目；未附公開的測試資料庫或完整測試日誌，重新部署時仍建議在測試副本重做驗收。

## 8. 安全與維護事項

- 不公開正式試算表內容、帳號密碼、存取憑證或其他私人資訊。
- 已完成的交易應保留異動紀錄；避免直接修改庫存餘額繞過交易流程。
- Google Sheets 不具備一般關聯式資料庫的原生交易與外鍵約束，須由 Apps Script 驗證輸入及處理併發、異常與補償。
- 若需商用，應另外加強資料庫交易一致性、權限稽核及壓力測試。

