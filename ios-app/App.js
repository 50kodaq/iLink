import React, { useState, useRef, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  PanResponder,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';

export default function App() {
  const [activeTab, setActiveTab] = useState('control'); // 'control' nebo 'touchpad'
  const [pcIp, setPcIp] = useState('');
  const [status, setStatus] = useState('Zadej IP adresu svého PC');
  const [lastText, setLastText] = useState('');
  const [wsConnected, setWsConnected] = useState(false);

  // Při spuštění aplikace načte naposledy uloženou IP adresu
  useEffect(() => {
    AsyncStorage.getItem('pc_ip')
      .then((savedIp) => {
        if (savedIp) {
          setPcIp(savedIp);
          setStatus(`Načtena uložená IP: ${savedIp}`);
        }
      })
      .catch(() => {});
  }, []);

  // Při psaní do políčka novou IP adresu rovnou uloží do paměti iPhonu
  const handleIpChange = (text) => {
    setPcIp(text);
    AsyncStorage.setItem('pc_ip', text).catch(() => {});
  };

  // Reference pro otevřené WebSocket spojení a sledování prstu
  const wsRef = useRef(null);
  const lastPos = useRef({ x: 0, y: 0 });
  const hasMoved = useRef(false);

  // Automaticky připojí/odpojí WebSocket při přepnutí na záložku Touchpad
  useEffect(() => {
    if (activeTab !== 'touchpad') {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    const cleanIp = pcIp.trim();
    if (!cleanIp) {
      setStatus('Nejdřív napiš IP adresu PC na záložce Ovládání.');
      return;
    }

    const ws = new WebSocket(`ws://${cleanIp}:8000/ws/mouse`);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      setStatus('Touchpad připojen k PC!');
    };

    ws.onerror = () => {
      setWsConnected(false);
      setStatus('Chyba touchpadu. Běží aktualizovaný Windows server?');
    };

    ws.onclose = () => {
      setWsConnected(false);
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [activeTab, pcIp]);

  // Pomocná funkce pro odeslání kliknutí myší
  const sendMouseClick = (button) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'click', button }));
    }
  };

  // Ovladač dotykové plochy (sleduje tažení prstem i krátké klepnutí)
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        lastPos.current = { x: 0, y: 0 };
        hasMoved.current = false;
      },
      onPanResponderMove: (evt, gestureState) => {
        const deltaX = gestureState.dx - lastPos.current.x;
        const deltaY = gestureState.dy - lastPos.current.y;
        lastPos.current = { x: gestureState.dx, y: gestureState.dy };

        if (Math.abs(gestureState.dx) > 5 || Math.abs(gestureState.dy) > 5) {
          hasMoved.current = true;
        }

        // Citlivost touchpadu (1.8 = o něco rychlejší pohyb kurzoru)
        const moveX = Math.round(deltaX * 1.8);
        const moveY = Math.round(deltaY * 1.8);

        if (
          (moveX !== 0 || moveY !== 0) &&
          wsRef.current &&
          wsRef.current.readyState === WebSocket.OPEN
        ) {
          wsRef.current.send(
            JSON.stringify({ type: 'move', dx: moveX, dy: moveY })
          );
        }
      },
      onPanResponderRelease: () => {
        // Pokud jsi prstem nehýbal, bere se to jako levé kliknutí
        if (
          !hasMoved.current &&
          wsRef.current &&
          wsRef.current.readyState === WebSocket.OPEN
        ) {
          wsRef.current.send(
            JSON.stringify({ type: 'click', button: 'left' })
          );
        }
      },
    })
  ).current;

  const getFromPc = async () => {
    const cleanIp = pcIp.trim();
    if (!cleanIp) {
      setStatus('Nejdřív napiš IP adresu PC.');
      return;
    }

    try {
      setStatus('Stahuji z PC...');
      const response = await fetch(`http://${cleanIp}:8000/clipboard`);
      const data = await response.json();

      await Clipboard.setStringAsync(data.text || '');
      setLastText(data.text || '(schránka na PC je prázdná)');
      setStatus('Zkopírováno z PC do iPhonu!');
    } catch (error) {
      setStatus('Chyba spojení. Běží Windows server a sedí IP?');
    }
  };

  const sendToPc = async () => {
    const cleanIp = pcIp.trim();
    if (!cleanIp) {
      setStatus('Nejdřív napiš IP adresu PC.');
      return;
    }

    try {
      const text = await Clipboard.getStringAsync();
      if (!text) {
        setStatus('Schránka v iPhonu je prázdná.');
        return;
      }

      setStatus('Posílám na PC...');
      const response = await fetch(`http://${cleanIp}:8000/clipboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text }),
      });

      if (response.ok) {
        setLastText(text);
        setStatus('Odesláno do schránky Windows!');
      } else {
        setStatus('PC odmítlo data.');
      }
    } catch (error) {
      setStatus('Chyba spojení. Běží Windows server a sedí IP?');
    }
  };

  const sendCommand = async (action, label) => {
    const cleanIp = pcIp.trim();
    if (!cleanIp) {
      setStatus('Nejdřív napiš IP adresu PC.');
      return;
    }

    try {
      const response = await fetch(`http://${cleanIp}:8000/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: action }),
      });

      if (response.ok) {
        setStatus(`Provedeno: ${label}`);
      } else {
        setStatus('PC odmítlo příkaz.');
      }
    } catch (error) {
      setStatus('Chyba spojení. Restartoval jsi Windows server?');
    }
  };

  return (
    <View style={styles.root}>
      {/* Horní hlavička a přepínač záložek */}
      <View style={styles.header}>
        <Text style={styles.title}>iLink</Text>
        <View style={styles.tabBar}>
          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'control' && styles.tabActive]}
            onPress={() => setActiveTab('control')}
          >
            <Text style={styles.tabText}>Ovládání</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'touchpad' && styles.tabActive]}
            onPress={() => setActiveTab('touchpad')}
          >
            <Text style={styles.tabText}>Touchpad</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ZÁLOŽKA 1: Schránka a ovládání */}
      {activeTab === 'control' ? (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <Text style={styles.label}>IP adresa tvého PC:</Text>
          <TextInput
            style={styles.input}
            placeholder="např. 192.168.1.25"
            placeholderTextColor="#666"
            value={pcIp}
            onChangeText={handleIpChange}
            keyboardType="numbers-and-punctuation"
          />

          <Text style={styles.sectionTitle}>Sdílená schránka</Text>
          <View style={styles.row}>
            <TouchableOpacity style={styles.buttonPrimary} onPress={getFromPc}>
              <Text style={styles.buttonText}>PC ➔ iPhone</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.buttonSecondary} onPress={sendToPc}>
              <Text style={styles.buttonText}>iPhone ➔ PC</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.sectionTitle}>Ovládání PC</Text>
          <View style={styles.row}>
            <TouchableOpacity
              style={styles.buttonControl}
              onPress={() => sendCommand('prevtrack', 'Předchozí skladba')}
            >
              <Text style={styles.controlText}>⏮</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.buttonControl}
              onPress={() => sendCommand('playpause', 'Přehrát / Pozastavit')}
            >
              <Text style={styles.controlText}>⏯</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.buttonControl}
              onPress={() => sendCommand('nexttrack', 'Další skladba')}
            >
              <Text style={styles.controlText}>⏭</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.row}>
            <TouchableOpacity
              style={styles.buttonControl}
              onPress={() => sendCommand('volumedown', 'Hlasitost -')}
            >
              <Text style={styles.controlText}>🔉 -</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.buttonControl}
              onPress={() => sendCommand('volumemute', 'Ztlumit')}
            >
              <Text style={styles.controlText}>🔇</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.buttonControl}
              onPress={() => sendCommand('volumeup', 'Hlasitost +')}
            >
              <Text style={styles.controlText}>🔊 +</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.buttonDanger}
            onPress={() => sendCommand('lock', 'Zamknout PC')}
          >
            <Text style={styles.buttonText}>🔒 Zamknout PC</Text>
          </TouchableOpacity>

          <View style={styles.statusBox}>
            <Text style={styles.statusTitle}>Stav:</Text>
            <Text style={styles.statusText}>{status}</Text>
            {lastText ? (
              <>
                <Text style={styles.previewTitle}>Poslední text ze schránky:</Text>
                <Text style={styles.previewText} numberOfLines={3}>
                  {lastText}
                </Text>
              </>
            ) : null}
          </View>
        </ScrollView>
      ) : (
        /* ZÁLOŽKA 2: Bezdrátový Touchpad */
        <View style={styles.touchpadContainer}>
          <View style={styles.connectionRow}>
            <View
              style={[
                styles.dot,
                { backgroundColor: wsConnected ? '#30d158' : '#ff453a' },
              ]}
            />
            <Text style={styles.connectionText}>
              {wsConnected ? 'Připojeno – pohybuj prstem po ploše' : status}
            </Text>
          </View>

          {/* Samotná dotyková plocha */}
          <View style={styles.touchpadArea} {...panResponder.panHandlers}>
            <Text style={styles.touchpadHint}>Touchpad</Text>
            <Text style={styles.touchpadSubhint}>
              Tažením posouváš kurzor • Klepnutím klikneš
            </Text>
          </View>

          {/* Levé a pravé tlačítko myši */}
          <View style={styles.mouseButtonsRow}>
            <TouchableOpacity
              style={styles.mouseButton}
              onPress={() => sendMouseClick('left')}
            >
              <Text style={styles.buttonText}>Levé tlačítko</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.mouseButton}
              onPress={() => sendMouseClick('right')}
            >
              <Text style={styles.buttonText}>Pravé tlačítko</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#121212',
    paddingTop: 58,
  },
  header: {
    paddingHorizontal: 22,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#222',
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#ffffff',
    marginBottom: 12,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#1e1e1e',
    borderRadius: 12,
    padding: 4,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 9,
  },
  tabActive: {
    backgroundColor: '#0a84ff',
  },
  tabText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  scrollContent: {
    padding: 22,
    paddingBottom: 40,
  },
  label: {
    color: '#cccccc',
    fontSize: 14,
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#1e1e1e',
    color: '#ffffff',
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#333333',
    marginBottom: 24,
  },
  sectionTitle: {
    color: '#8e8e93',
    fontSize: 13,
    fontWeight: '600',
    textTransform: 'uppercase',
    marginBottom: 10,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  buttonPrimary: {
    flex: 1,
    backgroundColor: '#0a84ff',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonSecondary: {
    flex: 1,
    backgroundColor: '#30d158',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonControl: {
    flex: 1,
    backgroundColor: '#242426',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#333336',
  },
  buttonDanger: {
    backgroundColor: '#8e1c1c',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 24,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  controlText: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '600',
  },
  statusBox: {
    backgroundColor: '#1e1e1e',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#2c2c2e',
  },
  statusTitle: {
    color: '#8e8e93',
    fontSize: 12,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  statusText: {
    color: '#ffffff',
    fontSize: 15,
  },
  previewTitle: {
    color: '#8e8e93',
    fontSize: 12,
    textTransform: 'uppercase',
    marginTop: 12,
    marginBottom: 4,
  },
  previewText: {
    color: '#d1d1d6',
    fontSize: 14,
  },
  touchpadContainer: {
    flex: 1,
    padding: 20,
    paddingBottom: 34,
  },
  connectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  connectionText: {
    color: '#cccccc',
    fontSize: 14,
  },
  touchpadArea: {
    flex: 1,
    backgroundColor: '#1c1c1e',
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#333336',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  touchpadHint: {
    color: '#48484a',
    fontSize: 24,
    fontWeight: '700',
  },
  touchpadSubhint: {
    color: '#48484a',
    fontSize: 13,
    marginTop: 6,
  },
  mouseButtonsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  mouseButton: {
    flex: 1,
    backgroundColor: '#242426',
    paddingVertical: 18,
    borderRadius: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#3a3a3c',
  },
});