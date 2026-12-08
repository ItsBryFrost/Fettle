# Releasing Fettle

## A new version

Finished work waits in `next` in `website/changelog.json`, in three languages. Then:

```powershell
npm version 0.2.0
git push --follow-tags
```

The first release keeps the number it already has: `npm version 0.1.0 --allow-same-version`.

1. `npm version` turns `next` into the patch notes of 0.2.0. It fails if there are none, or if a language is missing.
   It also writes the licenses of all libraries to `THIRD-PARTY.txt`.
2. The tag starts **Actions > Release**, which tests, builds, signs, and makes a **draft** release.
3. Try the installer from the draft, then click **Publish release**. Copies that are already installed then offer it by
   themselves: five seconds after they start, every six hours, or with **Check for updates** in Settings.

## The update key

Installed copies only accept an update that was signed with Fettle's key. It isn't a Windows certificate and costs nothing.
The public half is in `tauri.conf.json`. The private half is never in this repository: it's in `fettle.key`, with its password in
`fettle.key.password`, both in `%USERPROFILE%\.tauri`. **Keep a copy of both outside that PC.** If they're lost, installed copies
can't be updated anymore, and everyone has to download Fettle again.

The release build reads them from two secrets of this repository:

```powershell
Get-Content -Raw "$env:USERPROFILE\.tauri\fettle.key" | gh secret set TAURI_SIGNING_PRIVATE_KEY -R ItsBryFrost/Fettle
```

```powershell
Get-Content -Raw "$env:USERPROFILE\.tauri\fettle.key.password" | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R ItsBryFrost/Fettle
```

## Trying an update without publishing it

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content -Raw "$env:USERPROFILE\.tauri\fettle.key").Trim()
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content -Raw "$env:USERPROFILE\.tauri\fettle.key.password").Trim()
npx tauri build --config test.json
```

Here `test.json` has `{"plugins":{"updater":{"endpoints":["http://127.0.0.1:1431/latest.json"],"dangerousInsecureTransportProtocol":true}}}`.
Install that. Then, in a copy of the repository, run `npm version`, build again the same way, run
`node scripts/latest.mjs http://127.0.0.1:1431`, and serve the `nsis` folder on port 1431. Never publish one of these builds.
