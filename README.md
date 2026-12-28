# GamesHub

Public download hub and GitHub Pages showcase for standalone game binaries built from private repositories.

**Live site:** <https://johnstrand.github.io/GamesHub/>

## How It Works

1. **[`games.yml`](games.yml)** lists every published game, its status (`playable`, `beta`, `experiment`), optional `alias`, and presentation metadata.
2. Each private game repository has a thin caller workflow (`.github/workflows/publish-gameshub.yml`) that calls the reusable workflow [`publish-dotnet-game.yml`](.github/workflows/publish-dotnet-game.yml).
3. On trigger, CI builds self-contained archives (`win-x64`, `linux-x64`, `osx-arm64`), generates `SHA256SUMS.txt`, publishes a GitHub Release on `johnstrand/GamesHub` using a scoped GitHub App token, and triggers a GitHub Pages rebuild.
4. [`deploy-pages.yml`](.github/workflows/deploy-pages.yml) runs [`scripts/build-catalog.py`](scripts/build-catalog.py) to compile `games.yml` + GitHub Releases into a static `catalog.json` served by [`site/`](site/) with zero browser API rate limits.

## First-Time Setup

See [`docs/GITHUB_APP_SETUP.md`](docs/GITHUB_APP_SETUP.md) to create the `GamesHub Publisher` GitHub App (~3 minutes) and sync secrets with [`scripts/sync-secrets.ps1`](scripts/sync-secrets.ps1).

## Adding a New Game

1. Add an entry under `games:` in [`games.yml`](games.yml) and push to `main`.
2. Add `.github/workflows/publish-gameshub.yml` to the private game repo calling `johnstrand/GamesHub/.github/workflows/publish-dotnet-game.yml@main`.
3. Run `.\scripts\sync-secrets.ps1 -AppId <id> -PrivateKeyPath <pem> -Repos @('<repo>')`.
4. Push to `main`/`master` to auto-publish with an incrementing version (`v0.0.1` → … → `v0.0.9` → `v0.1.0`), or trigger via a `v*` tag, GitHub Release, or manual dispatch.

## Local Preview

```powershell
python scripts/build-catalog.py --config games.yml --output dist/catalog.json --offline
Copy-Item site/* dist/ -Recurse -Force
python -m http.server 8080 --directory dist
```

Then open <http://localhost:8080>.
