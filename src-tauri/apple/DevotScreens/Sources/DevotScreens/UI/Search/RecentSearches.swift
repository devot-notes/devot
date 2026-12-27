import Foundation

/// This iPhone's own recent searches: search terms are note content in spirit, so they are neither
/// synced nor logged.
final class RecentSearches {
    static let key = "devot.phone.recentSearches"
    static let limit = 6
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var queries: [String] {
        let stored = defaults.array(forKey: Self.key) ?? []
        var result: [String] = []
        for case let value as String in stored {
            let clean = value.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty, !result.contains(clean) else { continue }
            result.append(clean)
            if result.count == Self.limit { break }
        }
        return result
    }

    func clear() {
        defaults.removeObject(forKey: Self.key)
    }

    func remove(_ query: String) {
        let remaining = queries.filter { $0 != query }
        if remaining.isEmpty { clear() }
        else { defaults.set(remaining, forKey: Self.key) }
    }

    func remember(_ query: String) {
        let clean = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        let next = [clean] + queries.filter { $0 != clean }
        defaults.set(Array(next.prefix(Self.limit)), forKey: Self.key)
    }
}
