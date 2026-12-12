// Capacitor configuration for KKMovies Android TV / Fire TV / Google TV app
// Loads the production Vercel deployment directly so updates arrive instantly without reinstalling the APK.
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
    url: 'https://kkmoviesonline.vercel.app',
    androidScheme: 'https',
    cleartext: false,
  },
};

export default config;
