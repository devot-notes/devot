import { messages as pluginSettings } from './pluginSettings.ts'

export const prefixes = ['integrations', 'mcpAccess', 'httpApi', 'plugins', 'deepLink']

export const startup = {
  'integrations.grok': 'Grok Bot',
  'integrations.grokOpen': 'Open Devot',
  'integrations.grokBrowserHint':
    'On the Mac with your library, open Devot to choose a notebook. Only approve a connection you just started in Grok Bot.',
  'integrations.grokPageTitle': 'Connect Grok Bot',
  'integrations.grokPageAccent': 'to your Devot.',
  'integrations.grokPageAdds': 'Grok Bot can add articles to one notebook you choose.',
  'integrations.grokPageSealed':
    'Each article is encrypted so only your Mac can read it, and waits at most seven days for Devot to collect it.',
  'integrations.grokPageNotes': 'It cannot read, edit or delete your notes.',
  'integrations.grokPageNext':
    'After you allow it in Devot, your browser returns to Grok Bot. You can then close this page.',
  'integrations.grokExpiredTitle': 'This link',
  'integrations.grokExpiredAccent': 'has expired.',
  'integrations.grokExpiredBody':
    'Each connection link works once, within five minutes. Start connecting again from Grok Bot.',
  'integrations.grokRedirectTitle': 'This callback',
  'integrations.grokRedirectAccent': 'is not registered.',
  'integrations.grokRedirectBody':
    'The publisher of this Devot gateway registers the callback address below, then you can connect again.',
  'integrations.grokConsent':
    'Allow Grok Bot to add articles to this notebook. Devot’s gateway seals each article so only this Mac can read it, and keeps it until this Mac collects it, for at most seven days. Grok cannot read, edit or delete existing notes.',
  'integrations.grokIdle':
    'Add Devot in Grok Bot, then authorize it on this Mac. Articles wait, encrypted, until Devot is open on this Mac.',
  'integrations.grokUnavailable':
    'This build of Devot cannot connect Grok Bot. Install the Devot release, then connect again.',
  'integrations.grokAllow': 'Allow',
  'integrations.grokPairing': 'Finish authorizing in your browser.',
  'integrations.grokChoose': 'Choose a notebook',
  'integrations.grokPrerequisite':
    'Under AI Tools, enable Read and Write and allow at least one notebook. Then return here to authorize Grok.',
  'integrations.grokRevoking': 'Disconnected on this Mac. Waiting to confirm revocation with Grok.',
  'integrations.grokListing': 'Add in Grok Bot',
  'integrations.grokBook': 'Reading notebook',
  'integrations.grokConnected': 'Authorized notebook: {book}',
  'integrations.grokWaitingOne': '{count} article is waiting to be saved.',
  'integrations.grokWaitingOther': '{count} articles are waiting to be saved.',
  'integrations.grokUnsaved': 'An article could not be saved. Devot will try again.',
  'integrations.grokFailed':
    'Could not complete the connection. Check AI write access and try again.',
  'integrations.workbuddy': 'WorkBuddy',
  'integrations.codebuddy': 'CodeBuddy',
  'integrations.cursor': 'Cursor',
  'integrations.gemini': 'Gemini CLI',
  'integrations.qwenwork': 'QwenWork',
  'integrations.githubcopilot': 'GitHub Copilot',
  'integrations.opencode': 'OpenCode',
  'integrations.qwenImport':
    'In QwenWork, go to Extensions → Connectors → Add → Paste JSON configuration. Import the configuration and enable Devot.',
  'integrations.copilotImport':
    'In VS Code, run “MCP: Open User Configuration”. Merge the devot entry into servers in mcp.json and start it. Keep your other entries.',
  'integrations.opencodeImport':
    'Run the copied command in Terminal to register Devot for your user. Start a new OpenCode session.',
  'integrations.importChoose': 'Copy and Choose Notebooks',
  'integrations.guideEnableImport':
    'This also turns on AI Tools for all configured clients. Devot will not edit this client’s files.',
  'integrations.finishImport':
    'Copied. Finish setup in the app, then send this prompt to verify access.',
  'integrations.guide': 'Connect AI',
  'integrations.guideIntro': 'Choose your app, then choose which notebooks it can use.',
  'integrations.guideWrite': 'Allow writing',
  'integrations.guideSharing':
    'All AI tools and the local HTTP API share this notebook list. Sub-notebooks need separate approval. The permission above applies to all MCP clients.',
  'integrations.guideNext': 'Connect and Choose Notebooks',
  'integrations.guideBooks': 'Choose Notebooks',
  'integrations.guideRestart':
    'Configuration saved. Reopen {client} and send this prompt to verify access.',
  'integrations.guideSession':
    'Configuration saved. Start a new session in {client} and send this prompt to verify access.',
  'integrations.guidePrompt': 'Please list the Devot notebooks I have shared with you.',
  'integrations.guideCopy': 'Copy Test Prompt',
  'integrations.guideCopied': 'Copied',
  'integrations.guideEnable':
    'This client is configured. Turning on AI Tools restores access for all configured clients.',
  'integrations.guideClose': 'Close',
  'integrations.guideRefresh': 'Check Again',
  'integrations.title': 'Integrations',
  'integrations.detail':
    'Connect the app where you want to use your notes. You choose which notebooks it can access. No writing model or API key is needed here.',
  'integrations.openWriting': 'Set up writing assistance',
  'integrations.clientsHint':
    'Choose Connect to review the setup before anything changes. Then choose notebooks and permissions under AI Tools.',
  'integrations.chooseShared': 'Choose notebooks to share',
  'integrations.configuredNoBooks': 'An app is connected, but no notebooks are shared yet.',
  'integrations.reviewAccess': 'Review access settings',
  'integrations.connectedCli': '{client} is connected. Start a new session to use Devot.',
  'integrations.temporary':
    'Devot is running from a disk image or a temporary copy. Move it to Applications and open it again before connecting a client.',
  'integrations.setupFailed': 'Devot could not read the client configurations.',
  'integrations.noAiAccess':
    'No notebook allows AI access yet, so AI tools see no notes. Use Choose\u2026 in the Notebooks row, or right-click a notebook in the sidebar and choose Allow AI Access.',
  'integrations.noNotebooks':
    'Devot has no notebooks yet, so AI tools see no notes. Create one in the sidebar, then turn on Allow AI Access; an AI tool can also create one with create_notebook.',
  'integrations.claudeCode': 'Claude Code',
  'integrations.antigravity': 'Antigravity CLI (agy)',
  'integrations.agyMissing':
    'Install the Antigravity CLI to connect or remove an existing connection.',
  'integrations.agyDisabled': 'Disabled in Antigravity',
  'integrations.agyHint': 'Or register Devot with the Antigravity CLI in Terminal.',
  'integrations.agyConfirm':
    'Devot runs this command to register its MCP server with Antigravity. Start a new agy session to use it.',
  'integrations.agyRemove':
    'Devot runs agy mcp remove devot. Other Antigravity servers are not changed.',
  'integrations.claudeCodeHint': 'Or run this command in Terminal.',
  'integrations.codex': 'Codex',
  'integrations.codexHint': 'Or add this to ~/.codex/config.toml.',
  'integrations.claudeDesktop': 'Claude Desktop',
  'integrations.claudeDesktopHint':
    'Or add this to claude_desktop_config.json, or install Devot as an extension; use one of these, not both.',
  'integrations.json': 'Other MCP Clients',
  'integrations.jsonHint': 'Add this to the client\u2019s MCP configuration file (mcpServers).',
  'integrations.copy': 'Copy',
  'integrations.copyLabel': 'Copy the {client} configuration',
  'integrations.copied': 'The {client} configuration was copied.',
  'integrations.copyFailed': 'The configuration could not be copied.',
  'integrations.stateNotConnected': 'Not connected',
  'integrations.stateConnected': 'Connected',
  'integrations.stateStale': 'Points at a copy of Devot that has moved',
  'integrations.stateOther': 'Has a devot entry this Devot did not write',
  'integrations.stateUnreadable': 'Its file cannot be changed safely; set it up by hand',
  'integrations.connect': 'Connect',
  'integrations.reconnect': 'Reconnect',
  'integrations.replace': 'Replace',
  'integrations.disconnect': 'Disconnect',
  'integrations.cancel': 'Cancel',
  'integrations.changeLabel': '{action} {client}',
  'integrations.confirmConnect': 'Connect {client}?',
  'integrations.confirmConnectDetail':
    'Devot adds this to {path}. Everything else in the file stays, and the file as it is now is kept at {backup}.',
  'integrations.confirmCreateDetail': 'Devot creates {path} with this in it.',
  'integrations.confirmCliConnectDetail':
    'Devot runs this command, so Claude Code adds Devot to {path} itself. Claude Code can stay open; start a new session to use Devot.',
  'integrations.confirmCliDisconnectDetail':
    'Devot runs claude mcp remove --scope user devot, so Claude Code removes only Devot\u2019s entry from {path} itself. Claude Code can stay open.',
  'integrations.confirmRunning':
    'If {client} is running it may rewrite this file at any time: quit it first. Devot leaves the file alone if it changed since this was shown.',
  'integrations.confirmAccessOn':
    'This turns on Allow AI Tools. Notebooks stay closed to AI until you allow them yourself.',
  'integrations.confirmProcess':
    'While {client} is open, it keeps a small Devot process (devot --cli mcp) running to reach your notes. It ends when {client} quits or you disconnect it here.',
  'integrations.confirmBackground':
    'When {client} asks and Devot is not open, Devot may start in the background with no window. You can quit it from its menu bar icon, and turn this off under AI Tools.',
  'integrations.confirmDisconnect': 'Disconnect {client}?',
  'integrations.confirmDisconnectDetail':
    'Devot removes only its devot entry from {path}. Everything else in the file stays, and the file as it is now is kept at {backup}.',
  'integrations.connected':
    '{client} is connected. Restart it if it is running, then ask it to list your Devot notebooks.',
  'integrations.disconnected': '{client} is disconnected. Restart it if it is running.',
  'integrations.changeFailed': 'Setup did not finish. Check the client status before trying again.',
  'integrations.extensionOpened': 'Devot was opened as an extension. Continue in Claude Desktop.',
  'integrations.extensionFailed': 'The extension could not be opened. Is Claude Desktop installed?',
  'mcpAccess.title': 'AI Tools',
  'mcpAccess.enabled': 'Allow AI Tools',
  'mcpAccess.enabledHint': 'Let AI tools read and change notes in notebooks you allow.',
  'mcpAccess.scope': 'Access',
  'mcpAccess.read': 'Read Only',
  'mcpAccess.readWrite': 'Read and Write',
  'mcpAccess.backgroundStart': 'Start in the Background',
  'mcpAccess.backgroundStartHint':
    'When an AI tool asks and Devot is closed, Devot opens without a window. Quit it from the menu bar at any time.',
  'mcpAccess.runningBackground': 'Running in the background for AI tools.',
  'mcpAccess.runningNormal': 'Open as usual.',
  'mcpAccess.quit': 'Quit Devot',
  'mcpAccess.keychainWaiting':
    'macOS is asking whether Devot may use its keychain item. Choose Allow in that dialog, and AI tools can reach Devot.',
  'mcpAccess.notReachable': 'AI tools cannot reach Devot now.',
  'mcpAccess.loadFailed': 'The AI Tools settings could not be read.',
  'mcpAccess.saveFailed': 'The AI Tools settings could not be changed.',
  'mcpAccess.quitFailed': 'Devot could not quit.',
  'integrations.clientsTitle': 'App Connectors (MCP)',
  'integrations.byHand': 'Set Up by Hand',
  'integrations.installExtension': 'Install Extension',
  'mcpAccess.notebooks': 'Notebooks',
  'mcpAccess.chooseNotebooks': 'Choose\u2026',
  'mcpAccess.status': 'Status',
  'mcpAccess.footnote':
    'A Devot started in the background quits by itself after 10 minutes without a request. With Start in the Background off, AI tools get an error until you open Devot.',
  'httpApi.title': 'Local HTTP API',
  'httpApi.detail':
    'Scripts and other apps on this Mac can read and write notes through a local HTTP API while Devot runs. They see only notebooks with Allow AI Access on, and every request needs the token.',
  'httpApi.enabled': 'Allow Local HTTP API',
  'httpApi.enabledHint': 'Only apps on this Mac can reach it. Off by default.',
  'httpApi.noKeychain': 'Needs the keychain, which this build of Devot cannot use.',
  'httpApi.port': 'Port',
  'httpApi.portHint': 'Devot listens on this port while the API is on.',
  'httpApi.listening': 'Listening on 127.0.0.1:{port}.',
  'httpApi.notListening': 'Not listening. Try another port.',
  'httpApi.access': 'Token Access',
  'httpApi.accessHint': 'Changing it makes a new token; the old one stops working.',
  'httpApi.read': 'Read Only',
  'httpApi.readWrite': 'Read and Write',
  'httpApi.token': 'Token',
  'httpApi.tokenHint':
    'Send it as a bearer token. It is kept in the keychain; a new token replaces it at once.',
  'httpApi.showToken': 'Show',
  'httpApi.hideToken': 'Hide',
  'httpApi.copyToken': 'Copy',
  'httpApi.newToken': 'New Token',
  'httpApi.tokenMade': 'A new token was made.',
  'httpApi.tokenCopied': 'The token was copied.',
  'httpApi.example': 'Try it in Terminal, with the token in DEVOT_TOKEN:',
  'httpApi.loadFailed': 'The local HTTP API settings could not be read.',
  'httpApi.saveFailed': 'The local HTTP API settings could not be saved.',
  'httpApi.tokenFailed': 'The token could not be read or made.',
  'httpApi.copyFailed': 'The token could not be copied.',
  'deepLink.noteNotFound': 'The linked note could not be found.',
  'deepLink.commandUnavailable': 'That command can\u2019t run right now.',
  'deepLink.importFailed': 'The Markdown files from the command line could not be imported.',
  'deepLink.licenceInvalid': 'The license in the link could not be added. {problem}',
  'deepLink.licenceFailed': 'The license in the link could not be added.',
  'deepLink.licenceAdded':
    'The license for {licensee} was added. Editing, sync and AI are unlocked.',
  'deepLink.licenceAddedLocked':
    'The license for {licensee} was added, but it does not unlock Devot. Settings > License says why.',
  'deepLink.licenceSame': 'This license is already on this device.',
  'plugins.title': 'Plugins',
  'plugins.permissions': 'It can:',
  'plugins.reviewAsks': 'It asks to:',
  'plugins.drawingEdit': 'Edit',
  'plugins.drawingFailed': 'The plugin could not draw this block.',
  'plugins.drawingLabel': 'Drawing from a plugin',
  'plugins.drawingKeptStale': 'This drawing updates on a Mac where its plugin is installed.',
  'plugins.permission.note.read': 'Read the open note while you use it',
  'plugins.permission.note.edit': 'Change the open note while you use it',
  'plugins.permission.commands': 'Add commands to the command palette',
  'plugins.permission.menus': 'Add items to the Plugins menu',
  'plugins.permission.keymaps': 'Give its commands keyboard shortcuts',
  'plugins.permission.preview': 'Draw code blocks of its languages in the preview',
  'plugins.permission.import': 'Import files you pick in its formats',
  'plugins.permission.export': 'Export the open note in its formats',
  'plugins.permission.storage': 'Keep its own data on this Mac',
  'plugins.permission.notesRead':
    'Read all your notes and notebooks, outside Templates and the Trash',
  'plugins.permission.themes': 'Add color themes to Settings > Appearance',
  'plugins.settingsLabel': '{name} settings',
  'plugins.settingFailed': 'The setting could not be changed.',
  'plugins.importAs': 'Import {title}…',
  'plugins.exportAs': 'Export Note as {title}…',
  'plugins.panelClose': 'Close',
  'plugins.failed': '{name} could not finish.',
  'plugins.importedWithSkips': 'Imported {notes} notes; {skipped} items skipped.',
  'plugins.showSkipped': 'Show Skipped',
  'plugins.skippedTitle': 'Skipped import items',
  'plugins.skippedContent': 'Note content',
  'plugins.skippedNote': 'In note “{title}”',
  'plugins.trialEnded':
    'Your Devot trial has ended, so a plugin cannot change notes. Add a license in Settings > License.',
} as const

export const messages = /* @__PURE__ */ Object.assign({}, startup, pluginSettings)
