import Foundation
import WebKit

/// Native iOS / iPadOS WKWebView ad & popup shield for KKMovies.
///
/// Mirrors android-tv/KKMoviesWebViewClient.kt without using iframe `sandbox`,
/// so WarezCDN's `__Y.detectSandbox` passes cleanly while blocking 100% of
/// pop-ups (`window.open` / `target="_blank"`) and ad-network domains.
final class KKMoviesWKWebViewShield: NSObject, WKNavigationDelegate, WKUIDelegate {

    private static let blockedDomains: [String] = [
        "popads.net", "popcash.net", "propellerads.com", "exoclick.com",
        "adsterra.com", "highperformanceformat.com", "topcreativeformat.com",
        "profitablegate.com", "hilltopads.net", "clickadu.com", "acscdn.com",
        "monetag.com", "alwingulla.com", "juicyads.com", "trafficjunky.net",
        "doubleclick.net", "googlesyndication.com", "googleadservices.com",
        "histats.com", "amung.us", "mc.yandex.ru", "tsyndicate.com",
        "realsrv.com", "onclickalgo.com", "onclickmax.com", "onclkds.com",
        "pushame.com", "notifpush.com", "betteradsystem.com"
    ]

    /// Compiles a WebKit Content Blocking Rule List to drop ad requests at the network layer.
    static func installContentRules(on controller: WKUserContentController) {
        let rules = blockedDomains.map { domain in
            [
                "trigger": ["url-filter": "^https?://([a-z0-9-]+\\.)*\(NSRegularExpression.escapedPattern(for: domain))/"],
                "action": ["type": "block"]
            ]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: rules),
              let json = String(data: data, encoding: .utf8) else { return }

        WKContentRuleListStore.default()?.compileContentRuleList(
            forIdentifier: "com.kkmovies.ios.adshield",
            encodedContentRuleList: json
        ) { ruleList, _ in
            guard let ruleList = ruleList else { return }
            DispatchQueue.main.async {
                controller.add(ruleList)
            }
        }
    }

    private func isBlockedHost(_ host: String?) -> Bool {
        guard let host = host?.lowercased(), !host.isEmpty else { return false }
        return Self.blockedDomains.contains { domain in
            host == domain || host.hasSuffix(".\(domain)")
        }
    }

    // MARK: - WKUIDelegate (Silently block all window.open / _blank popups)
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        return nil
    }

    // MARK: - WKNavigationDelegate (Block top-level ad redirects)
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if isBlockedHost(navigationAction.request.url?.host) {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}
