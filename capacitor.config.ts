import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.lumaroom.app',
  appName: 'LumaRoom',
  webDir: 'dist',
  server: {
    // Serve local bundle over https://localhost inside Android WebView so
    // WebGL2, ES-module Web Workers, IndexedDB, and crypto.randomUUID work identically to desktop.
    androidScheme: 'https',
    hostname: 'localhost',
  },
  android: {
    // Allow Chrome DevTools remote WebGL/JS debugging when connected via USB or Android Emulator
    webContentsDebuggingEnabled: true,
    backgroundColor: '#161616',
  },
};

export default config;
