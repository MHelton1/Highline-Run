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

const CAP = '8.7.1', APP_ID = 'run.highline.game', NAME = 'Highline Run', VERSION = '1.45.0';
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

// 3. full screen (the status and navigation bars hide; a swipe from the edge shows them for a moment) and the screen
// stays on while the game is open
const javaDir = and + '/app/src/main/java/' + APP_ID.replace(/\./g, '/');
mkdirSync(javaDir, { recursive: true });
writeFileSync(javaDir + '/MainActivity.java', `package ${APP_ID};

import android.os.Bundle;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    hideBars();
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
}
`);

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
