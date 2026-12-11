import SwiftUI
import WebKit
import AVFoundation
import Combine

@MainActor
final class BrowserStore: ObservableObject {
    @Published var address = "https://www.youtube.com"
    @Published var pageTitle = "Tubeyube"
    @Published var isLoading = false
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var message = "Browse normally. Background playback depends on the website and iOS."

    let webView: WKWebView
    private var navigationDelegate: BrowserNavigationDelegate!

    init() {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        webView = WKWebView(frame: .zero, configuration: configuration)
        navigationDelegate = BrowserNavigationDelegate(store: self)
        webView.navigationDelegate = navigationDelegate
        do {
            // Standard iOS playback session. This is not a YouTube background-play bypass.
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [])
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {
            message = "Audio session setup: \(error.localizedDescription)"
        }
        load("https://www.youtube.com")
    }

    func loadAddress() {
        let input = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { return }
        let candidate: String
        if input.contains(" ") {
            let query = input.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? input
            candidate = "https://www.google.com/search?q=\(query)"
        } else if input.contains("://") {
            candidate = input
        } else if input.contains(".") {
            candidate = "https://\(input)"
        } else {
            let query = input.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? input
            candidate = "https://www.google.com/search?q=\(query)"
        }
        guard let url = URL(string: candidate),
              ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
              url.host != nil else {
            message = "That address is not valid."
            return
        }
        load(url.absoluteString)
    }

    func load(_ value: String) {
        guard let url = URL(string: value) else { return }
        address = value
        webView.load(URLRequest(url: url))
    }

    func goBack() { if webView.canGoBack { webView.goBack() } }
    func goForward() { if webView.canGoForward { webView.goForward() } }
    func reload() { webView.reload() }
    func stop() { webView.stopLoading() }
    func home() { load("https://www.youtube.com") }

    fileprivate func refreshState() {
        address = webView.url?.absoluteString ?? address
        pageTitle = webView.title ?? "Tubeyube"
        isLoading = webView.isLoading
        canGoBack = webView.canGoBack
        canGoForward = webView.canGoForward
    }
}

@MainActor
private final class BrowserNavigationDelegate: NSObject, WKNavigationDelegate {
    weak var store: BrowserStore?
    init(store: BrowserStore) { self.store = store }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        store?.refreshState()
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        store?.refreshState()
        store?.message = "Page loaded. Keep media visible and use the site's normal player controls."
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        store?.refreshState()
        store?.message = error.localizedDescription
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        store?.refreshState()
        store?.message = error.localizedDescription
    }
}

private struct BrowserSurface: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

struct ContentView: View {
    @StateObject private var browser = BrowserStore()
    @State private var showInfo = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 9) {
                Image(systemName: "waveform").font(.system(size: 23, weight: .bold)).foregroundStyle(.purple)
                Text("tubeyube").font(.system(size: 27, weight: .bold, design: .rounded))
                Spacer()
                Button { showInfo = true } label: {
                    Image(systemName: "info.circle").font(.title3).foregroundStyle(.white.opacity(0.75))
                }
            }.padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 10)

            HStack(spacing: 8) {
                Image(systemName: "lock.fill").font(.caption).foregroundStyle(.green)
                TextField("Search or enter website", text: $browser.address)
                    .font(.subheadline).textInputAutocapitalization(.never)
                    .keyboardType(.URL).autocorrectionDisabled()
                    .submitLabel(.go).onSubmit { browser.loadAddress() }
                Button { browser.loadAddress() } label: {
                    Image(systemName: "arrow.right.circle.fill").font(.title2).foregroundStyle(.purple)
                }
            }.padding(.horizontal, 12).padding(.vertical, 11)
                .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 13))
                .padding(.horizontal, 12).padding(.bottom, 9)

            ZStack(alignment: .top) {
                BrowserSurface(webView: browser.webView)
                if browser.isLoading {
                    ProgressView().tint(.purple).padding(8)
                        .background(.ultraThinMaterial, in: Capsule()).padding(.top, 8)
                }
            }

            HStack(spacing: 0) {
                browserButton("chevron.left", enabled: browser.canGoBack) { browser.goBack() }
                browserButton("chevron.right", enabled: browser.canGoForward) { browser.goForward() }
                browserButton("house", enabled: true) { browser.home() }
                browserButton(browser.isLoading ? "xmark" : "arrow.clockwise", enabled: true) {
                    if browser.isLoading { browser.stop() } else { browser.reload() }
                }
                browserButton("list.bullet", enabled: true) { showInfo = true }
            }.padding(.top, 9).padding(.bottom, 7).background(Color(red: 0.07, green: 0.06, blue: 0.12))
        }
        .background(Color(red: 0.04, green: 0.04, blue: 0.08))
        .preferredColorScheme(.dark)
        .alert("Tubeyube playback", isPresented: $showInfo) {
            Button("Got it", role: .cancel) {}
        } message: {
            Text("Tubeyube is now a native browser prototype. It uses iOS web playback and an audio session, but iOS and individual websites decide whether web media continues in the background. YouTube's rules prohibit third-party API clients from enabling background playback or separating audio from video. Tubeyube does not hide the player, extract audio, or block ads.")
        }
    }

    private func browserButton(_ symbol: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 18, weight: .medium))
                .foregroundStyle(enabled ? .white : .white.opacity(0.25))
                .frame(maxWidth: .infinity).contentShape(Rectangle())
        }.disabled(!enabled)
    }
}
