// The Android app (build 45, Michael asked 2026-12-12 "Can we make an android version of this as well?"): the offline
// page (offline/page.mjs) inside a Capacitor shell, made into a full-screen app that keeps the screen on.
// usage: node build.mjs && node offline/build-android.mjs
//   makes the Android project in offline/.android/android; GitHub then runs Gradle there (see .github/workflows/android.yml).
//   The Android SDK is not needed for this step, only for Gradle.
// env: HR_VERSION_CODE (a whole number that grows with each build, GitHub's run number) for app updates to install.
import { writeFileSync, mkdirSync, existsSync, rmSync, cpSync, readFileSync, readdirSync } from 'fs';
import { execFileSync } from 'child_process';
import { deflateSync } from 'zlib';
import { offlinePage } from './page.mjs';

const CAP = '8.7.1', APP_ID = 'run.highline.game', NAME = 'Highline Run', VERSION = '1.46.0';
const here = (p) => new URL(p, import.meta.url).pathname;
const root = here('.android'), and = root + '/android', res = and + '/app/src/main/res';
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });

// 1. the page
const page = offlinePage();

// 2. a Capacitor project round it (Capacitor itself comes from npm; nothing is kept in the repo)
mkdirSync(root + '/www', { recursive: true });
writeFileSync(root + '/www/index.html', page);
writeFileSync(root + '/package.json', JSON.stringify({ name: 'highline-run-android', private: true, version: VERSION, dependencies: { '@capacitor/core': CAP, '@capacitor/cli': CAP, '@capacitor/android': CAP } }, null, 2));
writeFileSync(root + '/capacitor.config.json', JSON.stringify({ appId: APP_ID, appName: NAME, webDir: 'www', backgroundColor: '#0e1114', android: { backgroundColor: '#0e1114' } }, null, 2));
if (!existsSync(root + '/node_modules/@capacitor/android')) run('npm', ['install', '--no-audit', '--no-fund']);
if (!existsSync(and)) run('npx', ['cap', 'add', 'android']);
run('npx', ['cap', 'sync', 'android']);

// 3. full screen (the status and navigation bars hide; a swipe from the edge shows them for a moment), the screen
// stays on while the game is open, the back button and Exit work (build 45), and game controllers reach the game
const javaDir = and + '/app/src/main/java/' + APP_ID.replace(/\./g, '/');
mkdirSync(javaDir, { recursive: true });
writeFileSync(javaDir + '/MainActivity.java', `package ${APP_ID};

import android.content.Context;
import android.hardware.input.InputManager;
import android.os.Bundle;
import android.util.SparseArray;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity implements InputManager.InputDeviceListener {
  @Override
  public void onCreate(Bundle state) {
    registerPlugin(HrNative.class);
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    hideBars();
    // the back button: the game goes up one level or opens its menu, and answers 'exit' on the start screen
    getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
      @Override
      public void handleOnBackPressed() {
        WebView wv = bridge == null ? null : bridge.getWebView();
        if (wv == null) { finish(); return; }
        wv.evaluateJavascript("(function(){try{return window.__hrBack?window.__hrBack():'exit'}catch(e){return 'ok'}})()", (v) -> { if (v == null || !v.contains("ok")) finish(); });
      }
    });
    im = (InputManager) getSystemService(Context.INPUT_SERVICE);
    if (im != null) im.registerInputDeviceListener(this, null);
  }

  @Override
  public void onDestroy() {
    if (im != null) im.unregisterInputDeviceListener(this);
    super.onDestroy();
  }

  @Override
  public void onWindowFocusChanged(boolean focus) {
    super.onWindowFocusChanged(focus);
    if (focus) hideBars();
  }

  private void hideBars() {
    WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
    bars.hide(WindowInsetsCompat.Type.systemBars());
    bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
  }

  // ---- game controllers. An Android WebView does not hand Bluetooth or USB controllers to the page, so the app reads
  // them here and passes each one's buttons and sticks to the game (window.__hrPad in src/input.js), in the same standard
  // layout browsers use: 0 bottom face button, 1 right, 2 left, 3 top, 4/5 bumpers, 6/7 triggers, 8 view/select,
  // 9 menu/start, 10/11 stick clicks, 12-15 D-pad up/down/left/right, 16 home.
  private InputManager im;
  private final SparseArray<Pad> pads = new SparseArray<>();
  private final List<Integer> order = new ArrayList<>();
  private boolean pending = false;

  private static class Pad {
    String id;
    final float[] axes = new float[4];
    final float[] keys = new float[17];
    float hatX, hatY, lt, rt;
  }

  private static int button(int code) {
    switch (code) {
      case KeyEvent.KEYCODE_BUTTON_A: return 0;
      case KeyEvent.KEYCODE_BUTTON_B: return 1;
      case KeyEvent.KEYCODE_BUTTON_X: return 2;
      case KeyEvent.KEYCODE_BUTTON_Y: return 3;
      case KeyEvent.KEYCODE_BUTTON_L1: return 4;
      case KeyEvent.KEYCODE_BUTTON_R1: return 5;
      case KeyEvent.KEYCODE_BUTTON_L2: return 6;
      case KeyEvent.KEYCODE_BUTTON_R2: return 7;
      case KeyEvent.KEYCODE_BUTTON_SELECT: case KeyEvent.KEYCODE_BACK: return 8;
      case KeyEvent.KEYCODE_BUTTON_START: case KeyEvent.KEYCODE_MENU: return 9;
      case KeyEvent.KEYCODE_BUTTON_THUMBL: return 10;
      case KeyEvent.KEYCODE_BUTTON_THUMBR: return 11;
      case KeyEvent.KEYCODE_DPAD_UP: return 12;
      case KeyEvent.KEYCODE_DPAD_DOWN: return 13;
      case KeyEvent.KEYCODE_DPAD_LEFT: return 14;
      case KeyEvent.KEYCODE_DPAD_RIGHT: return 15;
      case KeyEvent.KEYCODE_BUTTON_MODE: return 16;
      default: return -1;
    }
  }

  private static boolean isPad(InputDevice d) {
    if (d == null || d.isVirtual()) return false;
    int s = d.getSources();
    return (s & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD || (s & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
  }

  private Pad pad(InputDevice d) {
    Pad p = pads.get(d.getId());
    if (p == null) {
      p = new Pad();
      p.id = String.format(Locale.US, "%s (Vendor: %04x Product: %04x)", d.getName(), d.getVendorId(), d.getProductId());
      pads.put(d.getId(), p);
      order.add(d.getId());
    }
    return p;
  }

  @Override
  public boolean dispatchKeyEvent(KeyEvent e) {
    InputDevice d = e.getDevice();
    int b = button(e.getKeyCode());
    if (b >= 0 && isPad(d) && (e.getAction() == KeyEvent.ACTION_DOWN || e.getAction() == KeyEvent.ACTION_UP)) {
      pad(d).keys[b] = e.getAction() == KeyEvent.ACTION_DOWN ? 1f : 0f;
      send();
      return true;
    }
    return super.dispatchKeyEvent(e);
  }

  @Override
  public boolean dispatchGenericMotionEvent(MotionEvent e) {
    InputDevice d = e.getDevice();
    if ((e.getSource() & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK && e.getAction() == MotionEvent.ACTION_MOVE && isPad(d)) {
      Pad p = pad(d);
      p.axes[0] = e.getAxisValue(MotionEvent.AXIS_X);
      p.axes[1] = e.getAxisValue(MotionEvent.AXIS_Y);
      p.hatX = e.getAxisValue(MotionEvent.AXIS_HAT_X);
      p.hatY = e.getAxisValue(MotionEvent.AXIS_HAT_Y);
      boolean triggers = d.getMotionRange(MotionEvent.AXIS_LTRIGGER) != null || d.getMotionRange(MotionEvent.AXIS_BRAKE) != null;
      if (!triggers && d.getMotionRange(MotionEvent.AXIS_RX) != null) {
        // some controllers put the right stick on RX/RY and the triggers on Z/RZ
        p.axes[2] = e.getAxisValue(MotionEvent.AXIS_RX);
        p.axes[3] = e.getAxisValue(MotionEvent.AXIS_RY);
        p.lt = unit(d, e, MotionEvent.AXIS_Z);
        p.rt = unit(d, e, MotionEvent.AXIS_RZ);
      } else {
        p.axes[2] = e.getAxisValue(MotionEvent.AXIS_Z);
        p.axes[3] = e.getAxisValue(MotionEvent.AXIS_RZ);
        p.lt = Math.max(e.getAxisValue(MotionEvent.AXIS_LTRIGGER), e.getAxisValue(MotionEvent.AXIS_BRAKE));
        p.rt = Math.max(e.getAxisValue(MotionEvent.AXIS_RTRIGGER), e.getAxisValue(MotionEvent.AXIS_GAS));
      }
      send();
      return true;
    }
    return super.dispatchGenericMotionEvent(e);
  }

  // an axis read as 0 (rest) to 1 (fully in), whatever range the controller reports
  private static float unit(InputDevice d, MotionEvent e, int axis) {
    InputDevice.MotionRange r = d.getMotionRange(axis, e.getSource());
    float v = e.getAxisValue(axis);
    if (r == null || r.getRange() <= 0) return Math.max(0f, Math.min(1f, v));
    return Math.max(0f, Math.min(1f, (v - r.getMin()) / r.getRange()));
  }

  // at most once per frame, however many events arrive
  private void send() {
    if (pending || bridge == null || bridge.getWebView() == null) return;
    pending = true;
    bridge.getWebView().post(() -> { pending = false; push(); });
  }

  private void push() {
    WebView wv = bridge == null ? null : bridge.getWebView();
    if (wv == null) return;
    try {
      JSONArray list = new JSONArray();
      for (int i : order) {
        Pad p = pads.get(i);
        if (p == null) continue;
        JSONArray axes = new JSONArray(), btn = new JSONArray();
        for (float a : p.axes) axes.put(Math.abs(a) < 0.02 ? 0 : Math.round(a * 1000) / 1000.0);
        for (int b = 0; b < p.keys.length; b++) {
          float v = p.keys[b];
          if (b == 6) v = Math.max(v, p.lt);
          if (b == 7) v = Math.max(v, p.rt);
          if (b == 12 && p.hatY < -0.5f) v = 1f;
          if (b == 13 && p.hatY > 0.5f) v = 1f;
          if (b == 14 && p.hatX < -0.5f) v = 1f;
          if (b == 15 && p.hatX > 0.5f) v = 1f;
          btn.put(Math.round(v * 1000) / 1000.0);
        }
        JSONObject o = new JSONObject();
        o.put("id", p.id);
        o.put("axes", axes);
        o.put("buttons", btn);
        list.put(o);
      }
      wv.evaluateJavascript("window.__hrPad&&window.__hrPad(" + list.toString() + ")", null);
    } catch (Exception ignored) {
    }
  }

  @Override
  public void onInputDeviceAdded(int id) {}

  @Override
  public void onInputDeviceChanged(int id) {}

  @Override
  public void onInputDeviceRemoved(int id) {
    if (pads.get(id) == null) return;
    pads.remove(id);
    order.remove(Integer.valueOf(id));
    send();
  }
}
`);
// the Exit game button and WiFi games (build 46; the same messages as offline/app/lan.js, see src/lan.js) call this
writeFileSync(javaDir + '/HrNative.java', `package ${APP_ID};

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.webkit.WebView;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;

@CapacitorPlugin(name = "HrNative")
public class HrNative extends Plugin {
  @PluginMethod
  public void exit(PluginCall call) {
    call.resolve();
    getActivity().runOnUiThread(() -> getActivity().finishAndRemoveTask());
  }

  // ---- WiFi games: TCP 47800 (or the next free even port) for the game, UDP 47801 for "a game is here" ----
  private static final int PORT = 47800, FIND = 47801;
  private ServerSocket server;
  private final Map<Integer, Socket> peers = new ConcurrentHashMap<>();
  private final AtomicInteger nextId = new AtomicInteger(1);
  private volatile Socket conn;
  private volatile byte[] beacon;
  private volatile boolean beaconOn = false;
  private DatagramSocket ear;
  private WifiManager.MulticastLock lock;
  private final ExecutorService out = Executors.newSingleThreadExecutor();

  private void emit(JSONObject ev) {
    WebView wv = getBridge() == null ? null : getBridge().getWebView();
    if (wv == null) return;
    final String js = "window.__hrNet&&window.__hrNet(" + ev.toString() + ")";
    wv.post(() -> wv.evaluateJavascript(js, null));
  }
  private JSONObject ev(String type) { JSONObject o = new JSONObject(); try { o.put("type", type); } catch (Exception ignored) {} return o; }
  private void readLines(Socket s, int from) {
    try {
      BufferedReader r = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
      String l;
      while ((l = r.readLine()) != null) { if (l.isEmpty()) continue; JSONObject o = ev("msg"); o.put("from", from); o.put("data", l); emit(o); }
    } catch (Exception ignored) {}
  }
  private List<InterfaceAddress> addrs() {
    List<InterfaceAddress> list = new ArrayList<>();
    try {
      for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
        if (!ni.isUp() || ni.isLoopback()) continue;
        for (InterfaceAddress a : ni.getInterfaceAddresses()) if (a.getAddress() instanceof Inet4Address) list.add(a);
      }
    } catch (Exception ignored) {}
    return list;
  }
  private void hold(boolean on) {
    try {
      if (on && lock == null) { WifiManager w = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE); lock = w.createMulticastLock("highline"); lock.setReferenceCounted(false); lock.acquire(); }
      else if (!on && lock != null) { lock.release(); lock = null; }
    } catch (Exception ignored) {}
  }
  private synchronized void stopAll() {
    beaconOn = false;
    if (server != null) { try { server.close(); } catch (Exception ignored) {} server = null; }
    for (Socket s : peers.values()) { try { s.close(); } catch (Exception ignored) {} }
    peers.clear();
    Socket c = conn; conn = null;
    if (c != null) { try { c.close(); } catch (Exception ignored) {} }
  }

  @PluginMethod
  public void netName(PluginCall call) { JSObject r = new JSObject(); r.put("name", (Build.MODEL == null ? "Phone" : Build.MODEL)); call.resolve(r); }

  @PluginMethod
  public void netHost(PluginCall call) {
    try {
      JSONObject info = new JSONObject(call.getString("info", "{}"));
      if (server == null) {
        stopAll();
        ServerSocket ss = null; int port = PORT;
        while (ss == null) {
          try { ss = new ServerSocket(); ss.setReuseAddress(true); ss.bind(new InetSocketAddress(port)); }
          catch (Exception e) { ss = null; port += 2; if (port > PORT + 8) throw e; }
        }
        server = ss;
        final ServerSocket srv = ss;
        new Thread(() -> {
          while (!srv.isClosed()) {
            try {
              Socket s = srv.accept(); s.setTcpNoDelay(true);
              int id = nextId.getAndIncrement(); peers.put(id, s);
              JSONObject o = ev("peer"); o.put("id", id); o.put("on", true); o.put("addr", s.getInetAddress().getHostAddress()); emit(o);
              new Thread(() -> {
                readLines(s, id);
                if (peers.remove(id) != null) { try { JSONObject g = ev("peer"); g.put("id", id); g.put("on", false); emit(g); } catch (Exception ignored) {} }
              }).start();
            } catch (Exception e) { break; }
          }
        }).start();
        hold(true);
        beaconOn = true;
        new Thread(() -> {
          try (DatagramSocket u = new DatagramSocket()) {
            u.setBroadcast(true);
            while (beaconOn) {
              byte[] b = beacon;
              if (b != null) {
                List<InetAddress> to = new ArrayList<>();
                to.add(InetAddress.getByName("255.255.255.255"));
                for (InterfaceAddress a : addrs()) if (a.getBroadcast() != null) to.add(a.getBroadcast());
                for (InetAddress a : to) { try { u.send(new DatagramPacket(b, b.length, a, FIND)); } catch (Exception ignored) {} }
              }
              Thread.sleep(1000);
            }
          } catch (Exception ignored) {}
        }).start();
      }
      JSONObject m = new JSONObject(); m.put("hr", 1); m.put("port", server.getLocalPort()); m.put("info", info);
      beacon = m.toString().getBytes(StandardCharsets.UTF_8);
      JSObject r = new JSObject(); JSArray list = new JSArray();
      for (InterfaceAddress a : addrs()) list.put(a.getAddress().getHostAddress());
      r.put("addrs", list); r.put("port", server.getLocalPort());
      call.resolve(r);
    } catch (Exception e) { call.reject("Could not start a game here: " + e.getMessage()); }
  }

  @PluginMethod
  public void netFind(PluginCall call) {
    boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
    if (ear != null) { ear.close(); ear = null; }
    if (on) {
      try {
        hold(true);
        DatagramSocket d = new DatagramSocket(null); d.setReuseAddress(true); d.setBroadcast(true); d.bind(new InetSocketAddress(FIND));
        ear = d;
        new Thread(() -> {
          byte[] buf = new byte[4096];
          while (!d.isClosed()) {
            try {
              DatagramPacket p = new DatagramPacket(buf, buf.length); d.receive(p);
              JSONObject m = new JSONObject(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
              if (m.optInt("hr") != 1) continue;
              JSONObject o = ev("found"); o.put("addr", p.getAddress().getHostAddress()); o.put("port", m.optInt("port", PORT)); o.put("info", m.optJSONObject("info")); emit(o);
            } catch (Exception e) { if (d.isClosed()) break; }
          }
        }).start();
      } catch (Exception e) { call.reject("Could not look for games: " + e.getMessage()); return; }
    } else if (server == null) hold(false);
    call.resolve();
  }

  @PluginMethod
  public void netJoin(PluginCall call) {
    String addr = call.getString("addr", ""); int port = call.getInt("port", PORT);
    stopAll();
    try {
      Socket s = new Socket(); s.connect(new InetSocketAddress(addr, port), 5000); s.setTcpNoDelay(true);
      conn = s;
      new Thread(() -> {
        readLines(s, 0);
        if (conn == s) { conn = null; try { JSONObject o = ev("closed"); o.put("why", "The host left the game"); emit(o); } catch (Exception ignored) {} }
      }).start();
      call.resolve();
    } catch (Exception e) { call.reject("Could not reach " + addr); }
  }

  @PluginMethod
  public void netSend(PluginCall call) {
    final int to = call.getInt("to", -1);
    final byte[] line = (call.getString("text", "").replace('\\n', ' ') + "\\n").getBytes(StandardCharsets.UTF_8);
    call.resolve();
    out.execute(() -> {
      Socket c = conn;
      try {
        if (c != null) { c.getOutputStream().write(line); return; }
        if (to == -1) { for (Socket s : peers.values()) { try { s.getOutputStream().write(line); } catch (Exception ignored) {} } }
        else { Socket s = peers.get(to); if (s != null) s.getOutputStream().write(line); }
      } catch (Exception ignored) {}
    });
  }

  @PluginMethod
  public void netLeave(PluginCall call) {
    stopAll();
    if (ear != null) { ear.close(); ear = null; }
    hold(false);
    call.resolve();
  }
}
`);

// permissions for WiFi games: see the network, and hear other devices' "a game is here" call-outs
{
  const mf = and + '/app/src/main/AndroidManifest.xml';
  let m = readFileSync(mf, 'utf8');
  for (const p of ['ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'CHANGE_WIFI_MULTICAST_STATE']) if (!m.includes('android.permission.' + p)) m = m.replace('<application', `<uses-permission android:name="android.permission.${p}" />\n    <application`);
  writeFileSync(mf, m);
}

// 4. the game's icon (offline/icons, also used for Windows) in place of Capacitor's, and a plain dark splash
const icon = readFileSync(here('icons/icon-256.png'));
rmSync(res + '/mipmap-anydpi-v26', { recursive: true, force: true });       // the adaptive icon would show Capacitor's logo
for (const d of readdirSync(res)) {
  if (d.startsWith('mipmap')) for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) if (existsSync(`${res}/${d}/${f}`)) writeFileSync(`${res}/${d}/${f}`, icon);
  if (d.startsWith('drawable') && existsSync(`${res}/${d}/splash.png`)) writeFileSync(`${res}/${d}/splash.png`, solidPng(64, 64, [0x0e, 0x11, 0x14]));
}

// 5. version, and release signing from the key the workflow fetches (HR_KS, HR_KS_PASS); without them Gradle makes an
// unsigned release, which Android will not install
const gradle = and + '/app/build.gradle';
let g = readFileSync(gradle, 'utf8');
g = g.replace(/versionCode \d+/, 'versionCode ' + (parseInt(process.env.HR_VERSION_CODE, 10) || 1)).replace(/versionName "[^"]*"/, `versionName "${VERSION}"`);
if (!g.includes('HR_KS')) g += `
// Highline Run: sign the release with the key named by HR_KS / HR_KS_PASS (set by .github/workflows/android.yml)
android {
    signingConfigs {
        release {
            if (System.getenv("HR_KS")) {
                storeFile file(System.getenv("HR_KS"))
                storePassword System.getenv("HR_KS_PASS")
                keyAlias "highline"
                keyPassword System.getenv("HR_KS_PASS")
            }
        }
    }
    buildTypes {
        release {
            if (System.getenv("HR_KS")) signingConfig signingConfigs.release
            minifyEnabled false
        }
    }
}
`;
writeFileSync(gradle, g);
console.log('Android project ready in', and);

// a PNG of one colour
function solidPng(w, h, [r, gg, b]) {
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), cr = Buffer.alloc(4); len.writeUInt32BE(data.length); cr.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, cr]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { row[1 + x * 3] = r; row[2 + x * 3] = gg; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
