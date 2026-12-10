import os
import shutil
import socket
import ctypes
import time
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import pyperclip
import pyautogui
import uvicorn

pyautogui.PAUSE = 0
pyautogui.FAILSAFE = False

# Složka ve Windows, kam se budou ukládat soubory z iPhonu (Stažené soubory\iLink)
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
        # Otevře na Windows okno Průzkumníka přímo ve složce s přijatými soubory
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

# Nová adresa pro příjem fotek, videí a souborů (AirDrop)
@app.post("/upload")
def upload_file(file: UploadFile = File(...)):
    os.makedirs(UPLOAD_DIR, exist_ok=True)

    # Bezpečně vezme jen název souboru (bez případných cest)
    original_name = os.path.basename(file.filename or "soubor")
    name, ext = os.path.splitext(original_name)

    # Pokud už soubor se stejným jménem existuje, přidá číslo (_1, _2...), aby ho nepřepsal
    file_path = os.path.join(UPLOAD_DIR, original_name)
    counter = 1
    while os.path.exists(file_path):
        file_path = os.path.join(UPLOAD_DIR, f"{name}_{counter}{ext}")
        counter += 1

    # Postupně zapisuje data na disk (zvládne bez problémů i velká videa)
    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    saved_name = os.path.basename(file_path)
    print(f"Přijat soubor z iPhonu: {saved_name}")
    return {"status": "ok", "filename": saved_name}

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