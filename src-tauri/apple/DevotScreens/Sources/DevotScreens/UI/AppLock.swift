import LocalAuthentication
import Observation
import SwiftUI
import UIKit

/// Device-local. A separate window also covers sheets presented over the tabs and the web editor.
@MainActor
@Observable
final class AppLock {
    static let key = "DevotAppLock"
    private let defaults: UserDefaults
    private(set) var enabled: Bool
    private(set) var locked: Bool
    private(set) var failed = false
    private var pending: UUID?
    private var change: Bool?
    private var context: LAContext?
    private weak var content: UIWindow?
    private var cover: UIWindow?
    var busy: Bool { pending != nil }

    init(defaults: UserDefaults) {
        self.defaults = defaults
        let stored = defaults.bool(forKey: Self.key)
        enabled = stored
        locked = stored
    }

    func protect(_ window: UIWindow?) {
        content = window
        if locked { conceal() }
    }

    func leave(background: Bool) {
        // The system prompt can deactivate the scene. Only a real departure cancels that prompt.
        if background {
            pending = nil
            context?.invalidate()
            context = nil
        }
        guard enabled else { return }
        locked = true
        conceal()
    }

    func authenticate(change: Bool? = nil) {
        guard let attempt = begin(change: change) else { return }
        let prompt = LAContext()
        context = prompt
        let reason = change == nil ? L10n.phoneAppLockUnlock() : L10n.phoneAppLockChange()
        prompt.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { [weak self] success, _ in
            Task { @MainActor in self?.finish(attempt, success: success) }
        }
    }

    func begin(change: Bool? = nil) -> UUID? {
        guard !busy, locked == (change == nil) else { return nil }
        failed = false
        self.change = change
        pending = UUID()
        return pending
    }

    func finish(_ attempt: UUID, success: Bool) {
        guard pending == attempt else { return }
        pending = nil
        context = nil
        failed = !success
        guard success else { return }
        if let change {
            defaults.set(change, forKey: Self.key)
            enabled = change
        }
        locked = false
        guard let cover else { return }
        cover.isHidden = true
        self.cover = nil
        content?.accessibilityElementsHidden = false
        content?.isUserInteractionEnabled = true
        content?.makeKey()
    }

    private func conceal() {
        if let cover {
            cover.makeKey()
            return
        }
        guard let content, let scene = content.windowScene else { return }
        content.endEditing(true)
        content.accessibilityElementsHidden = true
        content.isUserInteractionEnabled = false
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.backgroundColor = Tokens.Color.phoneBackground
        window.rootViewController = UIHostingController(rootView: LockedScreen(lock: self))
        cover = window
        window.makeKeyAndVisible()
    }
}

private struct LockedScreen: View {
    let lock: AppLock

    var body: some View {
        VStack(spacing: Tokens.Space.space7) {
            Image(systemName: "lock.fill").font(.largeTitle).accessibilityHidden(true)
            Button(L10n.phoneAppLockUnlock()) { lock.authenticate() }
                .buttonStyle(.borderedProminent)
                .disabled(lock.busy)
            if lock.failed { Text(L10n.generalSettingsAppLockFailed()).settingsDetail() }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(Tokens.Color.phoneBackground))
    }
}
