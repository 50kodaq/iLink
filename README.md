# iLink

Propojení iPhonu (iOS) a počítače s Windows přes domácí síť.

## Aktuální funkce (v0.2)
- Oboustranná sdílená schránka (PC ➔ iPhone a iPhone ➔ PC)
- Dálkové ovládání médií a hlasitosti Windows
- Rychlé zamčení počítače
- Bezdrátový touchpad přes WebSocket (kurzor, klepnutí, levé/pravé tlačítko)
- Automatické ukládání IP adresy PC

## Spuštění Windows serveru
```bash
python -m pip install -r windows-server/requirements.txt
python windows-server/server.py

## Spuštění Windows serveru
cd ios-app
npm install
npx expo start

*K čemu slouží:* Tohle je „titulní stránka“ tvého projektu, kterou lidé uvidí, když otevřou tvůj GitHub.