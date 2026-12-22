# ParkVision AI

ParkVision AI is a FastAPI + SQLite mall parking operations application with a 150-slot Three.js underground environment, 15-section admin dashboard, entry/exit billing, reservations, notifications and optional YOLO vehicle-image detection.

## Windows PowerShell installation

Requirements: Python 3.10+ and internet access for npm-free CDN-loaded Three.js/fonts.

```powershell
cd C:\path\to\parkvision-ai\parkvision
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
$env:ADMIN_PASSWORD="<choose-a-private-admin-password>"
python -m uvicorn app:app --app-dir backend --host 127.0.0.1 --port 8001
```

Open http://127.0.0.1:8001.

Set `ADMIN_PASSWORD` before startup. For PBKDF2 password hash authentication, set `ADMIN_PASSWORD_HASH` to `pbkdf2_sha256$<salt>$<200000-iteration hex digest>` instead; do not commit the password or hash.

Password reset: set `PARKVISION_RESET_SECRET` before startup to enable the login-page “Forgot password?” flow. The reset secret is server-side only and should not be placed in frontend code or committed to source control. A reset is demonstration/local recovery only; production deployments should use an authenticated identity provider and audited recovery process.

```powershell
$env:PARKVISION_RESET_SECRET="<your-private-reset-secret>"
python -m uvicorn app:app --app-dir backend --host 127.0.0.1 --port 8001
```

Four-digit PINs are weak credentials. If used for an exhibition/demo, set a new PIN of at least 4 characters and keep the reset secret private.

Optional AI setup:

```powershell
python -m pip install -r backend\requirements-ai.txt
python -m pip install pillow
```

Ultralytics may download `yolov8n.pt` on first use unless a local model is selected with `YOLO_MODEL`. Restart the server after installing AI packages.
EasyOCR is optional plate-OCR support; model files may download on first OCR use. OCR suggestions are not accepted automatically: the admin must confirm or manually correct the plate in the entry form.

## Features

- 150 unique slots across B1, B2 and B3 (50 per floor)
- Interactive procedural underground Three.js scene, floor switching and slot selection
- 15-section admin navigation for overview, 3D parking, operations, AI/CCTV, zones, EV, reservations, reports and settings
- Available, occupied, reserved and disabled synchronization
- Slot, zone and category management
- Vehicle entry with allocation and duplicate prevention
- Exit lookup, duration/billing, payment confirmation and printable receipt
- Dashboard totals, floor occupancy, zone availability and recent activity
- Optional YOLO image detection for car, motorcycle, bus and truck classes
- Optional EasyOCR plate-text suggestions with required admin manual correction
- No GLB/GLTF vehicle assets were present in the project; the 3D scene uses procedural Three.js shapes
- SQLite migration for existing installations

## API

Protected routes use `x-token` returned by `POST /api/login`.

- `POST /api/login`
- `GET /api/state`
- `POST /api/entry`
- `POST /api/exit`
- `POST /api/slot/{slot_id}/{available|reserved|disabled}`
- `POST /api/detect`
- `POST /api/entry/smart`
- `POST /api/exit/plate`
- `GET /api/analytics`
- `GET /api/history`
- `GET /api/reservations`
- `POST /api/reservations`
- `GET /api/ev`
- `GET /api/notifications`
- `POST /api/notifications`
- `GET /api/detections`

Detection is an upload-based image analysis feature, not live CCTV monitoring.

## Asset guide

See [ASSET_GUIDE.md](ASSET_GUIDE.md). The app's 3D scene is procedural and all required core UI works without optional assets.
