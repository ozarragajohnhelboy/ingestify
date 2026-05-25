# BT User Agent

Exposes the current **Windows account name** on `http://127.0.0.1:9876/whoami` so
the bt-upload-app frontend can set `X-Created-By` on every upload — no login,
no user input.

**Pure PowerShell** — no Python install required.

## Recommended: start with Docker

From the repo root, use the wrapper scripts (they call `ensure-user-agent.ps1`
first, then `docker compose`):

```powershell
# Windows PowerShell
.\scripts\docker-up.ps1
.\scripts\docker-up.ps1 -d --build
```

```bash
# WSL (your usual workflow)
./scripts/docker-up.sh up -d --build
```

### What happens on each `docker compose up`

| Step | Action |
|------|--------|
| 1 | `GET http://127.0.0.1:9876/health` — if OK, **stop here** (no reinstall) |
| 2 | First run only: copy `bt-user-agent.ps1` → `%LOCALAPPDATA%\bt-user-agent\` + Startup shortcut |
| 3 | Start agent if not running |
| 4 | `docker compose up …` |

After the first run, only step 1 + 4 run (fast).

## Manual install (optional)

```powershell
cd desktop\user-agent
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

## Verify

```powershell
Invoke-RestMethod http://127.0.0.1:9876/whoami
```

```json
{
  "username": "nds-26006",
  "computer": "LAPTOP-HJAMPDV1",
  "domain": "AD",
  "source": "bt-user-agent"
}
```

## Uninstall

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

## Why not inside Docker?

The browser calls `http://127.0.0.1:9876` on **your PC**, not inside a container.
A service in Docker cannot replace that unless every user runs their own stack.
The agent must run on the Windows host; Docker only **triggers** install/start
via `scripts/docker-up.*`.

## Files

| File | Purpose |
|------|---------|
| `bt-user-agent.ps1` | HTTP server (PowerShell) |
| `bt-user-agent.py` | Legacy Python version (optional) |
| `install.ps1` | Delegates to `scripts/ensure-user-agent.ps1` |
| `uninstall.ps1` | Remove agent + shortcut |

## Troubleshooting

* **`docker compose` / `docker-up.ps1` fails on Windows (user-agent / port 9876)**
  * Run **PowerShell as Administrator** once:
    ```powershell
    netsh http add urlacl url=http://+:9876/ user=$env:USERDOMAIN\$env:USERNAME
    ```
  * Then re-run: `.\scripts\ensure-user-agent.ps1` or `.\scripts\docker-up.ps1 up -d --build`
  * Old installs: delete `%LOCALAPPDATA%\bt-user-agent` and run ensure again to get the latest script.
* **Port 9876 in use** — end `powershell` processes running `bt-user-agent.ps1` in Task Manager, or reboot.
* **No username in app header** — rebuild frontend after `ad.js` changes; hard-refresh `Ctrl+Shift+R`.
* **WSL docker-up** — must run `./scripts/docker-up.sh`, not plain `docker compose up`, so Windows agent starts via `powershell.exe`.
