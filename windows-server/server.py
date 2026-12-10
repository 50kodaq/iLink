import io
import os
import shutil
import socket
import ctypes
import time
import asyncio
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, HTMLResponse
from pydantic import BaseModel
import pyperclip
import pyautogui
import mss
from PIL import Image
import uvicorn

pyautogui.PAUSE = 0
pyautogui.FAILSAFE = False

UPLOAD_DIR = os.path.join(os.path.expanduser("~"), "Downloads", "iLink")
os.makedirs(UPLOAD_DIR, exist_ok=True)

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

class ClipboardData(BaseModel):
    text: str

class ControlCommand(BaseModel):
    action: str

class TypeTextData(BaseModel):
    text: str

def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip

def capture_screen_jpeg(quality: int = 55) -> bytes:
    """Vyfotí hlavní monitor, zmenší ho na HD rozlišení a převede na JPEG."""
    with mss.mss() as sct:
        # monitors[1] je hlavní monitor (monitors[0] jsou všechny monitory dohromady)
        monitor = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
        raw = sct.grab(monitor)
        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        img.thumbnail((1280, 720))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality)
        return buf.getvalue()

@app.get("/")
def status():
    return {"status": "Windows server běží!"}

@app.get("/clipboard")
def get_clipboard():
    text = pyperclip.paste()
    return {"text": text}

@app.post("/clipboard")
def set_clipboard(data: ClipboardData):
    pyperclip.copy(data.text)
    print(f"Přijato z iPhonu: {data.text}")
    return {"status": "ok", "copied": data.text}

@app.post("/control")
def control_pc(cmd: ControlCommand):
    allowed_keys = [
        "volumeup",
        "volumedown",
        "volumemute",
        "playpause",
        "nexttrack",
        "prevtrack",
        "enter",
        "backspace",
        "space",
        "esc",
    ]

    if cmd.action in allowed_keys:
        pyautogui.press(cmd.action)
        print(f"Provedena akce: {cmd.action}")
        return {"status": "ok", "action": cmd.action}

    elif cmd.action == "lock":
        ctypes.windll.user32.LockWorkStation()
        print("Počítač byl zamčen.")
        return {"status": "ok", "action": "lock"}

    elif cmd.action == "open_uploads":
        os.makedirs(UPLOAD_DIR, exist_ok=True)
        os.startfile(UPLOAD_DIR)
        print(f"Otevřena složka: {UPLOAD_DIR}")
        return {"status": "ok", "action": "open_uploads"}

    return {"status": "error", "message": "Neznámý příkaz"}

@app.post("/type")
def type_text(data: TypeTextData):
    if not data.text:
        return {"status": "ok"}

    try:
        old_clipboard = pyperclip.paste()
    except Exception:
        old_clipboard = ""

    try:
        pyperclip.copy(data.text)
        time.sleep(0.05)
        pyautogui.hotkey("ctrl", "v")
        time.sleep(0.05)
    finally:
        if old_clipboard:
            try:
                pyperclip.copy(old_clipboard)
            except Exception:
                pass

    print(f"Napsáno na PC: {data.text}")
    return {"status": "ok"}

@app.post("/upload")
def upload_file(file: UploadFile = File(...)):
    os.makedirs(UPLOAD_DIR, exist_ok=True)

    original_name = os.path.basename(file.filename or "soubor")
    name, ext = os.path.splitext(original_name)

    file_path = os.path.join(UPLOAD_DIR, original_name)
    counter = 1
    while os.path.exists(file_path):
        file_path = os.path.join(UPLOAD_DIR, f"{name}_{counter}{ext}")
        counter += 1

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    saved_name = os.path.basename(file_path)
    print(f"Přijat soubor z iPhonu: {saved_name}")
    return {"status": "ok", "filename": saved_name}

# Živý obrazový proud monitoru (MJPEG stream)
@app.get("/screen/stream")
async def screen_stream(request: Request):
    async def frame_generator():
        print("Přenos obrazovky spuštěn.")
        try:
            while True:
                if await request.is_disconnected():
                    break
                frame = await asyncio.to_thread(capture_screen_jpeg)
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + frame + b"\r\n"
                )
                await asyncio.sleep(0.08)
        except asyncio.CancelledError:
            pass
        finally:
            print("Přenos obrazovky ukončen.")

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )

# Jednoduchá stránka, která obrazovku vycentruje a dovolí přiblížení prsty
@app.get("/screen/view", response_class=HTMLResponse)
def screen_view():
    return """
    <!DOCTYPE html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes" />
        <style>
          html, body {
            margin: 0;
            padding: 0;
            width: 100%;
            height: 100%;
            background-color: #000000;
            display: flex;
            justify-content: center;
            align-items: center;
          }
          img {
            width: 100%;
            height: 100%;
            object-fit: contain;
          }
        </style>
      </head>
      <body>
        <img src="/screen/stream" alt="Obrazovka PC" />
      </body>
    </html>
    """

@app.websocket("/ws/mouse")
async def mouse_websocket(websocket: WebSocket):
    await websocket.accept()
    print("Touchpad připojen!")
    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "move":
                dx = int(round(data.get("dx", 0)))
                dy = int(round(data.get("dy", 0)))
                if dx != 0 or dy != 0:
                    pyautogui.moveRel(dx, dy)

            elif msg_type == "click":
                button = data.get("button", "left")
                if button in ["left", "right"]:
                    pyautogui.click(button=button)
    except (WebSocketDisconnect, Exception):
        print("Touchpad odpojen.")

if __name__ == "__main__":
    ip = get_local_ip()
    print("=========================================")
    print("Windows server běží!")
    print(f"IP adresa PC: {ip}")
    print(f"Přijaté soubory: {UPLOAD_DIR}")
    print("=========================================")
    uvicorn.run(app, host="0.0.0.0", port=8000)