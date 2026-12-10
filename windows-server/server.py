import socket
import ctypes
import time
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import pyperclip
import pyautogui
import uvicorn

pyautogui.PAUSE = 0
pyautogui.FAILSAFE = False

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

# Nová "obálka" pro text, který chceš napsat na PC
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
    # Přidali jsme enter, backspace, space a esc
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

    return {"status": "error", "message": "Neznámý příkaz"}

# Nová adresa pro psaní textu s plnou podporou české diakritiky
@app.post("/type")
def type_text(data: TypeTextData):
    if not data.text:
        return {"status": "ok"}

    # Záloha aktuální schránky (kdyby v ní byl třeba obrázek, try/except zabrání pádu)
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
        # Vrácení původního textu zpět do schránky
        if old_clipboard:
            try:
                pyperclip.copy(old_clipboard)
            except Exception:
                pass

    print(f"Napsáno na PC: {data.text}")
    return {"status": "ok"}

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
    print("=========================================")
    uvicorn.run(app, host="0.0.0.0", port=8000)