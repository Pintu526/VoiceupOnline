# Start, check and stop VoiceUp on this computer

Open `D:\VoiceUp-Integration` in VS Code, then Terminal > New Terminal (Windows PowerShell). The three scripts are in `scripts\owner`.

| What | Command |
|---|---|
| Start | `powershell -ExecutionPolicy Bypass -File scripts\owner\Start-VoiceUp.ps1` |
| Start and see each change at once | `powershell -ExecutionPolicy Bypass -File scripts\owner\Start-VoiceUp.ps1 -LiveEdit` |
| Look at the state (only reads) | `powershell -ExecutionPolicy Bypass -File scripts\owner\Test-VoiceUpHealth.ps1` |
| Stop | `powershell -ExecutionPolicy Bypass -File scripts\owner\Stop-VoiceUp.ps1` |

In VS Code the same things are under Terminal > Run Task: "VoiceUp: start", "start with live editing", "health check", "stop", "check types", "tests".

Or double-click `scripts\owner\Start VoiceUp.cmd`. It also replaces an earlier VoiceUp preview on the port.

Then open **http://localhost:5173**. Each script copies its result to the clipboard; paste it when you ask somebody for help.

## What the start does
1. It checks Node.js, the packages and the settings. It refuses to start when `.env.local` names the Production project.
2. It builds when the source is newer than the last build (one to three minutes). `-Rebuild` builds in any case.
3. It starts the application in the background. You can close the window; it runs until you stop it or switch the computer off.

It writes only to `.voiceup-local\`, which Git ignores: the built site, the process number and the messages of the server.
It never touches `dist\`, because the copy on port 5195 may use that folder.

If port 5173 is in use, the script prints the program, its command and its addresses (IPv4 and IPv6) and stops.
Add `-StopOldPreviews` to stop an earlier VoiceUp preview on that port first. Only a Node.js process that names a VoiceUp folder or serves
a version of this repository counts. Everything else, and Antigravity's copy on port 5195, is left alone.

## What the stop does
It stops only the process that the start wrote down, after comparing its number and its start time. Nothing else.

## Needed once
- Node.js 22.18 or newer, and `npm ci` in the folder (already done on this computer)
- `.env.local` with these names (values of **Development**): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. It is there already.

## The data
The pages talk to the hosted **Development** services. What you save at localhost:5173 is saved on Development. GSAA is there too: look
at it, do not edit it.

## Why port 5173
The live location service of Development accepts `http://localhost:5173` and refuses port 5200, so campaigns with official places work here.
**Fallback:** `-Port 5200` when 5173 cannot be freed. The location search does not work there. No hosted setting has to be changed.

## Type check, tests, build
| What | Command |
|---|---|
| Types | `npm run typecheck` |
| Tests | `npm test` |
| Production build into `dist\` | `npm run build`. Not while port 5195 is being used |

## A customer's own address, for example gaumata.cloud
You do not need it for daily work. To see how it will look: http://gaumata.cloud.localhost:5173 in Chrome or Edge.
