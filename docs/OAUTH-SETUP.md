# Next Focus 第三方登入 OAuth 設定指南

後端（`worker/auth-worker.js`）同介面已經備好：Google 用 authorization code +
PKCE（S256）+ state/nonce + id_token JWKS 驗證，scope 只係
`openid email profile`；Apple 用 `response_mode=form_post`、scope `name email`，
client secret 由 Worker 用 .p8 私鑰即時簽 ES256 JWT。欠嘅只係 credentials。
未設定時 `/api/auth/providers` 回 `google:false, apple:false`，介面如實顯示
「尚未設定」，唔會假裝登入。

**安全原則：client secret 同 .p8 私鑰唔好貼入對話、唔好入 repo。**
下面兩個安全入法二揀一，值都唔經 chat：

- **方法 A（推薦）：直接入 Cloudflare Dashboard。**
  Cloudflare Dashboard → Workers & Pages → `next-focus-auth` →
  Settings → Variables and Secrets → Add → Type 揀 **Secret**，
  逐個加入下面嘅環境變數名同值，Save 之後即時生效，唔使 redeploy。
  `worker/deploy.py` 已加 `keep_bindings: ["secret_text"]`，
  之後部署唔會洗走 dashboard 入嘅 secrets。
- **方法 B：本機 `.secrets.json`**（repo 根目錄，gitignored、權限 600）。
  加入對應小寫 key 後行 `python3 worker/deploy.py`，
  script 會將佢哋做成 Worker secret bindings。
  呢個檔只喺維護機上面，唔好 commit、唔好分享。

入好之後驗證：開 `https://nextfocus.homanho.top/api/auth/providers`，
對應 provider 變 `true` 即啟用；再喺網站帳戶面板撳第三方登入實測一次。

| Provider | Dashboard 環境變數（方法 A） | `.secrets.json` key（方法 B） |
| --- | --- | --- |
| Google | `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | `google_client_id`、`google_client_secret` |
| Apple | `APPLE_CLIENT_ID`、`APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_PRIVATE_KEY` | `apple_client_id`、`apple_team_id`、`apple_key_id`、`apple_private_key` |

---

## Google（免費，約 10 分鐘）

1. 開 Google Cloud Console（console.cloud.google.com），用你嘅 Google 帳戶登入，
   建立新 project（名例如 `next-focus`）或者揀現有 project。
2. 左邊選單 → **Google Auth platform** → **Branding**，填：
   - App name：`Next Focus`
   - User support email：你嘅電郵
   - Application home page：`https://nextfocus.homanho.top`
   - Authorized domains：`homanho.top`
   - Developer contact email：你嘅電郵
   - Save。
3. **Google Auth platform** → **Audience**：User type 揀 **External**。
   之後撳 **Publish app** 將狀態由 Testing 改做 In production，
   否則只有 test users 名單入面嘅帳戶登入到。
   （我哋只用 `openid email profile` 非敏感 scope，唔使 Google 審核。）
4. **Google Auth platform** → **Clients** → **Create Client**：
   - Application type：**Web application**
   - Name：`Next Focus Web`（只係 console 內部名）
   - Authorized JavaScript origins → Add URI：
     `https://nextfocus.homanho.top`
   - Authorized redirect URIs → Add URI（必須一字不差，唔好加尾斜線）：
     `https://nextfocus.homanho.top/api/auth/oauth/google/callback`
   - Create。
5. 彈出視窗會顯示 **Client ID**（`...apps.googleusercontent.com` 結尾）
   同 **Client secret**。即刻用方法 A 或 B 入好兩個值，
   唔好貼去 chat。Client secret 之後喺 Clients 頁都仲睇得返／可重置。
6. 開 providers endpoint 確認 `google:true`，再去網站實測 Google 登入。
   注意 redirect URI 改動可能要幾分鐘先生效，報 `redirect_uri_mismatch`
   通常係 URI 打錯或者未生效。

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

- providers 仍然 `false`：dashboard 入嗰陣 Type 要揀 **Secret**（唔係 Text），
  變數名要全大寫一字不差；方法 B 要行過 `python3 worker/deploy.py` 先生效。
- Google `redirect_uri_mismatch`：檢查 Authorized redirect URIs
  同上面條 URI 完全一致（https、冇尾斜線、path 冇打錯），等幾分鐘再試。
- Google 登入到但話 app 未驗證／只限 test users：Audience 未 Publish，
  或者加咗敏感 scope（我哋冇加，唔應該出現審核要求）。
- Apple `invalid_client`：多數係 Team ID／Key ID／Services ID 對唔上，
  或者 .p8 內容唔完整（欠 BEGIN/END 行）。
- Apple return URL 錯誤：Services ID Configure 入面嘅 domain 同
  return URL 要同上面一致，domain 只填主機名、唔好加 `https://`。
