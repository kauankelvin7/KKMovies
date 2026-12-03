# KKMovies — Wrapper Opcional iOS / iPadOS (WKWebView / Capacitor)

Este wrapper opcional empacota `frontend/dist` em um app nativo iOS (`WKWebView`) com bloqueio de anúncios e pop-ups **sem usar atributo `sandbox`**, evitando detecção pelo provedor (`__Y.detectSandbox`).

## Como funciona no iOS
1. **`WKUIDelegate.webView(_:createWebViewWith:for:windowFeatures:)`**: Retorna `nil`, bloqueando silenciosamente qualquer pop-up aberto por `window.open` ou `target="_blank"`.
2. **`WKContentRuleListStore`**: Instala regras nativas do WebKit que bloqueiam domínios de ad-networks e popunders na camada de rede antes de carregar.
3. **`WKNavigationDelegate.decidePolicyFor`**: Cancela redirecionamentos de navegação para domínios de anúncio.

## Integração rápida (Capacitor iOS)
```bash
cd frontend && npm run build
# No projeto Xcode / Capacitor iOS, adicione KKMoviesWKWebViewShield.swift ao target
# e registre no ViewController / CAPBridgeViewController:
# KKMoviesWKWebViewShield.installContentRules(on: webView.configuration.userContentController)
# webView.uiDelegate = shield
# webView.navigationDelegate = shield
```
