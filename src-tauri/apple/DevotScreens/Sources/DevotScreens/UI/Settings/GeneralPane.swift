import SwiftUI

/// General: App Language, App Lock and Default Notebook.
struct GeneralPane: View {
    let store: SettingsStore
    let router: SettingsRouter
    @State private var language = AppLanguage()

    var body: some View {
        let choices =
            [Choice(value: .null, title: L10n.generalSettingsNoNotebook())]
            + store.notebooks.map { Choice(value: .string($0.id), title: $0.name, depth: $0.depth) }
        let current = store.editor["defaultNotebook"] ?? .null
        Form {
            Section {
                NavigationRow(title: L10n.generalSettingsLanguage(), value: AppLanguage.title(language.chosen)) {
                    router.push(
                        SettingsHosting(
                            title: L10n.generalSettingsLanguage(),
                            ChoicePage(
                                store: store,
                                choices: AppLanguage.choices.map { Choice(value: .string($0), title: AppLanguage.title($0)) },
                                footer: L10n.generalSettingsLanguageHint(),
                                selected: { [language] in .string(language.chosen) },
                                choose: { [language] in language.choose($0.string ?? "system") })))
                }
            } header: {
                Header(L10n.generalSettingsLanguageGroup())
            }
            if let lock = store.appLock {
                Section {
                    ToggleRow(
                        title: L10n.generalSettingsAppLock(),
                        detail: lock.failed ? L10n.generalSettingsAppLockFailed() : L10n.phoneAppLockHint(),
                        isOn: lock.enabled, set: { lock.authenticate(change: $0) }
                    )
                    .disabled(lock.busy)
                } header: {
                    Header(L10n.generalSettingsPrivacy())
                }
            }
            Section {
                NavigationRow(
                    title: L10n.generalSettingsDefaultNotebook(),
                    value: choices.first { $0.value == current }?.title ?? L10n.generalSettingsNoNotebook()
                ) {
                    router.push(
                        SettingsHosting(
                            title: L10n.generalSettingsDefaultNotebook(),
                            ChoicePage(
                                store: store, choices: choices, footer: L10n.phoneSettingsDefaultNotebookFooter(),
                                selected: { [store] in store.editor["defaultNotebook"] ?? .null },
                                choose: { [store] in store.setEditor("defaultNotebook", $0) })))
                }
            } header: {
                Header(L10n.generalSettingsDefaults())
            }
        }
        .settingsPage(store)
    }
}
