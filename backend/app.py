import base64
import hashlib
import io
import json
import math
import os
import secrets
import sqlite3
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
DB_PATH = Path("/tmp/parking.db") if os.getenv("VERCEL") else ROOT / "parking.db"
lock = threading.RLock()
db = sqlite3.connect(DB_PATH, check_same_thread=False)
db.row_factory = sqlite3.Row


def migrate():
    with db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS slots(
            id TEXT PRIMARY KEY, floor TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'available',
            zone TEXT NOT NULL DEFAULT 'Visitor', category TEXT NOT NULL DEFAULT 'Standard'
        );
        CREATE TABLE IF NOT EXISTS visits(
            ticket TEXT PRIMARY KEY, plate TEXT NOT NULL, kind TEXT NOT NULL, slot TEXT,
            entry REAL NOT NULL, exit REAL, fee REAL,
            payment_status TEXT NOT NULL DEFAULT 'pending'
        );
        CREATE TABLE IF NOT EXISTS detections(
            id INTEGER PRIMARY KEY AUTOINCREMENT, created REAL NOT NULL,
            source TEXT NOT NULL, count INTEGER NOT NULL, results TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS reservations(
            id INTEGER PRIMARY KEY AUTOINCREMENT, plate TEXT NOT NULL, slot TEXT,
            zone TEXT, category TEXT, start_time REAL NOT NULL, end_time REAL,
            status TEXT NOT NULL DEFAULT 'confirmed'
        );
        CREATE TABLE IF NOT EXISTS notifications(
            id INTEGER PRIMARY KEY AUTOINCREMENT, created REAL NOT NULL,
            severity TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL,
            acknowledged INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS settings(
            key TEXT PRIMARY KEY, value TEXT NOT NULL
        );
        """)
        cols = {r["name"] for r in db.execute("PRAGMA table_info(slots)")}
        if "zone" not in cols:
            db.execute("ALTER TABLE slots ADD COLUMN zone TEXT NOT NULL DEFAULT 'Visitor'")
        if "category" not in cols:
            db.execute("ALTER TABLE slots ADD COLUMN category TEXT NOT NULL DEFAULT 'Standard'")
        visit_cols = {r["name"] for r in db.execute("PRAGMA table_info(visits)")}
        if "payment_status" not in visit_cols:
            db.execute("ALTER TABLE visits ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'pending'")
    zones = ["Mall Entrance", "Family", "Accessible", "EV Charging", "VIP", "Visitor"]
    with db:
        for floor in ("B1", "B2", "B3"):
            for i in range(1, 51):
                sid = f"{floor}-{i:02}"
                if i <= 8:
                    zone, category = "Mall Entrance", "Standard"
                elif i <= 16:
                    zone, category = "Family", "Family"
                elif i <= 22:
                    zone, category = "Accessible", "Accessible"
                elif i <= 30:
                    zone, category = "EV Charging", "EV"
                elif i <= 38:
                    zone, category = "VIP", "VIP"
                else:
                    zone, category = "Visitor", "Standard"
                db.execute(
                    "INSERT OR IGNORE INTO slots(id,floor,status,zone,category) VALUES(?,?,?,?,?)",
                    (sid, floor, "available", zone, category),
                )
                db.execute("UPDATE slots SET zone=?, category=? WHERE id=?", (zone, category, sid))


migrate()

PASSWORD = os.getenv("ADMIN_PASSWORD")
PASSWORD_HASH = os.getenv("ADMIN_PASSWORD_HASH")
RESET_SECRET = os.getenv("PARKVISION_RESET_SECRET")
tokens = set()
model = None
app = FastAPI(title="ParkVision AI", version="2.0")


def password_ok(password: str) -> bool:
    if PASSWORD_HASH:
        try:
            scheme, salt, digest = PASSWORD_HASH.split("$", 2)
            if scheme != "pbkdf2_sha256":
                return False
            candidate = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 200_000).hex()
            return secrets.compare_digest(candidate, digest)
        except ValueError:
            return False
    return bool(PASSWORD) and secrets.compare_digest(password, PASSWORD)


def admin(x_token: str = Header("")):
    if x_token not in tokens:
        raise HTTPException(status_code=401, detail="Sign in again")


class Login(BaseModel):
    password: str


class PasswordReset(BaseModel):
    reset_secret: str
    new_password: str = Field(min_length=4, max_length=64)


class Entry(BaseModel):
    plate: str = Field(min_length=1, max_length=20)
    kind: str = "car"


class Exit(BaseModel):
    ticket: str
    paid: bool = True


class Reservation(BaseModel):
    plate: str
    category: str = "Standard"
    zone: str = "Visitor"
    start_time: float
    end_time: Optional[float] = None


class Notification(BaseModel):
    severity: str = "info"
    title: str
    message: str


def rows(query, *args):
    with lock:
        return [dict(r) for r in db.execute(query, args).fetchall()]


def today_start():
    now = datetime.now()
    return time.mktime(datetime(now.year, now.month, now.day).timetuple())


def normalized_plate(raw):
    plate = "".join(ch for ch in raw.upper() if ch.isalnum())
    if len(plate) < 4 or len(plate) > 15:
        raise HTTPException(status_code=400, detail="Enter a valid 4-15 character number plate")
    if not any(ch.isdigit() for ch in plate) or not any(ch.isalpha() for ch in plate):
        raise HTTPException(status_code=400, detail="Number plate must contain letters and digits")
    return plate


@app.post("/api/login")
def login(body: Login):
    if not PASSWORD_HASH and not PASSWORD:
        raise HTTPException(status_code=503, detail="Admin password is not configured on the server")
    if not password_ok(body.password):
        raise HTTPException(status_code=401, detail="Wrong password")
    token = secrets.token_hex(24)
    tokens.add(token)
    return {"token": token}


@app.post("/api/password/reset")
def reset_password(body: PasswordReset):
    global PASSWORD, PASSWORD_HASH
    if not RESET_SECRET:
        raise HTTPException(status_code=503, detail="Password reset is not configured on the server")
    if not secrets.compare_digest(body.reset_secret, RESET_SECRET):
        raise HTTPException(status_code=401, detail="Invalid reset secret")
    PASSWORD = body.new_password
    PASSWORD_HASH = None
    tokens.clear()
    return {"ok": True}


@app.get("/api/state", dependencies=[Depends(admin)])
def state():
    with lock:
        slots = [dict(r) for r in db.execute("""
            SELECT s.*, v.plate, v.ticket, v.kind, v.entry
            FROM slots s
            LEFT JOIN visits v ON v.slot=s.id AND v.exit IS NULL
            ORDER BY s.id
        """)]
        today = today_start()
        entries = db.execute("SELECT COUNT(*) FROM visits WHERE entry>=?", (today,)).fetchone()[0]
        exits = db.execute("SELECT COUNT(*) FROM visits WHERE exit>=?", (today,)).fetchone()[0]
        revenue = db.execute("SELECT COALESCE(SUM(fee),0) FROM visits WHERE exit>=?", (today,)).fetchone()[0]
        inside = db.execute("SELECT COUNT(*) FROM visits WHERE exit IS NULL").fetchone()[0]
        recent = [dict(r) for r in db.execute(
            "SELECT * FROM visits ORDER BY COALESCE(exit,entry) DESC LIMIT 12"
        )]
    counts = {status: sum(s["status"] == status for s in slots) for status in ("available", "occupied", "reserved", "disabled")}
    floors = {}
    for floor in ("B1", "B2", "B3"):
        floor_slots = [s for s in slots if s["floor"] == floor]
        floors[floor] = {
            "total": len(floor_slots),
            "available": sum(s["status"] == "available" for s in floor_slots),
            "occupied": sum(s["status"] == "occupied" for s in floor_slots),
            "reserved": sum(s["status"] == "reserved" for s in floor_slots),
            "disabled": sum(s["status"] == "disabled" for s in floor_slots),
        }
    zones = {}
    for zone in sorted({s["zone"] for s in slots}):
        zone_slots = [s for s in slots if s["zone"] == zone]
        zones[zone] = {
            "total": len(zone_slots),
            "available": sum(s["status"] == "available" for s in zone_slots),
            "occupied": sum(s["status"] == "occupied" for s in zone_slots),
        }
    return {
        "slots": slots,
        "counts": counts,
        "entries": entries,
        "exits": exits,
        "revenue": revenue,
        "inside": inside,
        "floors": floors,
        "zones": zones,
        "recent": recent,
    }


@app.post("/api/entry", dependencies=[Depends(admin)])
def entry(body: Entry):
    plate = normalized_plate(body.plate)
    kinds = {"car": "car", "motorcycle": "motorcycle", "motorbike": "motorcycle",
             "bus": "bus", "truck": "truck"}
    kind = kinds.get(body.kind.lower())
    if not kind:
        raise HTTPException(status_code=400, detail="Vehicle type must be car, motorcycle, bus or truck")
    with lock:
        if db.execute("SELECT 1 FROM visits WHERE plate=? AND exit IS NULL", (plate,)).fetchone():
            raise HTTPException(status_code=409, detail="This vehicle is already inside")
        free = db.execute(
            "SELECT id FROM slots WHERE status='available' ORDER BY CASE category "
            "WHEN 'EV' THEN 2 ELSE 1 END, id LIMIT 1"
        ).fetchone()
        if not free:
            raise HTTPException(status_code=409, detail="Parking is full")
        ticket = "PV-" + secrets.token_hex(4).upper()
        now = time.time()
        try:
            if db.execute("SELECT status FROM slots WHERE id=?", (free["id"],)).fetchone()[0] != "available":
                raise HTTPException(status_code=409, detail="Slot allocation conflict")
            db.execute(
                "INSERT INTO visits(ticket,plate,kind,slot,entry,exit,fee,payment_status) "
                "VALUES(?,?,?,?,?,NULL,NULL,'pending')",
                (ticket, plate, kind, free["id"], now),
            )
            db.execute("UPDATE slots SET status='occupied' WHERE id=?", (free["id"],))
            db.commit()
        except Exception:
            db.rollback()
            raise
    return {"ticket": ticket, "slot": free["id"], "plate": plate, "floor": free["id"].split("-")[0]}


@app.post("/api/exit", dependencies=[Depends(admin)])
def leave(body: Exit):
    ticket = body.ticket.strip().upper()
    rates = {"car": 40, "motorcycle": 20, "bus": 100, "truck": 100}
    with lock:
        visit = db.execute("SELECT * FROM visits WHERE ticket=? AND exit IS NULL", (ticket,)).fetchone()
        if not visit:
            raise HTTPException(status_code=404, detail="No open ticket with that number")
        now = time.time()
        fee = rates.get(visit["kind"], 40) * max(1, math.ceil((now - visit["entry"]) / 3600))
        try:
            db.execute(
                "UPDATE visits SET exit=?, fee=?, payment_status=? WHERE ticket=?",
                (now, fee, "paid" if body.paid else "pending", ticket),
            )
            db.execute("UPDATE slots SET status='available' WHERE id=?", (visit["slot"],))
            db.commit()
        except Exception:
            db.rollback()
            raise
    return {
        "ticket": ticket, "plate": visit["plate"], "slot": visit["slot"],
        "fee": fee, "duration_minutes": round((now - visit["entry"]) / 60),
        "paid": body.paid,
    }


@app.post("/api/slot/{sid}/{status}", dependencies=[Depends(admin)])
def set_slot(sid: str, status: str):
    if status not in ("available", "reserved", "disabled"):
        raise HTTPException(status_code=400, detail="Bad status")
    with lock:
        row = db.execute("SELECT status FROM slots WHERE id=?", (sid,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Slot not found")
        if row["status"] == "occupied":
            raise HTTPException(status_code=409, detail="Occupied slot cannot be changed")
        db.execute("UPDATE slots SET status=? WHERE id=?", (status, sid))
        db.commit()
    return {"ok": True, "slot": sid, "status": status}


class EntryRequest(BaseModel):
    plate: str
    kind: str = "car"
    category: str = "Standard"
    floor: Optional[str] = None


@app.post("/api/entry/smart", dependencies=[Depends(admin)])
def smart_entry(body: EntryRequest):
    plate = normalized_plate(body.plate)
    kinds = {"car", "motorcycle", "bus", "truck"}
    if body.kind not in kinds:
        raise HTTPException(400, "Unsupported vehicle type")
    category = body.category if body.category in ("Standard", "Family", "Accessible", "EV", "VIP") else "Standard"
    with lock:
        if db.execute("SELECT 1 FROM visits WHERE plate=? AND exit IS NULL", (plate,)).fetchone():
            raise HTTPException(409, "This vehicle is already inside")
        query = "SELECT id FROM slots WHERE status='available' AND category=?"
        args = [category]
        if body.floor:
            query += " AND floor=?"
            args.append(body.floor)
        query += " ORDER BY floor, id LIMIT 1"
        free = db.execute(query, args).fetchone()
        if not free:
            free = db.execute("SELECT id FROM slots WHERE status='available' ORDER BY floor,id LIMIT 1").fetchone()
        if not free:
            raise HTTPException(409, "Parking is full")
        ticket = "PV-" + secrets.token_hex(4).upper()
        now = time.time()
        try:
            db.execute("INSERT INTO visits(ticket,plate,kind,slot,entry,exit,fee,payment_status) VALUES(?,?,?,?,?,NULL,NULL,'pending')",
                       (ticket, plate, body.kind, free["id"], now))
            db.execute("UPDATE slots SET status='occupied' WHERE id=?", (free["id"],))
            db.commit()
        except Exception:
            db.rollback()
            raise
    return {"ticket": ticket, "slot": free["id"], "plate": plate, "barrier": "open"}


class PlateExit(BaseModel):
    plate: str
    paid: bool = True


@app.post("/api/exit/plate", dependencies=[Depends(admin)])
def leave_by_plate(body: PlateExit):
    plate = normalized_plate(body.plate)
    visit = db.execute("SELECT * FROM visits WHERE plate=? AND exit IS NULL", (plate,)).fetchone()
    if not visit:
        raise HTTPException(404, "No open ticket for that plate")
    return leave(Exit(ticket=visit["ticket"], paid=body.paid))


@app.get("/api/analytics", dependencies=[Depends(admin)])
def analytics():
    today = today_start()
    month = time.mktime(datetime(datetime.now().year, datetime.now().month, 1).timetuple())
    slot_rows = rows("SELECT * FROM slots")
    counts = {status: sum(r["status"] == status for r in slot_rows) for status in ("available", "occupied", "reserved", "disabled")}
    floors = {}
    for floor in ("B1", "B2", "B3"):
        floor_slots = [r for r in slot_rows if r["floor"] == floor]
        floors[floor] = {
            "total": len(floor_slots),
            "occupied": sum(r["status"] == "occupied" for r in floor_slots),
            "available": sum(r["status"] == "available" for r in floor_slots),
            "occupancy": round(sum(r["status"] == "occupied" for r in floor_slots) / len(floor_slots) * 100, 1) if floor_slots else 0,
        }
    categories = {}
    for kind in ("car", "motorcycle", "bus", "truck"):
        categories[kind] = db.execute("SELECT COUNT(*) FROM visits WHERE kind=?", (kind,)).fetchone()[0]
    return {
        "capacity": len(slot_rows),
        "occupancy": counts["occupied"],
        "available": counts["available"],
        "occupancy_pct": round(counts["occupied"] / len(slot_rows) * 100, 1) if slot_rows else 0,
        "entries_today": db.execute("SELECT COUNT(*) FROM visits WHERE entry>=?", (today,)).fetchone()[0],
        "exits_today": db.execute("SELECT COUNT(*) FROM visits WHERE exit>=?", (today,)).fetchone()[0],
        "revenue_today": db.execute("SELECT COALESCE(SUM(fee),0) FROM visits WHERE exit>=?", (today,)).fetchone()[0],
        "revenue_month": db.execute("SELECT COALESCE(SUM(fee),0) FROM visits WHERE exit>=?", (month,)).fetchone()[0],
        "floors": floors,
        "categories": categories,
    }


@app.get("/api/history", dependencies=[Depends(admin)])
def history():
    return {"visits": rows("SELECT * FROM visits ORDER BY entry DESC LIMIT 200")}


@app.get("/api/detections", dependencies=[Depends(admin)])
def detections():
    return {"detections": rows("SELECT * FROM detections ORDER BY created DESC LIMIT 100")}


@app.get("/api/reservations", dependencies=[Depends(admin)])
def reservations():
    return {"reservations": rows("SELECT * FROM reservations ORDER BY start_time DESC")}


@app.post("/api/reservations", dependencies=[Depends(admin)])
def create_reservation(body: Reservation):
    plate = normalized_plate(body.plate)
    with lock:
        slot = db.execute("SELECT id FROM slots WHERE status='available' AND category=? ORDER BY id LIMIT 1",
                          (body.category,)).fetchone()
        if not slot:
            slot = db.execute("SELECT id FROM slots WHERE status='available' ORDER BY id LIMIT 1").fetchone()
        if not slot:
            raise HTTPException(409, "No slot available")
        db.execute("INSERT INTO reservations(plate,slot,zone,category,start_time,end_time,status) VALUES(?,?,?,?,?,?, 'confirmed')",
                   (plate, slot["id"], body.zone, body.category, body.start_time, body.end_time))
        db.execute("UPDATE slots SET status='reserved' WHERE id=?", (slot["id"],))
    return {"ok": True, "slot": slot["id"]}


@app.get("/api/notifications", dependencies=[Depends(admin)])
def notifications():
    return {"notifications": rows("SELECT * FROM notifications ORDER BY created DESC")}


@app.post("/api/notifications", dependencies=[Depends(admin)])
def create_notification(body: Notification):
    with lock:
        db.execute("INSERT INTO notifications(created,severity,title,message) VALUES(?,?,?,?)",
                   (time.time(), body.severity, body.title, body.message))
    return {"ok": True}


@app.post("/api/notifications/{notification_id}/acknowledge", dependencies=[Depends(admin)])
def acknowledge_notification(notification_id: int):
    with lock:
        db.execute("UPDATE notifications SET acknowledged=1 WHERE id=?", (notification_id,))
    return {"ok": True}

@app.post("/api/detect", dependencies=[Depends(admin)])
async def detect(file: UploadFile):
    global model
    filename = (file.filename or "").lower()
    allowed_extensions = (".jpg", ".jpeg", ".png")
    allowed_content_types = {"image/jpeg", "image/pjpeg", "image/png"}
    if not filename.endswith(allowed_extensions):
        raise HTTPException(status_code=400, detail="Unsupported format. Upload a JPG, JPEG or PNG image.")
    if file.content_type not in allowed_content_types:
        raise HTTPException(status_code=400, detail="Unsupported file type. Upload a JPG, JPEG or PNG image.")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded image is empty.")
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="The image exceeds the 10 MB limit.")
    from PIL import Image, UnidentifiedImageError
    try:
        source = Image.open(io.BytesIO(data))
        source.verify()
    except UnidentifiedImageError:
        raise HTTPException(status_code=400, detail="Corrupted or unsupported image. Please upload a valid JPG or PNG.")
    except (OSError, SyntaxError):
        raise HTTPException(status_code=400, detail="The image is corrupted and cannot be read.")
    try:
        source = Image.open(io.BytesIO(data))
        actual_format = (source.format or "").upper()
        if actual_format not in {"JPEG", "PNG"}:
            raise HTTPException(status_code=400, detail="Unsupported image content. Only JPG/JPEG and PNG are accepted.")
        source.load()
        if source.mode == "RGBA":
            rgb = Image.new("RGB", source.size, (255, 255, 255))
            rgb.paste(source, mask=source.getchannel("A"))
        elif source.mode == "RGB":
            rgb = source.copy()
        elif source.mode in {"L", "LA", "P"}:
            rgb = source.convert("RGB")
        else:
            rgb = source.convert("RGB")
    except HTTPException:
        raise
    except (OSError, SyntaxError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"The image is corrupted and cannot be processed: {exc}")
    try:
        from ultralytics import YOLO
        model = model or YOLO(os.getenv("YOLO_MODEL", "yolov8n.pt"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"AI model unavailable: {exc}")
    try:
        result = model(rgb, classes=[2, 3, 5, 7], verbose=False)[0]
        out = io.BytesIO()
        Image.fromarray(result.plot()).save(out, "JPEG")
        names = result.names
        found = [{"kind": names[int(box.cls)], "confidence": round(float(box.conf), 3)}
                 for box in result.boxes]
        with lock:
            db.execute("INSERT INTO detections(created,source,count,results) VALUES(?,?,?,?)",
                       (time.time(), "Uploaded image", len(found), json.dumps(found)))
        return {
            "image": "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode(),
            "found": found,
            "count": len(found),
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Detection failed: {exc}")


ocr_reader = None


@app.post("/api/ocr/plate", dependencies=[Depends(admin)])
async def read_plate(file: UploadFile):
    global ocr_reader
    if not file.filename or not file.filename.lower().endswith((".jpg", ".jpeg", ".png")):
        raise HTTPException(status_code=400, detail="Upload a JPG or PNG plate image.")
    data = await file.read()
    if not data or len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Plate image is empty or exceeds 10 MB.")
    try:
        from PIL import Image
        source = Image.open(io.BytesIO(data)).convert("RGB")
        source.load()
    except Exception:
        raise HTTPException(status_code=400, detail="The plate image is corrupted or unsupported.")
    try:
        import easyocr
        import numpy as np
        ocr_reader = ocr_reader or easyocr.Reader(["en"], gpu=False, verbose=False)
        results = ocr_reader.readtext(np.asarray(source))
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"OCR engine unavailable: {exc}")
    candidates = []
    for bbox, text, confidence in results:
        normalized = "".join(ch for ch in text.upper() if ch.isalnum())
        # Common OCR character substitutions for plate positions.
        chars = list(normalized)
        digit_positions = {2, 3, 6, 7, 8, 9}
        digit_map = {"O": "0", "Q": "0", "D": "0", "I": "1", "L": "1",
                     "Z": "2", "S": "5", "B": "8", "G": "6"}
        if len(chars) == 10:
            for index in digit_positions:
                if index < len(chars):
                    chars[index] = digit_map.get(chars[index], chars[index])
            normalized = "".join(chars)
        if 4 <= len(normalized) <= 15 and any(ch.isdigit() for ch in normalized):
            candidates.append({"text": normalized, "confidence": round(float(confidence), 3)})
    candidates.sort(key=lambda item: item["confidence"], reverse=True)
    return {"candidates": candidates, "plate": candidates[0]["text"] if candidates else "", "engine": "EasyOCR"}


@app.get("/api/settings", dependencies=[Depends(admin)])
def get_settings():
    values = {r["key"]: r["value"] for r in rows("SELECT * FROM settings")}
    return {"settings": values}


@app.post("/api/settings", dependencies=[Depends(admin)])
def save_settings(body: dict):
    with lock:
        for key, value in body.items():
            db.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                       (str(key)[:50], str(value)))
    return {"ok": True}


@app.get("/api/ev", dependencies=[Depends(admin)])
def ev_status():
    ev_slots = rows("SELECT * FROM slots WHERE category='EV' ORDER BY id")
    return {
        "slots": ev_slots,
        "available": sum(s["status"] == "available" for s in ev_slots),
        "occupied": sum(s["status"] == "occupied" for s in ev_slots),
    }


frontend = ROOT.parent / "frontend"
app.mount("/", StaticFiles(directory=str(frontend), html=True), name="frontend")
