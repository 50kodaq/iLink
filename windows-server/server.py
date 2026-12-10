import io
import os
import shutil
import socket
import ctypes
import time
import asyncio
import threading
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
import pyperclip
import pyautogui
import mss
from PIL import Image, ImageDraw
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

# Rychlé vlákno na pozadí: otevře monitor jen JEDNOU a neustále připravuje nejnovější snímek
def screen_capture_worker(stop_event: threading.Event, state: dict, mode: str):
    max_width = 960 if mode == "fast" else 1440
    jpeg_quality = 45 if mode == "fast" else 65
    resample = getattr(Image, "Resampling", Image).BILINEAR

    with mss.mss() as sct:
        monitor = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
        mon_left = monitor["left"]
        mon_top = monitor["top"]

        while not stop_event.is_set():
            t0 = time.perf_counter()
            try:
                raw = sct.grab(monitor)
                img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")

                if raw.width > max_width:
                    scale = max_width / raw.width
                    new_size = (max_width, int(raw.height * scale))
                    img = img.resize(new_size, resample)
                else:
                    scale = 1.0

                # Dokreslí kurzor myši, aby byl na mobilu jasně vidět
                mx, my = pyautogui.position()
                cx = int((mx - mon_left) * scale)
                cy = int((my - mon_top) * scale)
                if 0 <= cx < img.width and 0 <= cy < img.height:
                    draw = ImageDraw.Draw(img)
                    r = 5
                    draw.ellipse(
                        (cx - r, cy - r, cx + r, cy + r),
                        fill="white",
                        outline="black",
                        width=2,
                    )

                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=jpeg_quality, subsampling=2)
                state["frame"] = buf.getvalue()
                state["seq"] += 1
            except Exception:
                time.sleep(0.05)

            # Cíl cca 35 FPS, aby byl přenos plynulý, ale nepřetěžoval procesor
            elapsed = time.perf_counter() - t0
            sleep_time = 0.028 - elapsed
            if sleep_time > 0:
                time.sleep(sleep_time)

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

# Rychlý WebSocket přenos obrazovky bez hromadění zpoždění
@app.websocket("/ws/screen")
async def screen_websocket(websocket: WebSocket, mode: str = "fast"):
    await websocket.accept()
    safe_mode = "hd" if mode == "hd" else "fast"
    print(f"Přenos obrazovky spuštěn (režim: {safe_mode}).")

    stop_event = threading.Event()
    state = {"frame": None, "seq": 0}
    worker = threading.Thread(
        target=screen_capture_worker,
        args=(stop_event, state, safe_mode),
        daemon=True,
    )
    worker.start()

    last_sent_seq = 0
    try:
        while True:
            # Počkáme, až si iPhone řekne o další snímek (žádná fronta starých snímků)
            await websocket.receive_text()

            while (state["seq"] == last_sent_seq or state["frame"] is None) and worker.is_alive():
                await asyncio.sleep(0.004)

            if not worker.is_alive():
                break

            frame_bytes = state["frame"]
            last_sent_seq = state["seq"]
            await websocket.send_bytes(frame_bytes)
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        stop_event.set()
        worker.join(timeout=1.0)
        print("Přenos obrazovky ukončen.")

# Přehrávač obrazovky na HTML5 Canvas s živým ukazatelem FPS
@app.get("/screen/view", response_class=HTMLResponse)
def screen_view(mode: str = "fast"):
    safe_mode = "hd" if mode == "hd" else "fast"
    html = """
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
            background: #000000;
            display: flex;
            justify-content: center;
            align-items: center;
          }
          canvas {
            width: 100%;
            height: 100%;
            object-fit: contain;
            display: block;
          }
          #fps {
            position: fixed;
            top: 10px;
            left: 12px;
            background: rgba(0, 0, 0, 0.55);
            color: #30d158;
            font-family: -apple-system, sans-serif;
            font-size: 12px;
            font-weight: 600;
            padding: 4px 8px;
            border-radius: 6px;
            pointer-events: none;
          }
        </style>
      </head>
      <body>
        <canvas id="screen"></canvas>
        <div id="fps">Připojuji...</div>
        <script>
          const canvas = document.getElementById('screen');
          const ctx = canvas.getContext('2d');
          const fpsEl = document.getElementById('fps');
          const mode = "__MODE__";
          const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
          const ws = new WebSocket(`${wsProtocol}//${location.host}/ws/screen?mode=${mode}`);
          ws.binaryType = 'blob';

          let frameCount = 0;
          let lastFpsTime = performance.now();

          function updateFps() {
            frameCount++;
            const now = performance.now();
            if (now - lastFpsTime >= 1000) {
              const fps = Math.round((frameCount * 1000) / (now - lastFpsTime));
              fpsEl.textContent = fps + ' FPS';
              frameCount = 0;
              lastFpsTime = now;
            }
          }

          function requestNext() {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send('next');
            }
          }

          function drawWithImage(blob) {
            const url = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
              if (canvas.width !== img.width || canvas.height !== img.height) {
                canvas.width = img.width;
                canvas.height = img.height;
              }
              ctx.drawImage(img, 0, 0);
              URL.revokeObjectURL(url);
              updateFps();
              requestNext();
            };
            img.onerror = () => {
              URL.revokeObjectURL(url);
              requestNext();
            };
            img.src = url;
          }

          ws.onopen = () => {
            fpsEl.textContent = 'Načítám...';
            requestNext();
          };

          ws.onmessage = (event) => {
            if (typeof createImageBitmap === 'function') {
              createImageBitmap(event.data)
                .then((bitmap) => {
                  if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
                    canvas.width = bitmap.width;
                    canvas.height = bitmap.height;
                  }
                  ctx.drawImage(bitmap, 0, 0);
                  bitmap.close();
                  updateFps();
                  requestNext();
                })
                .catch(() => drawWithImage(event.data));
            } else {
              drawWithImage(event.data);
            }
          };

          ws.onerror = () => {
            fpsEl.textContent = 'Chyba spojení';
          };

          ws.onclose = () => {
            fpsEl.textContent = 'Odpojeno';
          };
        </script>
      </body>
    </html>
    """
    return html.replace("__MODE__", safe_mode)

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