# Next Focus 第三方登入設定指南

Google 已用 Google Identity Services（GIS）ID token 流程啟用，毋須
client secret。Apple 後端同介面已備好，欠嘅只係 credentials；未設定時
`/api/auth/providers` 回 `apple:false`，介面如實顯示「尚未設定」，
唔會假裝登入。

## Google（GIS ID token，已啟用）

- 公開 client ID：
  `680440687930-skmskbdda9lf54q13nj62tsb97cl8eul.apps.googleusercontent.com`
  （client ID 不是 secret，可放在前端與 repo；不要把 client secret
  貼入對話或 repo，本流程不需要它。）
- 前端載入 `https://accounts.google.com/gsi/client`，以
  `google.accounts.id.initialize({ client_id, callback, nonce })`
  初始化並渲染官方 Google 按鈕。
- 後端 `POST /api/auth/google/nonce` 發出一次性 nonce（5 分鐘有效）；
  前端取得 credential 後 `POST /api/auth/google`，Worker 以 Google
  JWKS 驗證 RS256 簽名，並核對：
  - `aud` 必須等於上述 client ID
  - `iss` 必須是 `https://accounts.google.com` 或 `accounts.google.com`
  - `exp` 未過期、`sub` 存在、nonce 未使用且未過期
  - `email` 存在且 `email_verified` 為 true
- 驗證通過後以 Google `sub` 綁定／建立帳戶，發出與電郵登入相同的
  access token 與 HttpOnly rotating refresh cookie。
- Google Cloud Console → Google Auth platform → Clients → 該 Web
  client，Authorized JavaScript origins 必須包含一字不差的：
  `https://nextfocus.homanho.top`
  （不要加路徑或尾斜線。GIS 按鈕流程不需要 redirect URI。）
- 驗證：開 `https://nextfocus.homanho.top/api/auth/providers`，
  應回 `google:true`；再去網站帳戶面板按下 Google 按鈕實測。
  若彈窗顯示 origin／client 錯誤，通常是 Authorized JavaScript
  origins 未包含上述 origin，或改動尚未生效（等幾分鐘再試）。

## Apple（需要付費 Apple Developer Program）

Sign in with Apple 網頁版**必須**有付費 Apple Developer Program 會員
（US$99/年），免費 Apple ID 做唔到。未有會員就跳過，Google + Passkey +
電郵登入已經夠用；之後買咗會員先再跟下面做。

1. 登入 developer.apple.com → **Certificates, Identifiers & Profiles**。
2. 記低 **Team ID**：Membership 頁面嘅 10 位字元代碼 → `APPLE_TEAM_ID`。
3. **Identifiers** → ＋ → **App IDs** → Continue：
   - Description：`Next Focus`
   - Bundle ID：`top.homanho.nextfocus`
   - Capabilities 剔 **Sign in with Apple** → Continue → Register。
4. **Identifiers** → ＋ → **Services IDs** → Continue：
   - Description：`Next Focus Web`
   - Identifier：`top.homanho.nextfocus.web`
     （呢個就係 `APPLE_CLIENT_ID`，唔好包含 Team ID）
   - Continue → Register。
5. 撳返啱啱建立嘅 Services ID → 剔 **Sign in with Apple** → **Configure**：
   - Primary App ID：揀步驟 3 嘅 App ID
   - Domains and Subdomains：`nextfocus.homanho.top`
   - Return URLs（必須一字不差）：
     `https://nextfocus.homanho.top/api/auth/oauth/apple/callback`
   - Save → Continue → Save。
6. **Keys** → ＋：
   - Key Name：`Next Focus Sign in with Apple`
   - 剔 **Sign in with Apple** → Configure → Primary App ID 揀步驟 3 嗰個 → Save
   - Continue → Register → **Download**，得到 `AuthKey_XXXXXXXXXX.p8`。
   - **.p8 只可以下載一次**，Apple 唔會保留副本，唔見咗要重新建 key。
   - 檔名／Keys 頁顯示嘅 10 位字元就係 **Key ID** → `APPLE_KEY_ID`。
7. 用方法 A 或 B 入好四個值：
   - `APPLE_CLIENT_ID` = Services ID（`top.homanho.nextfocus.web`）
   - `APPLE_TEAM_ID` = 步驟 2 嘅 Team ID
   - `APPLE_KEY_ID` = 步驟 6 嘅 Key ID
   - `APPLE_PRIVATE_KEY` = .p8 檔案嘅完整內容
     （連 `-----BEGIN PRIVATE KEY-----` 同結尾行；換行用真換行或者
     `\n` 字面都可以，Worker 兩種都處理）
8. 開 providers endpoint 確認 `apple:true`，再去網站實測。
   Apple 只會喺第一次授權俾名同電郵，之後登入冇名係正常；
   用戶可以揀 Hide My Email，系統會用 relay 電郵建帳戶。

---

## 疑難排解

- Google providers 仍然 `false`：Worker 未部署 v55，或
  `GOOGLE_CLIENT_ID` secret 被覆寫成空值；部署後再查 providers。
- Google 按鈕彈窗報 origin 錯誤：檢查 Authorized JavaScript origins
  是否一字不差包含 `https://nextfocus.homanho.top`，等幾分鐘再試。
- Google 登入到但話 app 未驗證／只限 test users：Audience 未 Publish，
  或者加咗敏感 scope（GIS 只用基本 profile／email，不應出現審核要求）。
- Apple providers 仍然 `false`：dashboard 入嗰陣 Type 要揀 **Secret**
  （唔係 Text），變數名要全大寫一字不差；方法 B 要行過
  `python3 worker/deploy.py` 先生效。
- Apple `invalid_client`：多數係 Team ID／Key ID／Services ID 對唔上，
  或者 .p8 內容唔完整（欠 BEGIN/END 行）。
- Apple return URL 錯誤：Services ID Configure 入面嘅 domain 同
  return URL 要同上面一致，domain 只填主機名、唔好加 `https://`。
