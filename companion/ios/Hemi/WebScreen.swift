import SwiftUI
import UIKit
import WebKit

/// The whole screen: Hemi's web app, the same pages as hemi.computer/app,
/// shown from a copy inside this app. Nothing is loaded from the internet.
///
/// The page looks and works as it does on the web, with one difference: its
/// ears are this iPhone's own models. The page already lets its ears be
/// swapped (`window.hemiDemo` in `site/hemi.js`), so `bridge` below puts a
/// small stand-in there that passes Start and Stop to `ListenModel`, and
/// `ListenModel` answers with the same messages the web ears send.
struct WebScreen: UIViewRepresentable {
    let model: ListenModel

    func makeCoordinator() -> Coordinator { Coordinator(model: model) }

    func makeUIView(context: Context) -> WKWebView {
        let settings = WKWebViewConfiguration()
        settings.setURLSchemeHandler(SiteFiles(), forURLScheme: "hemi")
        settings.userContentController.add(context.coordinator, name: "hemi")
        settings.userContentController.addUserScript(
            WKUserScript(source: Self.bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // The page plays its own soft chimes without waiting for a tap.
        settings.mediaTypesRequiringUserActionForPlayback = []

        let web = WKWebView(frame: .zero, configuration: settings)
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.backgroundColor = .black
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        context.coordinator.web = web
        model.say = { [weak coordinator = context.coordinator] message in coordinator?.say(message) }
        web.load(URLRequest(url: URL(string: "hemi://app/app.html")!))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    /// Runs in the page before its own code. See the note on `WebScreen`.
    static let bridge = #"""
        (() => {
          const tell = (message) => window.webkit.messageHandlers.hemi.postMessage(message);
          let receive = () => {};
          // What the app says to the page: the same messages the web ears send.
          window.hemiNative = {
            receive(message) {
              // The iPhone's Action button presses the page's own button.
              if (message.type === "press") document.getElementById("mic").click();
              else receive(message);
            },
          };
          window.hemiDemo = {
            canBuild: false,
            canKeep: true,
            canCloud: false,
            cloud: () => false,
            setCloud() {},
            connect(onMessage) {
              receive = onMessage;
              receive({ type: "state", state: "idle" });
              tell({ do: "ready" });
            },
            // Called when the owner presses the microphone.
            async start() { tell({ do: "start" }); },
            async stop() { tell({ do: "stop" }); },
          };
          // A page inside an app is not a "secure" web page, so two things the
          // page counts on are missing. Put them back.
          if (!crypto.randomUUID) {
            crypto.randomUUID = () => {
              const b = crypto.getRandomValues(new Uint8Array(16));
              b[6] = (b[6] & 0x0f) | 0x40;
              b[8] = (b[8] & 0x3f) | 0x80;
              const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
              return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
            };
          }
          if (!navigator.clipboard) {
            Object.defineProperty(navigator, "clipboard", {
              value: { writeText: async (text) => { tell({ do: "copy", text: String(text) }); } },
            });
          }
          // "Download" on the web saves a file. Here it opens the share sheet.
          document.addEventListener("click", (event) => {
            const link = event.target.closest?.("a[download]");
            if (!link || !link.href.startsWith("blob:")) return;
            event.preventDefault();
            fetch(link.href).then((file) => file.text())
              .then((text) => tell({ do: "share", text, name: link.download || "hemi.txt" }));
          }, true);
        })();
        """#

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        let model: ListenModel
        weak var web: WKWebView?
        private var pageReady = false
        private var waiting: [[String: Any]] = []

        init(model: ListenModel) { self.model = model }

        /// Sends one message to the page, or keeps it until the page is up.
        func say(_ message: [String: Any]) {
            guard pageReady, let web else {
                waiting.append(message)
                return
            }
            guard let data = try? JSONSerialization.data(withJSONObject: message),
                let json = String(data: data, encoding: .utf8)
            else { return }
            web.evaluateJavaScript("window.hemiNative.receive(\(json))")
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let what = body["do"] as? String else { return }
            switch what {
            case "ready":
                pageReady = true
                let held = waiting
                waiting = []
                held.forEach(say)
            case "start":
                model.start()
            case "stop":
                model.stop()
            case "copy":
                UIPasteboard.general.string = body["text"] as? String
            case "share":
                share(body["text"] as? String ?? "", name: body["name"] as? String ?? "hemi.txt")
            default:
                break
            }
        }

        private func share(_ text: String, name: String) {
            let safe = name.replacingOccurrences(of: "/", with: "-")
            let file = FileManager.default.temporaryDirectory.appendingPathComponent(safe)
            guard (try? text.write(to: file, atomically: true, encoding: .utf8)) != nil, let web else { return }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = web
            // The copy made for sharing is removed once the sheet closes.
            sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: file) }
            web.window?.rootViewController?.present(sheet, animated: true)
        }

        // Links that lead out of the app (Claude, ChatGPT, hemi.computer) open
        // in the phone's browser. Only Hemi's own pages show here.
        func webView(
            _ webView: WKWebView, decidePolicyFor action: WKNavigationAction
        ) async -> WKNavigationActionPolicy {
            guard let url = action.request.url else { return .cancel }
            if url.scheme == "hemi" || url.scheme == "blob" || url.scheme == "about" { return .allow }
            if url.scheme == "https" { await UIApplication.shared.open(url) }
            return .cancel
        }

        func webView(
            _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
            for action: WKNavigationAction, windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
            return nil
        }

        // The page asks with plain boxes in a few places.
        func webView(
            _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo
        ) async -> Bool {
            await withCheckedContinuation { answer in
                let box = UIAlertController(title: nil, message: message, preferredStyle: .alert)
                box.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.resume(returning: false) })
                box.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer.resume(returning: true) })
                guard let top = webView.window?.rootViewController else { return answer.resume(returning: false) }
                top.present(box, animated: true)
            }
        }
    }
}

/// Hands the page its files from the `Site` folder inside the app, under the
/// made-up address `hemi://app/`. Xcode copies that folder from
/// `companion/src/hemi/site` on every build (`get-models.sh`).
final class SiteFiles: NSObject, WKURLSchemeHandler {
    private static let kinds = [
        "html": "text/html", "js": "text/javascript", "css": "text/css", "svg": "image/svg+xml",
        "png": "image/png", "json": "application/json",
    ]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let root = Bundle.main.resourceURL?.appendingPathComponent("Site") else {
            return task.didFailWithError(URLError(.badURL))
        }
        var path = url.path.isEmpty || url.path == "/" ? "/app.html" : url.path
        if (path as NSString).pathExtension.isEmpty { path += ".html" }
        let file = root.appendingPathComponent(path).standardizedFileURL
        // Never step outside the Site folder.
        guard file.path.hasPrefix(root.standardizedFileURL.path), let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let kind = Self.kinds[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let response = HTTPURLResponse(
            url: url, statusCode: 200, httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": kind + (kind.hasPrefix("text/") ? "; charset=utf-8" : ""),
                "Content-Length": String(data.count),
                "Cache-Control": "no-store",
            ])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
