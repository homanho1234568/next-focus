# Next Focus

列車專注 Web PWA：搭一程香港鐵路，專注 25 分鐘。

- 線上：https://nextfocus.homanho.top （focus.homanho.top 301 跳轉至此）
- 預設東鐵綫紅磡 → 大埔墟（免費）；東涌綫、荃灣綫、觀塘綫、港島綫用車票解鎖，
  價格按購買次序上升：1、3、5、7 車票（2n-1）
- 經典模式：25 分鐘一程，可臨時停車，完成得 1 車票
- 實時班次模式：揀上車站直接上真車，月台等候、推算跟車（API 無列車編號/GPS，
  按官方到站預測序列推算；每 15 秒更新一次預測錨點，路段時間插值加封頂平滑
  修正，錯誤時指數退避至最多 2 分鐘，請求永不重疊），真車不能暫停，延誤會
  延長行程，完成得 2 車票；
  列車消失/受阻會顯示轉乘或轉經典計時選項，不會假裝到站
- 帳戶系統（v48）：電郵註冊／登入、Passkey（WebAuthn）註冊／登入、帳戶設定（顯示名稱、第三方綁定、Passkey 管理、登出所有裝置、刪除帳戶）；登入後車票、解鎖、紀錄、設定經 Worker + D1 跨裝置同步，未登入只存 localStorage
- 第三方登入：Google 已用 Google Identity Services（GIS）ID token 流程啟用（公開 client ID、毋須 client secret，Worker 驗證 aud／iss／exp／nonce／簽名）；Apple OAuth 未設定時介面如實講明，唔會假裝登入。電郵重設密碼尚未設定
- 安全：PBKDF2 密碼雜湊、HttpOnly 輪換 refresh token、登入 rate limit、同步 API auth guard、Google GIS id_token JWKS 驗證（aud 必須等於公開 client ID）同一次性 nonce、Passkey challenge 一次性過期

## Google／Apple 登入

Google 使用 GIS ID token 流程，毋須 client secret：前端以公開
client ID `680440687930-skmskbdda9lf54q13nj62tsb97cl8eul.apps.googleusercontent.com`
取得 Google credential，Worker 以 Google JWKS 驗證 RS256 簽名，並核對
`aud`、`iss`、`exp`、一次性 nonce 與已驗證電郵。Google Cloud 的
Authorized JavaScript origins 必須包含 `https://nextfocus.homanho.top`；
若 origin 未授權，Google 按鈕彈窗會拒絕登入。完整說明見
`docs/OAUTH-SETUP.md`。

Apple 仍需 credentials，唔好貼入對話或 repo：可以直接喺 Cloudflare
Dashboard 嘅 Worker `next-focus-auth` Settings → Variables and Secrets
入 Secret（部署已加 `keep_bindings`，唔會被洗走），或者將以下 key
加入本機 `.secrets.json`（gitignored，唔好入 repo），再行
`python3 worker/deploy.py`：

- Apple（Apple Developer 建立 Services ID + Sign in with Apple key）：
  `apple_client_id`（Services ID）、`apple_team_id`、`apple_key_id`、
  `apple_private_key`（.p8 內容）；
  Return URL 填
  `https://nextfocus.homanho.top/api/auth/oauth/apple/callback`
- 三頁流程：開始頁 → 選擇頁（路線/模式/真車/事項/聲音）→ 專注頁（橫向強制：
  manifest orientation landscape，入專注頁請求 fullscreen + orientation lock，
  直向裝置顯示轉機提示）
- 3D 車內車窗景觀為預設（鏡頭貼近車窗、唔露座椅，窗框/吊環邊/PIDS 作車廂提示），
  車外視角可切換；車廂為 Three.js 原創程序生成幾何，天空跟香港時間。
  實時模式月台等候時鏡頭企喺月台（安全線、站牌、軌道、列車由遠駛近停站），
  上車後先轉入車內視角；中途上已行駛列車直接入車內
- 速度模型：單一速度來源跟路段相位——出站加速、巡航、入站減速、停站同
  暫停時速度精確為零，軌道/枕木/月台/建築/地面全部靜止（對頭車獨立行駛）
- 流暢度：畫質自動/高/中/低（選擇頁），自動按幀時間升降級；DPR 上限、
  手機預設中畫質關陰影、OSM 建築按走廊分塊剔除、枕木/電纜柱/樹/貨櫃
  instancing、減少每幀配置。量度：`node tests/perf.mjs`（headless 軟件渲染，
  只作相對比較）
- 真實走線：跟返每條線 OSM route relation 嘅實際軌道 alignment，
  有曲就曲、地下就地下、高架就高架。data/align-<route>.json 係裁剪到
  服務站段嘅走線點加路段分類（tunnel/elevated/atgrade/cutting/embankment，
  由 OSM tunnel/bridge/layer 標籤分類，沙田高架、荃灣西段高架、港島東段
  高架、東涌綫南昌至九龍高架等已知特性以近似路段 override 補正，
  屬指示性、唔係測量精度）。隧道段有封閉隧道壁/天花/燈帶同地下站盒，
  高架段有橋面/護欄/橋墩同地面下沉，路塹段有斜牆。車站坐落走線之上，
  月台等候、車內車窗、對頭車全部跟 spline 位置同 heading。
- 窗外實景：OpenStreetMap 建築/道路/水體（© OpenStreetMap contributors，ODbL），
  Geofabrik 香港 extract 預處理成每線 data/osm-<route>.json，真實相對座標
  圍繞走線（走廊 380m、建築以 footprint OBB + height/building:levels 拉高，
  無標籤時估算高度；隧道段唔畫地面建築/道路）；300m chunk 合併幾何分塊
  渲染，只畫列車前後幾百米；建築為灰黑色實體、無窗戶細節；
  介面左上/頁尾有 attribution。重建：node tools/build-alignment.mjs
  （需 tools/hong-kong-latest.osm.pbf 同 station-coords.json）
- 列車模型（外觀＋車廂內部＋滑動門）：改編自 Minecraft Transit
  Railway（MTR mod，
  https://github.com/Minecraft-Transit-Railway/Minecraft-Transit-Railway，
  MIT License，Copyright (c) 2022 Jonathan Ho）。東鐵綫用 R-train 款、
  東涌綫用 A-stock（TCL）款、荃灣/觀塘/港島綫用 M-train 款（repo 無
  Q-train 模型，市區線統一 M 款）。抽取 EXTERIOR／INTERIOR 部件同
  door_left／door_right 門板，分 exterior／interior／doorPos／doorNeg
  四組幾何，貼圖縮至 768px WebP 並塗走商標標誌，每列約 7.9k–8.8k
  三角形。兩卡分開定位：每卡按自己中心 chainage 嘅 spline 角度
  轉向，彎道分卡角度唔同；車門停站開、開車前關，地下站月台幕門
  同步；車內視角坐喺模型車廂入面（吊環／PIDS 為原創補充）。
  模型載入失敗時保留原創程序列車同車廂。
  重建：`python3 tools/build-train-models.py <repo 路徑>`
  （只讀模型/貼圖資產，唔執行該 repo 任何 code）
- 原創合成聲效（Web Audio 車廂聲、軌道聲、車門聲、到站鈴）同粵英報站
  （speechSynthesis 原創稿，裝置無粵語語音時以文字顯示），可獨立開關
- 實時班次：港鐵 Next Train 開放數據（rt.data.gov.hk），瀏覽器直連，CORS 開放
- 3D 列車位置為推算，港鐵未有公開列車 GPS，介面有標明
- 獨立開發，與香港鐵路有限公司無關

## 開發

- 純靜態 PWA，無 build step：`python3 -m http.server 8931`
- 邏輯測試：`node tests/logic.test.js`
- 加速測試：開 `?test=45`（45 秒一程；獨立 localStorage，唔會污染正式車票餘額）
- 部署：`python3 deploy.py`（Cloudflare Pages 項目 `next-focus`，綁 nextfocus.homanho.top）

## 實景數據覆蓋（2026-12-22 build）

五條線全部有真實走線加 OSM 實景數據（走線長度 / 隧道比例 / 建築數）：
東鐵綫紅磡至大埔墟 20.5km / 隧道 19% / 2418 幢、
東涌綫 30.7km / 30% / 1725 幢、荃灣綫 11.8km / 64% / 1846 幢、
觀塘綫 12.5km / 74% / 1654 幢、港島綫 10.6km / 75% / 1651 幢。
道路及水體/海岸線一併打包。銅鑼灣站座標用 OSM 地區中心點
（站體本身無 name:en 節點），該站 chainage 略近似。

## 政府 3D 數據（紅磡至九龍塘試點）

東鐵綫紅磡至九龍塘段（走線 560 米範圍）建築模型：「3D Visualisation Map」
（無紋理模型），地政總署，香港特別行政區政府，取自 3d.map.gov.hk 及
空間數據共享平台（portal.csdi.gov.hk），經本項目修改。政府擁有該數據的
知識產權。官方單體化有紋理模型一圖幅約 2 GB，不適合 PWA 直接載入；
現時建築立面為程序化生成（逐幢色差、屋頂色、窗戶網格、樓層線），
並非照片紋理，真紋理列作後續可選。
數據經離線預處理合併至現有 300 米分塊，並分為兩級 LOD：列車 1 公里內
使用精模，1 公里外使用粗模作遠景，兩者在 950–1050 米之間交叉淡化切換。
建築高度與 footprint 同用 0.5 單位/米比例；淨空雙重驗證（footprint
邊界框加抽減後逐頂點），任何頂點侵入軌道淨空的模型整幢剔除。
載入失敗或低畫質時自動回退 OpenStreetMap 建築。其餘路段仍使用
OpenStreetMap。

## 音效、座位、月台與高架修正（2026-12-23）

- 音效全部原創合成（Web Audio）：牽引電機聲跟速度同車型（R/M/A
  基頻不同）、車門提示音、軌道接縫節奏、隧道混響（convolver）、
  彎道尖嘯（跟走線 heading 變化率）、煞車聲、月台等候環境聲、
  報站前奏鈴。MTR mod 音效檔來源不明（可能係真車錄音），
  **冇複製**，唔用港鐵錄音／報站／提示音。
- 選座位：選擇頁車廂圖揀前／中／後卡、左／右窗邊或車門企位，
  localStorage 記住；決定車內鏡頭位置同預設朝向，重置視角返
  該座位構圖，前卡 chainage +18m、後卡 -18m。月台喺右邊嘅站，
  右窗先望到月台，左窗望對面軌同景物（跟真實地理）。
- 月台細節：地下站屏蔽門（連車門對位標記）、開放式月台邊警告
  帶、黃線、觸覺引路帶、吊掛站名牌、下一班車顯示、出口牌
  （原創 pictogram）、廣告燈箱（原創圖案）、地磚色調、燈帶、
  長椅同柱，全部跟曲線月台 spline 生成、合併幾何。
- 高架橋修正：之前成個世界組按 elevY 下移，令橋面跌到列車
  下方 4.2 單位（港島線柴灣至筲箕灣段最明顯）。而家路軌基建
  （橋面、護欄、橋墩、路軌、月台）留喺列車水平，地面、建築、
  道路、水體逐件按 elevY 下沉。

## 閃爍修復 v14、高鐵與關門硬規則 v15（2026-12-23）

- v14：舊 PWA 快取可能令手機行緊舊版（SW 改 code 網絡優先、
  資產 ?v= 版本化、開始頁顯示版本號、更新自動 reload 一次）；
  渲染跟 MTR mod 分批原則（exterior/interior/glass/doors 分開、
  玻璃獨立透明批次、其餘 opaque FrontSide 背面剔除、唔用
  polygonOffset）；窗口 cutout 改用本地座標（世界座標喺彎道
  yaw 時會滑動）；座位鏡頭實測淨空（窗邊 ±0.55/2.42、車門
  ±0.45/2.50，near plane 0.05）；?diag=1 診斷模式顯示版本/
  FPS/draw calls/畫質，可逐項關閉內殼/玻璃/LCD/浮動隔離閃爍。
- 高鐵（v15）：香港西九龍 → 福田 → 深圳北，車票解鎖（價格
  繼續 1/3/5/7/9 階梯），經典模式 25 分鐘（真實車程約 19
  分鐘，介面如實標明）。跨境段無公開實時班次 API，實時模式
  停用並明示，唔扮實時。走線為近似（大部分隧道、深圳北
  尾段高架），OSM 跨境 route 數據唔完整，唔係測量級準確；
  無打包 OSM 實景（隧道段為主）。列車為 CR450BF-0501 模型（SanbrinaYao Work / GPTAstra_Addon，CC BY-NC-SA 4.0，非商業使用、保留署名，模型檔不入 MIT repo）
  （白車身紅線、流線車頭、2+2 座位、滑動門），MTR mod repo
  無合適高鐵模型。報站片段加西九龍/福田/深圳北/高鐵中英
  共 8 件（Fish Audio 合成，總 168 件）。
- 上車動畫（高鐵）：月台等候列車駛入停低、車門開啟連提示音、
  上車轉入車廂座位、關門提示音後先出發；到站開門。
- 關門硬規則（全部路線）：列車開車後必須關門。車門關閉動畫
  未完全完成前列車唔准郁；行駛中車門鎖定關閉。場景速度以
  doorAmount<=0.001 為閘，headless 測試斷言 velocity>0 時
  車門必關、出發次序提示音 -> 門全關 -> 加速。

## 動畫、OG 預覽圖與參考原則 v16（2026-12-23）

- 動畫：鏡頭喺月台/上車/座位同車內外切換時 0.9 秒 smoothstep
  過渡（位置/朝向/FOV 一齊 blend）；彎道傾斜（heading 變化率
  x 速度，平滑入彎出彎）加原有浮動/吊環搖擺；車門/屏蔽門
  ease-in-out 速度曲線；站牌文字淡入淡出、頁面/面板過渡、
  解鎖彈窗、車票到站慶祝動畫同餘額彈跳。全部尊重
  prefers-reduced-motion（CSS 全關、鏡頭即時切換、浮動歸零），
  維持 30fps pacing，過渡狀態重用物件唔逐幀分配。
- 高鐵車內冇 MTR 式車門上方 LCD（Homan 指正），高鐵隱藏
  LCD meshes；車內材質改全亮（跟 MTR mod interior batch），
  隧道唔會黑晒車廂。車內閃爍再減一層：玻璃改 FrontSide，
  車內視角完全冇透明層疊加。
- OG 預覽圖 og-preview.png（1200x630，真截圖加原創標題，
  無港鐵標誌），og/twitter meta 齊全，絕對 URL。
- 參考原則（只借原理，唔抄資產/code）：MTR mod 分批渲染
  （exterior/interior/glass/doors、背面剔除、車門獨立 part）；
  Hmmsim 嘅停車-開門-等候-關門-先開車程序（車門未關唔准郁
  同我哋硬規則一致）、到站報站做程序提示音、鏡頭高度/位置
  避穿模、加減速 easing 手感。Hmmsim 係司機駕駛視角加
  功率/制動手柄，Next Focus 係乘客專注視角，唔搬駕駛操作。

## Open source

Next Focus is open source under the **MIT License**
(Copyright (c) 2026 Homan Ho (homanho)) — see [LICENSE](LICENSE).
Public repo: https://github.com/homanho1234568/next-focus
(every deployment to the live site is also pushed there).

Third-party components and data keep their own licences — see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md):

- Train models and station textures adapted from
  [Minecraft Transit Railway](https://github.com/Minecraft-Transit-Railway/Minecraft-Transit-Railway)
  (MIT License, Copyright (c) 2022 Jonathan Ho), trademark logos removed.
- [three.js](https://threejs.org/) r160 (MIT, Copyright (c) 2010-2023
  three.js authors), vendored in `vendor/` with its licence file.
- Buildings, roads, water and track alignment derived from
  [OpenStreetMap](https://www.openstreetmap.org/) data
  (© OpenStreetMap contributors) under the
  [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); keep the
  attribution if you redistribute the derived data in `data/`.
- Announcement clips in `audio/fragments/` were generated with Fish Audio
  voice models and are **not** MIT-licensed; see the rights caveat in
  THIRD_PARTY_NOTICES.md before redistributing them. Without the clips the
  app falls back to `speechSynthesis` / on-screen text.

This is an independent project, not affiliated with or endorsed by MTR
Corporation Limited. Line and station names are used for identification
only.

### Run it yourself

No build step, no API keys. Serve the folder with any static server:

```sh
git clone https://github.com/homanho1234568/next-focus.git
cd next-focus
python3 -m http.server 8931
# open http://localhost:8931
node tests/logic.test.js   # logic tests
```

Real-time departures come from the public MTR Next Train open data API
(rt.data.gov.hk), called directly from the browser; tickets and progress
live in `localStorage`.

### Deploy your own copy (Cloudflare Pages)

Any static host works. For Cloudflare Pages:

```sh
npx wrangler pages deploy . --project-name <your-project>
```

or connect the GitHub repo in the Cloudflare dashboard
(Workers & Pages → Create → Pages → Connect to Git) with no build command
and output directory `/`. Then optionally bind your own custom domain.
Note: the maintainer's `deploy.py` is specific to the original site's
setup and is not needed for your own deployment.

To rebuild the map data you need the Geofabrik Hong Kong extract
(`tools/hong-kong-latest.osm.pbf`, not committed — download from
https://download.geofabrik.de/asia/china/hong-kong.html), then
`cd tools && npm install && node build-alignment.mjs`.
Train models rebuild with `python3 tools/build-train-models.py <path to a
Minecraft Transit Railway clone>` (reads assets only).

## v54 速度曲線與 Hyperloop（2026-12-28）

- 高鐵：速度由 0 線性（等加速）升至 350 km/h，巡航後線性制動至
  0 到站。專注頁顯示即時 km/h 與加速／巡航／制動狀態，車廂 LED
  同步顯示速度。景物速度直接按 km/h 比例映射（巡航 24 units/s），
  專注時長（5–60 分鐘自選）不變。
- Hyperloop 真空管道（新增可解鎖線，價格續 1/3/5/7/9/11 階梯）：
  香港西九龍 → 深圳北 → 廣州南，原創管道列車（膠囊 pod＋透明
  管道＋環框光帶，冇第三方設計），速度線性加速至 1000 km/h，
  巡航後線性制動。只設經典模式；景物速度壓縮映射（巡航
  42 units/s）避免 1000 km/h 畫面閃爍，專注時長不變。
- 路線與列車自由配搭：任何已解鎖列車可行任何已解鎖路線
  （R-train／A-stock／M-train／CR450BF／Hyperloop pod），列車隨
  本線解鎖（M-train 隨任何市區線），速度曲線、km/h 顯示、PIDS
  版式跟列車唔跟路線。高鐵西九龍至深圳北全程 35 分鐘
  （西九龍至福田 26 分鐘、福田至深圳北 9 分鐘）。


## v55 Google 登入（2027-01-01）

- Google 改用 GIS ID token 流程：公開 client ID、毋須 client secret；
  Worker 驗證 Google JWKS 簽名、`aud`／`iss`／`exp`、一次性 nonce
  與已驗證電郵，`/api/auth/providers` 回 `google:true`。
- 帳戶面板顯示 Google 官方按鈕；Authorized JavaScript origins 必須
  包含 `https://nextfocus.homanho.top`。


## Structures data (v57)

Footbridge polygons near each line: Highways Department, via CSDI / DATA.GOV.HK (official open data). Road-crossing bridges, rail viaducts and tunnels: OpenStreetMap bridge/tunnel tags (ODbL), explicitly not official data. Announcements are TTS-only from v57; pre-generated Fish fragments are temporarily removed from the deployment.
