// Optional Capacitor configuration for packaging KKMovies as an Android TV / Fire TV / Google TV app
// with native WebView network-level ad blocking (no iframe sandbox required).
const config = {
  appId: 'com.kkmovies.tv',
  appName: 'KKMovies',
  webDir: '../frontend/dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#06070c',
    webContentsDebuggingEnabled: false,
  },
  server: {
    androidScheme: 'https',
    // For remote API deployments, set VITE_API_URL in frontend/.env.production before building.
  },
};

export default config;
