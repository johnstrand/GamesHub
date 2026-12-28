# GitHub App Setup (~3 Minutes)

Each private game repository pushes built binaries to **`johnstrand/GamesHub`** using a dedicated GitHub App installed **only** on `GamesHub`.

Why a GitHub App?
- **Least privilege:** The app can only read/write `GamesHub` releases — it has zero access to any private source repository.
- **No expiry:** Unlike Personal Access Tokens, you never have to rotate it every year.
- **Clean audit trail:** Every release is cleanly attributed to the bot.

---

## Step 1: Create the GitHub App

1. Open **GitHub → Settings → Developer settings → GitHub Apps → New GitHub App**  
   Direct link: <https://github.com/settings/apps/new>
2. Fill in:
   - **GitHub App name:** `GamesHub Publisher` *(must be globally unique on GitHub — e.g. `johnstrand-gameshub-publisher`)*
   - **Homepage URL:** `https://johnstrand.github.io/GamesHub/`
   - **Webhook:** **Uncheck** `Active` (we don't need webhooks).
3. Under **Repository permissions**, set **ONLY**:
   - **Contents:** `Read and write`
   - Leave every other permission as `No access`.
4. Under **Where can this GitHub App be installed?**, choose:
   - **Only on this account**
5. Click **Create GitHub App**.

## Step 2: Note App ID & Download Private Key

1. On the new App's **General** page, copy the **App ID** (a numeric value, e.g. `1234567`).
2. Scroll down to **Private keys** and click **Generate a private key**.
3. Save the downloaded `.pem` file somewhere outside any git repo (e.g. `C:\Users\john_\Downloads\gameshub-publisher.pem`).

## Step 3: Install the App ONLY on `GamesHub`

1. In the left sidebar of the App settings page, click **Install App**.
2. Click **Install** next to `johnstrand`.
3. Select **Only select repositories** → pick **`GamesHub`** ONLY.
4. Click **Install**.

## Step 4: Sync Secrets to All Private Game Repos

From `E:\github\GamesHub`, run:

```powershell
.\scripts\sync-secrets.ps1 -AppId "1234567" -PrivateKeyPath "C:\path\to\gameshub-publisher.pem"
```

This reads `games.yml` and sets two Actions secrets on every listed repository:
- `GAMESHUB_APP_ID`
- `GAMESHUB_APP_PRIVATE_KEY`

Delete the local `.pem` file (or keep it in your password manager) after syncing.

## Step 5: Publish!

- For **Playable / Beta** games (`Astroon`, `rootin-tootin-3d`, `shooter`): push a `v*` tag, publish a GitHub Release, or run the **Publish to GamesHub** workflow manually from the repo's **Actions** tab.
- For **Experiment** games (`TheDevilAndTheDeepBlueSea`, `this-ship-of-mine`): pushing to `main` automatically updates the rolling `<slug>-nightly` prerelease. You can also run manually or push a `v*` tag anytime.
