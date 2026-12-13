import XCTest

@testable import DevotScreens

@MainActor
final class AppLockTests: XCTestCase {
    func testChangingTheSettingRequiresConfirmationAndLaunchStartsLocked() throws {
        let defaults = UserDefaults(suiteName: "AppLockTests")!
        defaults.removePersistentDomain(forName: "AppLockTests")
        defer { defaults.removePersistentDomain(forName: "AppLockTests") }
        let lock = AppLock(defaults: defaults, sceneIsActive: { _ in true })
        XCTAssertFalse(lock.enabled)
        lock.leave(background: true)
        XCTAssertFalse(lock.locked)
        let first = try XCTUnwrap(lock.begin(change: true))
        XCTAssertNil(lock.begin(change: true))
        lock.finish(first, success: false)
        XCTAssertFalse(lock.enabled)
        let retry = try XCTUnwrap(lock.begin(change: true))
        lock.finish(retry, success: true)
        XCTAssertTrue(lock.enabled)
        XCTAssertFalse(lock.locked)
        let next = AppLock(defaults: defaults, sceneIsActive: { _ in true })
        XCTAssertTrue(next.locked)
        XCTAssertNil(next.begin(change: false))
        let unlock = try XCTUnwrap(next.begin())
        next.leave(background: false)  // The system prompt can deactivate the scene.
        next.finish(unlock, success: true)
        XCTAssertFalse(next.locked)
        let disable = try XCTUnwrap(next.begin(change: false))
        next.finish(disable, success: true)
        XCTAssertFalse(AppLock(defaults: defaults).enabled)
    }

    func testBackgroundInvalidatesPendingReplyAndCancellationAllowsRetry() throws {
        let defaults = UserDefaults(suiteName: "AppLockBackgroundTests")!
        defaults.set(true, forKey: AppLock.key)
        defer { defaults.removePersistentDomain(forName: "AppLockBackgroundTests") }
        let lock = AppLock(defaults: defaults, sceneIsActive: { _ in true })
        let stale = try XCTUnwrap(lock.begin())
        lock.leave(background: true)
        let retry = try XCTUnwrap(lock.begin())
        lock.finish(stale, success: true)
        XCTAssertTrue(lock.locked)
        lock.finish(retry, success: false)
        XCTAssertTrue(lock.locked)
        let last = try XCTUnwrap(lock.begin())
        lock.finish(last, success: true)
        lock.leave(background: false)
        XCTAssertTrue(lock.locked)
    }

    func testInactiveSuccessWaitsForActivationAndBackgroundDiscardsIt() throws {
        let name = "AppLockDeferredTests"
        let defaults = UserDefaults(suiteName: name)!
        defaults.set(true, forKey: AppLock.key)
        defer { defaults.removePersistentDomain(forName: name) }
        var active = false
        let lock = AppLock(defaults: defaults, sceneIsActive: { _ in active })
        var unlocks = 0
        lock.onUnlock = { unlocks += 1 }

        let abandoned = try XCTUnwrap(lock.begin())
        lock.finish(abandoned, success: true)
        XCTAssertTrue(lock.locked)
        XCTAssertTrue(lock.busy)
        lock.activate()
        XCTAssertEqual(unlocks, 0)
        lock.leave(background: true)
        active = true
        lock.activate()
        XCTAssertTrue(lock.locked)

        active = false
        let retry = try XCTUnwrap(lock.begin())
        lock.finish(retry, success: true)
        XCTAssertEqual(unlocks, 0)
        active = true
        lock.activate()
        lock.activate()
        XCTAssertFalse(lock.locked)
        XCTAssertFalse(lock.busy)
        XCTAssertEqual(unlocks, 1)
    }
}
