# 香港政府 3D 地圖接入 Next Focus 研究報告

日期：2027 年 1 月 2 日
範圍：只作研究，未修改 Next Focus 代碼，未部署。Next Focus 現時仍使用 OpenStreetMap 程序生成景觀，**尚未使用政府 3D 數據**。

## 結論摘要

政府數據有三條可行路線。對 Next Focus 而言，推薦**公開下載「無紋理單體化模型」glTF，只取沿線走廊建築，離線預處理後併入現有 300 米 chunk 系統**。理由是 Next Focus 已有完整的離線預處理管線與 chunk 剔除機制，無紋理模型與現時灰黑色實體建築風格一致，而且不需要等待 API key 批核、不依賴政府串流服務在線狀態。官方串流（Cesium 3D Tiles）適合日後做「全港自由視角」模式，但需要申請 key、引入 CesiumJS 或 3d-tiles-renderer，並處理 WGS84 地心座標轉換，與現時場景架構距離較遠。

## 一、官方數據來源核實

### 1.1 數據集種類

地政總署「可視化三維地圖」自 2025 年 3 月起覆蓋全港，數據集、API 與示範程式碼在空間數據共享平台（CSDI Portal）與 Open3Dhk（3d.map.gov.hk）免費提供下載。來源：[政府新聞公報（2025-03-27）](https://www.info.gov.hk/gia/general/202503/27/P2025032700172.htm)。

三種模型：

| 數據集 | 內容 | 格式 | 分幅 |
|---|---|---|---|
| 方格形式模型（Tile-based） | 傾斜航拍網格模型，含建築、地形、道路、植被等像真紋理 | OBJ、OSGB、Cesium 3D Tiles | 150m × 150m 方格，每張 1:1000 圖幅含 20 格 |
| 單體化模型（Individualised） | 逐幢建築、基礎設施、植被、水體、地形等獨立模型，附像真紋理（JPEG/PNG） | MAX、FBX、glTF | 按 1:1000 圖幅（750m × 600m）供應，模型以 18 字元 model ID 識別 |
| 無紋理模型（Non-textured） | 建築、基礎設施（逐項單體化）與地形（按方格），無紋理 | MAX、FBX、glTF | 按 1:1000 圖幅供應 |

來源：[方格形式模型資料頁（2026 年 1 月版）](https://portal.csdi.gov.hk/csdi-webpage/download/common/e623948cfc7414ce73a677e97eb7207b160e794a4adbf852ee6593938632e47b)、[單體化模型資料頁（2026 年 1 月版）](https://portal.csdi.gov.hk/csdi-webpage/download/common/c8ba1edaecb2fab316646ea599c6a1976b9b9b5840f90f64d7b82c5b1e993c7f)、[無紋理模型資料頁](https://portal.csdi.gov.hk/csdi-webpage/download/common/87e1c663c65481a91780edc8cffae19ea6030c614a2452a6c069aee92e444122)、[DATA.GOV.HK 方格形式模型](https://data.gov.hk/tc-data/dataset/hk-landsd-openmap-3d-visualisation-map-tile-based-models)。

### 1.2 下載方式

DATA.GOV.HK 記錄的 Download API 可按「數據格式＋1:1000 地形圖圖幅編號」自動化下載，入口為 `https://3d.map.gov.hk/mapviewer/app/download-api?l=en-US`。來源：[DATA.GOV.HK 資源記錄](https://data.gov.hk/en-data/dataset/hk-landsd-openmap-3d-visualisation-map-tile-based-models/resource/17166706-0627-4db0-ad59-fc680fe63658)。

注意：公開索引中可見的實際 zip 下載路徑帶有 `key` 參數，顯示下載連結可能需要 key 或經平台產生。本研究未取得官方文件說明下載 key 的申請方式，**不應使用來歷不明的 key**；正式下載前應經 CSDI Portal 介面取得連結，或電郵地政總署查詢（見 1.4）。

### 1.3 串流 API

CSDI Portal 提供三個相關 API，均以 Cesium 3D Tiles 格式、WGS84 座標系串流，覆蓋全港：

- **3D Spatial Data API**：建築與基礎設施模型。官方文件列明 API 上限為 5GB/秒頻寬、100 名同時使用者（全體使用者共享，附公平使用政策）。來源：[3D Spatial Data API 文件](https://portal.csdi.gov.hk/csdi-webpage/apidoc/3d-spatial-data-api)。
- **3D Visualisation Map API**：方格形式模型。來源：[API 文件](https://tools.csdi.gov.hk/csdi-webpage/apidoc/3d-visualisation-map-api)。
- **3D Visualisation Map (Non-textured models) API**：無紋理模型。來源：[API 文件](https://tools.csdi.gov.hk/csdi-webpage/apidoc/3d-visualisation-map-non-textured-models-api)。

地政總署官方宣傳指出串流 API 需要電郵申請 API key。Next Focus 現況記錄亦顯示串流 key 需電郵 `3dmap@landsd.gov.hk` 申請、尚未取得，與官方文件所列聯絡電郵一致。

### 1.4 授權與署名

CSDI API 使用條款列明：數據可免費瀏覽、下載、分發、複製、連結及列印，用於商業或非商業用途，條件是遵守使用條款、**清楚標明政府及該網站為數據來源，並承認政府及相關機構擁有數據的知識產權**，以及就使用引起的申索作出彌償。數據按「現況」提供，政府不保證準確性，並保留隨時修訂、暫停或終止提供的權利。來源：[3D Spatial Data API 使用條款](https://portal.csdi.gov.hk/csdi-webpage/apidoc/3d-spatial-data-api)。

建議署名寫法（沿用 @zivyudev Reel 的官方出處格式，再按條款補上來源網站）：

> 建築模型：「3D Visualisation Map」，地政總署，香港特別行政區政府，取自 3d.map.gov.hk 及空間數據共享平台（portal.csdi.gov.hk），經本項目修改。政府擁有該數據的知識產權。

英文版：

> Building models: "3D Visualisation Map", Lands Department, Government of the Hong Kong SAR, from 3d.map.gov.hk and the CSDI Portal (portal.csdi.gov.hk). Changed by us. The Government owns the intellectual property rights in the data.

### 1.5 覆蓋、更新與檔案大小

- 覆蓋：2025 年 3 月起全港覆蓋（見 1.1 新聞公報）。
- 更新頻率：DATA.GOV.HK 標示「如有更新」；地政總署表示會持續更新。CSDI Portal 另設季度存檔數據集（2024 Q1 起），顯示數據約按季度修訂，但官方未承諾固定更新週期。
- 檔案大小：官方資料頁未公布每圖幅檔案大小，本報告不作估算。接入前必須先下載一張沿線圖幅實測（例如東鐵綫沙田段），再推算全線總量。

## 二、Next Focus 現況（源碼核實）

- 場景：`scene.js`（約 5,100 行）使用自帶 three.js（`vendor/three.module.min.js`），無 GLTFLoader、無 Cesium。渲染為 flat-shaded Lambert、無陰影、合併幾何，draw calls 已壓至約 18。
- 座標：離線工具（`tools/build-osm.mjs`、`tools/build-alignment.mjs`）以路線起點經緯度為原點，用等距圓柱投影（kx = 111320 × cos(lat0)）轉成米制平面座標；場景 `WORLD_SCALE = 0.5` 單位/米，`toWorld(eastM, northM) = [eastM × 0.5, -northM × 0.5]`。
- 沿線數據：五線 OSM 數據已預處理為每線一個 JSON（126–233KB），建築只取走廊 380 米內、路線前後 250 米，東鐵綫 29.4 公里共 3,745 幢建築以 footprint 拉高成盒子。
- 效能：相機 far 230 單位（約 460 米）、霧效 far 約 400 米；OSM 景物按 300 米 chunk 合併成單一 mesh，只渲染列車前後約 450–520 米；畫質分高/中/低三檔（DPR 1.5/1.0/0.75，30–60fps），手機真機 FPS 尚未驗證。
- 署名現況：介面常駐「© OpenStreetMap contributors」；關於頁已寫明「政府 3D 數據為未來升級選項」，接入後須更新此句與 `THIRD_PARTY_NOTICES.md`。

## 三、三條可行路線比較

### 路線 A：公開下載預處理（全走廊像真紋理）

下載單體化或方格形式模型的 glTF/OBJ，離線裁切走廊、合併、壓縮後自家託管。

- 優點：像真紋理最接近 @zivyudev 的效果；不依賴串流服務。
- 缺點：紋理檔案量未知但必然遠大於現時每線 126–233KB；方格網格把地形、道路、樹木、車輛全部烘焙在一起，會與現有路軌、月台、地面重疊穿模，且無法逐幢剔除侵入路軌的模型；手機解碼與記憶體壓力大。

### 路線 B：官方串流（Cesium 3D Tiles API）

申請 API key 後，以 CesiumJS 或 3d-tiles-renderer 在瀏覽器串流。

- 優點：全港覆蓋、官方持續更新、LOD 由 tileset 管理；適合未來「自由視角全港地圖」模式。
- 缺點：需要 key 批核（時間未明）；tileset 為 WGS84 地心座標（ECEF），須逐 tile 轉換至 Next Focus 的本地平面座標並與列車 chainage 對齊；引入 CesiumJS 體積龐大，與現時約 18 draw calls 的輕量場景並存困難；key 放在前端會公開，須確認官方是否容許及有否 referrer 限制；服務可用性與公平使用政策不受本項目控制，離線 PWA 亦無法使用。

### 路線 C：只取沿線建築（無紋理單體化 glTF，推薦）

下載無紋理模型的 glTF，只保留走廊 380 米內的建築與基礎設施，離線簡化、合併入現有 300 米 chunk，保留 OSM 盒子作 fallback。

- 優點：與現有管線、chunk 剔除、畫質分檔完全相容；無紋理與現時灰黑色實體風格一致，不必改光照；可逐幢做淨空過濾，避免建築侵入路軌（現有管線已有同類處理）；不依賴串流與 key 批核進度（下載連結取得方式仍須先確認，見 1.2）。
- 缺點：沒有像真紋理，視覺提升來自真實建築輪廓而非貼圖；需要新增 glTF 解析與座標轉換工具；數據更新要重跑預處理。

## 四、推薦方案與接入步驟

推薦路線 C，先以一條線作試點（建議東鐵綫沙田—大圍段，與 @zivyudev 的沙田場景可直接對照），驗證後再擴展五線。

1. **取得數據**：經 CSDI Portal 下載試點路段所涉 1:1000 圖幅的無紋理 glTF；若下載需要 key，電郵 `3dmap@landsd.gov.hk` 查詢申請方式。記錄每圖幅檔案大小與模型數量。
2. **座標核實**：確認 glTF 內座標系（官方串流為 WGS84；下載模型可能為香港 1980 方格網 EPSG:2326，須以實際檔案為準，不可假設）。用已知地標（例如沙田站）驗證轉換至 Next Focus 本地米制座標的誤差，目標小於 2 米；高度基準（香港主水平基準）與場景地面高度的差值須實測校正。
3. **離線預處理工具**：新增 `tools/build-gov3d.mjs`，讀取 glTF、按走廊 380 米與淨空規則篩選、簡化幾何（合併共面、移除地下與不可見面）、按 300 米 chunk 合併輸出精簡二進制或 JSON，沿用現有 OSM 數據格式的 chunk 載入方式。
4. **場景接入**：在 `scene.js` 以現有 chunk 可見性邏輯載入政府建築 mesh；OSM 盒子保留作低畫質檔與載入失敗 fallback，介面明示目前使用哪一層數據，不可靜默假裝。
5. **效能驗證**：量度每 chunk 三角形數、載入時間與真機 FPS；設定預算（建議每 chunk 新增三角形不超過現有 OSM chunk 的 3 倍，低畫質檔自動回退 OSM 盒子）。
6. **署名更新**：介面常駐署名加入地政總署來源，關於頁與 `THIRD_PARTY_NOTICES.md` 按 1.4 寫法更新，刪除「政府 3D 數據為未來升級選項」一句。
7. **擴展**：試點通過後逐線重跑預處理；高鐵綫深圳段不在政府數據覆蓋範圍，維持現有景觀並在介面標明。

## 五、預估工作量與風險

工作量為估算，須以試點實測修正：

| 項目 | 估算 |
|---|---|
| 取得數據與座標核實 | 0.5–1 日（不計 key 批核等待） |
| 預處理工具（glTF 解析、篩選、簡化、chunk 輸出） | 1–2 日 |
| 場景接入與 fallback | 0.5–1 日 |
| 試點效能驗證與調校 | 0.5–1 日 |
| 擴展至五線與署名更新 | 0.5 日 |

主要風險：

- **下載 key**：實際下載連結帶 key 參數，申請方式未明，可能成為前置阻塞；串流 key 批核時間同樣未明。
- **座標與高度對齊**：EPSG:2326 與 WGS84 混用可造成約 300 米級偏移；高度基準差可令建築浮空或沉地，必須以地標實測。
- **檔案量與手機效能**：官方未公布圖幅大小；若單幢 glTF 細節過高，合併後仍可能超出手機預算，需要更 aggressive 的簡化或只取近線建築。
- **數據時效**：模型按航拍時期製作，新建築與拆卸未必即時反映；介面應標明數據來源，不可聲稱實時。
- **授權**：條款容許免費使用但要求署名與承認知識產權；政府保留隨時修訂條款的權利，正式發布前應再讀一次最新條款。

## 六、需要 Homan 決定的事項

1. 是否現在電郵 `3dmap@landsd.gov.hk` 申請串流 API key（即使先行路線 C，日後自由視角模式仍需要）？
2. 試點路段是否選東鐵綫沙田—大圍段？
3. 視覺方向：無紋理真實輪廓（推薦）還是像真紋理（檔案量與效能代價高）？
4. 自家託管預處理數據的容量預算上限（影響簡化程度與走廊寬度）？
5. 署名在介面的呈現方式：常駐小字與 OSM 署名並列，還是只放關於頁（條款要求「清楚標明」，建議常駐）？

## 來源

- [地政總署三維數碼地圖覆蓋全港（政府新聞公報，2025-03-27）](https://www.info.gov.hk/gia/general/202503/27/P2025032700172.htm)
- [3D Spatial Data API 文件及使用條款（CSDI Portal）](https://portal.csdi.gov.hk/csdi-webpage/apidoc/3d-spatial-data-api)
- [3D Visualisation Map API 文件](https://tools.csdi.gov.hk/csdi-webpage/apidoc/3d-visualisation-map-api)
- [3D Visualisation Map (Non-textured models) API 文件](https://tools.csdi.gov.hk/csdi-webpage/apidoc/3d-visualisation-map-non-textured-models-api)
- [可視化三維地圖（方格形式模型）數據集（DATA.GOV.HK）](https://data.gov.hk/tc-data/dataset/hk-landsd-openmap-3d-visualisation-map-tile-based-models)
- [方格形式模型資料頁（地政總署，2026 年 1 月版）](https://portal.csdi.gov.hk/csdi-webpage/download/common/e623948cfc7414ce73a677e97eb7207b160e794a4adbf852ee6593938632e47b)
- [單體化模型資料頁（地政總署，2026 年 1 月版）](https://portal.csdi.gov.hk/csdi-webpage/download/common/c8ba1edaecb2fab316646ea599c6a1976b9b9b5840f90f64d7b82c5b1e993c7f)
- [無紋理模型資料頁（地政總署）](https://portal.csdi.gov.hk/csdi-webpage/download/common/87e1c663c65481a91780edc8cffae19ea6030c614a2452a6c069aee92e444122)
- Next Focus 源碼：`~/workspace/hk-rail-focus/scene.js`、`tools/build-osm.mjs`、`tools/build-alignment.mjs`、`data/osm-*.json`（2027-01-02 核實）
