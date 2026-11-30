import DistortionWavesKit
import SwiftUI
import UIKit
import WebKit

// Distortion waves (libraries.dev/waves) for momo's web app.
//
// The kit is SwiftUI only, and its shaders cannot draw a web view. So the wave
// runs between two pictures of the web view:
//
// 1. "start": take a picture of the page and put it on top. Nothing seems to change.
// 2. The page changes screen under the picture.
// 3. "reveal": take a second picture and run the wave from the first to the second.
// 4. When the wave ends, or the user taps, the pictures go and the live page shows.
//
// The page talks to this file with
// window.webkit.messageHandlers.momoWave.postMessage({ cmd, ... }), from
// src/lib/wave.ts. main.mm calls MomoWave.install() at launch.

@MainActor
@objc(MomoWave)
final class MomoWave: NSObject {
    private static var bridges: [WaveBridge] = []

    /// Watches for the app's window and attaches the message handler to its web view.
    @objc static func install() {
        NotificationCenter.default.addObserver(forName: UIWindow.didBecomeKeyNotification, object: nil, queue: .main) { note in
            guard let window = note.object as? UIWindow else { return }
            MainActor.assumeIsolated { attach(in: window, triesLeft: 20) }
        }
    }

    /// The web view can appear a moment after the window: look again, at most 20 times, 0.25 s apart.
    private static func attach(in window: UIWindow, triesLeft: Int) {
        guard let webView = findWebView(in: window) else {
            guard triesLeft > 0 else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                MainActor.assumeIsolated { attach(in: window, triesLeft: triesLeft - 1) }
            }
            return
        }
        guard !bridges.contains(where: { $0.webView === webView }) else { return }
        let bridge = WaveBridge(webView: webView)
        webView.configuration.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "momoWave")
        bridges.append(bridge)
    }

    private static func findWebView(in view: UIView) -> WKWebView? {
        if let web = view as? WKWebView { return web }
        for sub in view.subviews {
            if let web = findWebView(in: sub) { return web }
        }
        return nil
    }
}

/// One web view's wave: the picture on top, and the messages that drive it.
@MainActor
final class WaveBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var webView: WKWebView?
    private var overlay: UIHostingController<WaveOverlay>?
    private var model: WaveModel?
    /// Takes the picture away if the page never sends "reveal".
    private var revealTimer: Timer?

    /// Longest wait between "start" and "reveal".
    private static let revealTimeout: TimeInterval = 3

    init(webView: WKWebView) {
        self.webView = webView
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            return replyHandler(nil, "momoWave: a message needs a cmd")
        }
        switch cmd {
        case "start":
            start(body, reply: replyHandler)
        case "reveal":
            replyHandler(reveal(), nil)
        case "cancel":
            close(fade: 0.15)
            replyHandler(true, nil)
        default:
            replyHandler(nil, "momoWave: unknown cmd \(cmd)")
        }
    }

    // MARK: Steps

    private func start(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        close(fade: 0)
        guard let webView, let host = webView.superview, UIAccessibility.isReduceMotionEnabled == false else {
            // No wave: the page changes at once.
            return reply(false, nil)
        }
        let picture = Self.picture(of: webView, afterUpdates: false)
        let model = WaveModel(
            before: picture,
            source: rect(body["source"], in: webView) ?? CGRect(x: webView.bounds.midX - 40, y: webView.bounds.maxY - 120, width: 80, height: 80),
            focus: point(body["focus"], in: webView),
            style: Self.style(type: body["style"] as? String, palette: body["palette"] as? String),
            background: webView.backgroundColor ?? .systemBackground
        )
        model.onDone = { [weak self] in self?.close(fade: 0.2) }

        let controller = UIHostingController(rootView: WaveOverlay(model: model))
        controller.view.backgroundColor = .clear
        controller.safeAreaRegions = []
        controller.view.frame = webView.frame
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.insertSubview(controller.view, aboveSubview: webView)
        controller.view.layoutIfNeeded()
        overlay = controller
        self.model = model

        revealTimer = Timer.scheduledTimer(withTimeInterval: Self.revealTimeout, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.close(fade: 0.15) }
        }
        // Answer once the picture is on screen, so the page changes only under it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.034) {
            reply(true, nil)
        }
    }

    private func reveal() -> Bool {
        guard let webView, let model, overlay != nil, !model.isRevealed else { return false }
        revealTimer?.invalidate()
        revealTimer = nil
        // The overlay is a sibling of the web view, so it is not in this picture.
        model.after = Self.picture(of: webView, afterUpdates: true)
        model.isRevealed = true
        return true
    }

    private func close(fade: TimeInterval) {
        revealTimer?.invalidate()
        revealTimer = nil
        guard let controller = overlay else { return }
        overlay = nil
        model = nil
        let view = controller.view!
        view.isUserInteractionEnabled = false
        guard fade > 0 else { return view.removeFromSuperview() }
        UIView.animate(withDuration: fade, animations: { view.alpha = 0 }, completion: { _ in view.removeFromSuperview() })
    }

    // MARK: Helpers

    private static func picture(of view: UIView, afterUpdates: Bool) -> UIImage {
        let format = UIGraphicsImageRendererFormat(for: view.traitCollection)
        format.opaque = true
        return UIGraphicsImageRenderer(bounds: view.bounds, format: format).image { context in
            (view.backgroundColor ?? .systemBackground).setFill()
            context.fill(view.bounds)
            view.drawHierarchy(in: view.bounds, afterScreenUpdates: afterUpdates)
        }
    }

    /// The page sends positions in page pixels (getBoundingClientRect plus the scroll position).
    private func point(_ value: Any?, in webView: WKWebView) -> CGPoint? {
        guard let p = value as? [String: Any], let x = (p["x"] as? NSNumber)?.doubleValue, let y = (p["y"] as? NSNumber)?.doubleValue else { return nil }
        let scroll = webView.scrollView
        return scroll.convert(CGPoint(x: x * scroll.zoomScale, y: y * scroll.zoomScale), to: webView)
    }

    private func rect(_ value: Any?, in webView: WKWebView) -> CGRect? {
        guard let r = value as? [String: Any], let origin = point(r, in: webView),
              let w = (r["width"] as? NSNumber)?.doubleValue, let h = (r["height"] as? NSNumber)?.doubleValue else { return nil }
        let zoom = webView.scrollView.zoomScale
        return CGRect(origin: origin, size: CGSize(width: w * zoom, height: h * zoom))
    }

    private static func style(type: String?, palette: String?) -> DistortionWaveStyle {
        var style = DistortionWaveStyle(type: DistortionWaveType(rawValue: type ?? "") ?? .vertical)
        switch palette {
        case "green": style.palette = .green
        case "ocean": style.palette = .ocean
        case "sunset": style.palette = .sunset
        case "mono": style.palette = .mono
        case "colorful": style.palette = .colorful
        default: break
        }
        // The page under the wave is a still picture, so the colour on the
        // edges leaves sooner than the kit's default: about 2.5 s in all, not 4.
        style.rimFade = min(style.rimFade, 1.6)
        style.hairlineFade = min(style.hairlineFade, 1.6)
        style.particleLife = min(style.particleLife, 2.0)
        return style
    }
}

/// What the overlay shows. "start" sets the first picture; "reveal" sets the second and flips isRevealed.
@MainActor
final class WaveModel: ObservableObject {
    let before: UIImage
    let source: CGRect
    let focus: CGPoint?
    let style: DistortionWaveStyle
    let background: UIColor
    @Published var after: UIImage?
    @Published var isRevealed = false
    var onDone: (() -> Void)?

    init(before: UIImage, source: CGRect, focus: CGPoint?, style: DistortionWaveStyle, background: UIColor) {
        self.before = before
        self.source = source
        self.focus = focus
        self.style = style
        self.background = background
    }
}

struct WaveOverlay: View {
    @ObservedObject var model: WaveModel

    var body: some View {
        DistortionWave(isRevealed: model.isRevealed, source: model.source, focus: model.focus, style: model.style, onFinish: { model.onDone?() }) {
            screen(model.before)
        } revealed: {
            // Until "reveal", both sides show the first picture (the kit draws them once ahead, to warm its shaders).
            screen(model.after ?? model.before)
        }
        .ignoresSafeArea()
        .contentShape(Rectangle())
        // A tap ends the wave early: the live page is under it.
        .onTapGesture { model.onDone?() }
    }

    private func screen(_ image: UIImage) -> some View {
        Image(uiImage: image)
            .resizable()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(uiColor: model.background))
    }
}
