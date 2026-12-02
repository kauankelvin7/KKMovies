# KKMovies — Wrapper Opcional Android TV / Fire TV / Google TV (Capacitor)

Este wrapper opcional empacota o build de produção (`frontend/dist`) em um app nativo Android TV / Google TV / Fire TV com bloqueio de anúncios em nível de rede no `WebView`, **sem usar atributo `sandbox` no iframe** (preservando 100% da compatibilidade com WarezCDN).

## Como funciona o bloqueio sem quebrar o player
1. **`KKMoviesWebViewClient.shouldInterceptRequest`**: Intercepta e responde vazio (`200 text/plain`) para domínios conhecidos de ad-networks e popunders antes mesmo de chegarem ao DOM.
2. **`KKMoviesWebChromeClient.onCreateWindow`**: Retorna `false`, bloqueando qualquer tentativa de `window.open` / `target="_blank"` sem disparar `detectSandbox`.
3. **D-Pad & Modo TV**: O app ativa automaticamente `html.tv-mode` pelo User-Agent Android TV (ou via Preferências → Modo TV).

## Setup rápido
```bash
# 1. Gere o build do frontend com a URL pública da API
cd frontend
npm run build

# 2. Inicialize o projeto Android com Capacitor (na pasta android-tv)
cd ../android-tv
npm init -y
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap sync android
```

## Integração no `MainActivity.kt` (Android Studio)
Copie `KKMoviesWebViewClient.kt` para `android/app/src/main/java/com/kkmovies/tv/` e conecte no `MainActivity`:

```kotlin
override fun onStart() {
    super.onStart()
    bridge?.webView?.apply {
        settings.mediaPlaybackRequiresUserGesture = false
        settings.setSupportMultipleWindows(true)
        webViewClient = KKMoviesWebViewClient()
        webChromeClient = KKMoviesWebChromeClient()
    }
}
```

Para aparecer na tela inicial do Android TV / Google TV, adicione `<category android:name="android.intent.category.LEANBACK_LAUNCHER" />` no `<intent-filter>` da `MainActivity` no `AndroidManifest.xml`.
