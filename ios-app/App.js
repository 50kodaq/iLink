import React, { useState, useRef, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  PanResponder,
  Keyboard,
  StatusBar,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { WebView } from 'react-native-webview';
import * as ScreenOrientation from 'expo-screen-orientation';

export default function App() {
  const [activeTab, setActiveTab] = useState('control'); // 'control' | 'touchpad' | 'screen'
  const [pcIp, setPcIp] = useState('');
  const [status, setStatus] = useState('Zadej IP adresu svého PC');
  const [lastText, setLastText] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [textToType, setTextToType] = useState('');
  const [uploading, setUploading] = useState(false);

  // Stavy pro obrazovku PC
  const [streamPaused, setStreamPaused] = useState(false);
  const [streamKey, setStreamKey] = useState(0);
  const [streamQuality, setStreamQuality] = useState('fast'); // 'fast' | 'hd'
  const [isFullscreen, setIsFullscreen] = useState(false);

  const wsRef = useRef(null);
  const lastPos = useRef({ x: 0, y: 0 });
  const hasMoved = useRef(false);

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

  // Při odchodu z aplikace vrátí orientaci zpět na výšku
  useEffect(() => {
    return () => {
      ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.PORTRAIT_UP
      ).catch(() => {});
    };
  }, []);

  const enterFullscreen = async () => {
    setStreamPaused(false);
    setIsFullscreen(true);
    try {
      await ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT
      );
    } catch (e) {}
  };

  const exitFullscreen = async () => {
    setIsFullscreen(false);
    try {
      await ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.PORTRAIT_UP
      );
    } catch (e) {}
  };

  const handleIpChange = (text) => {
    setPcIp(text);
    AsyncStorage.setItem('pc_ip', text).catch(() => {});
  };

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

  const sendMouseClick = (button) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'click', button }));
    }
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        Keyboard.dismiss();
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

  const uploadFileToPc = (uri, fileName, mimeType) => {
    return new Promise((resolve) => {
      const cleanIp = pcIp.trim();
      if (!cleanIp) {
        setStatus('Nejdřív napiš IP adresu PC.');
        resolve(false);
        return;
      }

      setUploading(true);
      setStatus(`Připravuji odeslání: ${fileName}...`);

      const formData = new FormData();
      formData.append('file', {
        uri: uri,
        name: fileName,
        type: mimeType || 'application/octet-stream',
      });

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `http://${cleanIp}:8000/upload`);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.round((event.loaded / event.total) * 100);
          setStatus(`Odesílám (${percent} %): ${fileName}`);
        }
      };

      xhr.onload = () => {
        setUploading(false);
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText);
            setStatus(`Hotovo! Uloženo na PC: ${data.filename}`);
          } catch (e) {
            setStatus(`Hotovo! Soubor ${fileName} uložen na PC.`);
          }
          resolve(true);
        } else {
          setStatus(`PC vrátilo chybu (${xhr.status}): ${xhr.responseText}`);
          resolve(false);
        }
      };

      xhr.onerror = () => {
        setUploading(false);
        setStatus('Chyba sítě při přenosu souboru na PC.');
        resolve(false);
      };

      xhr.send(formData);
    });
  };

  const pickAndSendMedia = async () => {
    try {
      setStatus('Otevírám galerii...');
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setStatus('Chybí povolení pro přístup k fotkám v Nastavení iPhonu.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 1,
      });

      if (result.canceled) {
        setStatus('Výběr fotky zrušen.');
        return;
      }

      if (result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        const defaultExt = asset.type === 'video' ? 'mp4' : 'jpg';
        const fileName = asset.fileName || `media_${Date.now()}.${defaultExt}`;
        const mimeType =
          asset.mimeType || (asset.type === 'video' ? 'video/mp4' : 'image/jpeg');
        await uploadFileToPc(asset.uri, fileName, mimeType);
      }
    } catch (err) {
      setUploading(false);
      setStatus(`Chyba při výběru fotky: ${err.message}`);
    }
  };

  const pickAndSendFile = async () => {
    try {
      setStatus('Otevírám Soubory...');
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
      });

      if (result.canceled) {
        setStatus('Výběr souboru zrušen.');
        return;
      }

      if (result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        await uploadFileToPc(asset.uri, asset.name, asset.mimeType);
      }
    } catch (err) {
      setUploading(false);
      setStatus(`Chyba při výběru souboru: ${err.message}`);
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

  const sendTextToPc = async () => {
    const cleanIp = pcIp.trim();
    if (!cleanIp || !textToType) return;

    try {
      const response = await fetch(`http://${cleanIp}:8000/type`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textToType }),
      });

      if (response.ok) {
        setTextToType('');
        setStatus('Text napsán na PC!');
      } else {
        setStatus('PC odmítlo text.');
      }
    } catch (error) {
      setStatus('Chyba spojení. Restartoval jsi Windows server?');
    }
  };

  const cleanIp = pcIp.trim();

  return (
    <View style={[styles.root, isFullscreen && styles.rootFullscreen]}>
      <StatusBar hidden={isFullscreen} barStyle="light-content" />

      {/* Horní hlavička se ve Fullscreenu schová */}
      {!isFullscreen && (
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
            <TouchableOpacity
              style={[styles.tabButton, activeTab === 'screen' && styles.tabActive]}
              onPress={() => {
                setStreamPaused(false);
                setActiveTab('screen');
              }}
            >
              <Text style={styles.tabText}>Obrazovka</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* ZÁLOŽKA 1: Ovládání, Schránka a AirDrop */}
      {activeTab === 'control' && (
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

          <Text style={styles.sectionTitle}>Poslat na PC (AirDrop)</Text>
          <View style={styles.row}>
            <TouchableOpacity
              style={[styles.buttonAirDrop, uploading && styles.buttonDisabled]}
              onPress={pickAndSendMedia}
              disabled={uploading}
            >
              <Text style={styles.buttonText}>
                {uploading ? 'Odesílám...' : '📷 Fotka / Video'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.buttonAirDrop, uploading && styles.buttonDisabled]}
              onPress={pickAndSendFile}
              disabled={uploading}
            >
              <Text style={styles.buttonText}>
                {uploading ? 'Odesílám...' : '📁 Soubor'}
              </Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            style={styles.buttonSubtle}
            onPress={() => sendCommand('open_uploads', 'Otevřena složka iLink na PC')}
          >
            <Text style={styles.subtleButtonText}>📂 Otevřít složku přijatých souborů na PC</Text>
          </TouchableOpacity>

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
      )}

      {/* ZÁLOŽKA 2: Touchpad a Klávesnice */}
      {activeTab === 'touchpad' && (
        <View style={styles.touchpadContainer}>
          <View style={styles.connectionRow}>
            <View
              style={[
                styles.dot,
                { backgroundColor: wsConnected ? '#30d158' : '#ff453a' },
              ]}
            />
            <Text style={styles.connectionText}>
              {wsConnected ? 'Připojeno k PC' : status}
            </Text>
          </View>

          <View style={styles.keyboardRow}>
            <TextInput
              style={styles.keyboardInput}
              placeholder="Napiš text do PC..."
              placeholderTextColor="#666"
              value={textToType}
              onChangeText={setTextToType}
              returnKeyType="send"
              onSubmitEditing={sendTextToPc}
            />
            <TouchableOpacity style={styles.sendButton} onPress={sendTextToPc}>
              <Text style={styles.buttonText}>Poslat</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.quickKeysRow}>
            <TouchableOpacity
              style={styles.quickKey}
              onPress={() => sendCommand('backspace', 'Smazat')}
            >
              <Text style={styles.quickKeyText}>⌫ Smazat</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.quickKey}
              onPress={() => sendCommand('enter', 'Enter')}
            >
              <Text style={styles.quickKeyText}>↵ Enter</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.quickKey}
              onPress={() => sendCommand('esc', 'Esc')}
            >
              <Text style={styles.quickKeyText}>Esc</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.touchpadArea} {...panResponder.panHandlers}>
            <Text style={styles.touchpadHint}>Touchpad</Text>
            <Text style={styles.touchpadSubhint}>
              Tažením posouváš kurzor • Klepnutím klikneš
            </Text>
          </View>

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

      {/* ZÁLOŽKA 3: Živá obrazovka PC (normální i Fullscreen) */}
      {activeTab === 'screen' && (
        <View
          style={
            isFullscreen
              ? styles.screenFullscreenContainer
              : styles.screenTabContainer
          }
        >
          {!isFullscreen && (
            <View style={styles.screenToolbar}>
              <TouchableOpacity
                style={styles.screenBtnPrimary}
                onPress={enterFullscreen}
              >
                <Text style={styles.screenBtnText}>⛶ Fullscreen</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.screenBtn}
                onPress={() =>
                  setStreamQuality((q) => (q === 'fast' ? 'hd' : 'fast'))
                }
              >
                <Text style={styles.screenBtnText}>
                  {streamQuality === 'fast' ? '⚡ Rychlý' : '✨ HD'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.screenBtnSmall}
                onPress={() => setStreamPaused((prev) => !prev)}
              >
                <Text style={styles.screenBtnText}>
                  {streamPaused ? '▶' : '⏸'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.screenBtnSmall}
                onPress={() => {
                  setStreamPaused(false);
                  setStreamKey((k) => k + 1);
                }}
              >
                <Text style={styles.screenBtnText}>🔄</Text>
              </TouchableOpacity>
            </View>
          )}

          {!cleanIp ? (
            <View style={styles.screenPlaceholder}>
              <Text style={styles.screenPlaceholderText}>
                Nejdřív zadej IP adresu PC na záložce Ovládání.
              </Text>
            </View>
          ) : streamPaused ? (
            <View style={styles.screenPlaceholder}>
              <Text style={styles.screenPlaceholderText}>
                Přenos obrazovky je pozastaven.
              </Text>
            </View>
          ) : (
            <View
              style={
                isFullscreen
                  ? styles.webViewWrapperFullscreen
                  : styles.webViewWrapper
              }
            >
              <WebView
                key={`${cleanIp}-${streamQuality}-${streamKey}`}
                source={{
                  uri: `http://${cleanIp}:8000/screen/view?mode=${streamQuality}&t=${streamKey}`,
                }}
                style={styles.webView}
                javaScriptEnabled={true}
                scrollEnabled={true}
                bounces={false}
              />
            </View>
          )}

          {!isFullscreen && (
            <Text style={styles.screenHint}>
              Tip: Klepni na Fullscreen pro otočení na šířku • Roztažením prstů přiblížíš obraz.
            </Text>
          )}

          {/* Plovoucí ovládací tlačítka ve Fullscreenu */}
          {isFullscreen && (
            <View style={styles.fullscreenOverlay}>
              <TouchableOpacity
                style={styles.overlayBtn}
                onPress={() =>
                  setStreamQuality((q) => (q === 'fast' ? 'hd' : 'fast'))
                }
              >
                <Text style={styles.overlayBtnText}>
                  {streamQuality === 'fast' ? '⚡ Rychlý' : '✨ HD'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.overlayBtn}
                onPress={() => setStreamKey((k) => k + 1)}
              >
                <Text style={styles.overlayBtnText}>🔄</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.overlayCloseBtn}
                onPress={exitFullscreen}
              >
                <Text style={styles.overlayBtnText}>✕ Zpět</Text>
              </TouchableOpacity>
            </View>
          )}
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
  rootFullscreen: {
    paddingTop: 0,
    backgroundColor: '#000000',
  },
  header: {
    paddingHorizontal: 18,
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
    fontSize: 14,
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
    marginBottom: 22,
  },
  sectionTitle: {
    color: '#8e8e93',
    fontSize: 13,
    fontWeight: '600',
    textTransform: 'uppercase',
    marginBottom: 10,
    marginTop: 6,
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
  buttonAirDrop: {
    flex: 1,
    backgroundColor: '#5e5ce6',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonSubtle: {
    backgroundColor: '#1e1e24',
    padding: 12,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2c2c34',
    marginBottom: 16,
  },
  subtleButtonText: {
    color: '#c7c7cc',
    fontSize: 14,
    fontWeight: '500',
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
    padding: 16,
    paddingBottom: 30,
  },
  connectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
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
  keyboardRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  keyboardInput: {
    flex: 1,
    backgroundColor: '#1e1e1e',
    color: '#ffffff',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#333336',
  },
  sendButton: {
    backgroundColor: '#0a84ff',
    paddingHorizontal: 18,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickKeysRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  quickKey: {
    flex: 1,
    backgroundColor: '#242426',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#333336',
  },
  quickKeyText: {
    color: '#e5e5ea',
    fontSize: 13,
    fontWeight: '600',
  },
  touchpadArea: {
    flex: 1,
    backgroundColor: '#1c1c1e',
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#333336',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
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
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#3a3a3c',
  },
  screenTabContainer: {
    flex: 1,
    padding: 14,
    paddingBottom: 28,
  },
  screenFullscreenContainer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  screenToolbar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  screenBtnPrimary: {
    flex: 1.4,
    backgroundColor: '#0a84ff',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  screenBtn: {
    flex: 1,
    backgroundColor: '#242426',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#333336',
  },
  screenBtnSmall: {
    width: 44,
    backgroundColor: '#242426',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#333336',
  },
  screenBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  webViewWrapper: {
    flex: 1,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: '#2c2c2e',
  },
  webViewWrapperFullscreen: {
    flex: 1,
    backgroundColor: '#000000',
  },
  webView: {
    flex: 1,
    backgroundColor: '#000000',
  },
  screenPlaceholder: {
    flex: 1,
    borderRadius: 14,
    backgroundColor: '#1c1c1e',
    borderWidth: 1,
    borderColor: '#2c2c2e',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  screenPlaceholderText: {
    color: '#8e8e93',
    fontSize: 15,
    textAlign: 'center',
  },
  screenHint: {
    color: '#8e8e93',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 10,
  },
  fullscreenOverlay: {
    position: 'absolute',
    top: 14,
    right: 20,
    flexDirection: 'row',
    gap: 8,
  },
  overlayBtn: {
    backgroundColor: 'rgba(28, 28, 30, 0.78)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  overlayCloseBtn: {
    backgroundColor: 'rgba(170, 30, 30, 0.85)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  overlayBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
});