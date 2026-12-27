# Start, check and stop VoiceUp on this computer

Open `D:\VoiceUp-Integration` in VS Code, then Terminal > New Terminal (Windows PowerShell). The three scripts are in `scripts\owner`.

| What | Command |
|---|---|
| Start | `powershell -ExecutionPolicy Bypass -File scripts\owner\Start-VoiceUp.ps1` |
| Start and see each change at once | `powershell -ExecutionPolicy Bypass -File scripts\owner\Start-VoiceUp.ps1 -LiveEdit` |
| Look at the state (only reads) | `powershell -ExecutionPolicy Bypass -File scripts\owner\Test-VoiceUpHealth.ps1` |
| Stop | `powershell -ExecutionPolicy Bypass -File scripts\owner\Stop-VoiceUp.ps1` |

In VS Code the same things are under Terminal > Run Task: "VoiceUp: start", "start with live editing", "health check", "stop", "check types", "tests".

Then open **http://localhost:5200**. Each script copies its result to the clipboard; paste it when you ask somebody for help.

## What the start does
1. It checks Node.js, the packages and the settings. It refuses to start when `.env.local` names the Production project.
2. It builds when the source is newer than the last build (one to three minutes). `-Rebuild` builds in any case.
3. It starts the application in the background. You can close the window; it runs until you stop it or switch the computer off.

It writes only to `.voiceup-local\`, which Git ignores: the built site, the process number and the messages of the server.
It never touches `dist\`, because the copy on port 5195 may use that folder.

If port 5200 is in use by something else, the script names the program and stops. It never ends a program that it did not start.
**The first time:** the earlier preview (black window "Start integrated preview 5200") may still use the port. Close that window first.

## What the stop does
It stops only the process that the start wrote down, after comparing its number and its start time. Nothing else.

## Needed once
- Node.js 22.18 or newer, and `npm ci` in the folder (already done on this computer)
- `.env.local` with these names (values of **Development**): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. It is there already.

## The data
The pages talk to the hosted **Development** services. What you save at localhost:5200 is saved on Development. GSAA is there too: look
at it, do not edit it.

## The live location service refuses port 5200
The list of Odisha is in the program. The smart location search and the other states ask Development, which accepts port 5173 and not
5200 (measured by Antigravity on 27 December). Either:
- add `http://localhost:5200` to the Development setting `LOCATION_BROWSER_CATALOG_ALLOWED_ORIGINS`. This is a change to a hosted setting and is your decision; or
- start with `-AlsoLocationPort`. The same application is then at http://localhost:5173 as well.

## Type check, tests, build
| What | Command |
|---|---|
| Types | `npm run typecheck` |
| Tests | `npm test` |
| Production build into `dist\` | `npm run build`. Not while port 5195 is being used |

## A customer's own address, for example gaumata.cloud
You do not need it for daily work. To see how it will look: http://gaumata.cloud.localhost:5200 in Chrome or Edge.
