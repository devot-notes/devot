import type { messages as en } from '../en/browserExtensions'

export const messages: Record<keyof typeof en, string> = {
  'browserExtensions.clipper': '网页剪藏',
  'browserExtensions.connectionHint': '此连接独立于本地 HTTP API。',
  'browserExtensions.disconnect': '断开连接',
  'browserExtensions.pairTitle': '连接网页剪藏扩展？',
  'browserExtensions.pairDetail':
    '请确认扩展中显示的代码为 {pairingCode}。扩展可以查看笔记本名称和保存新剪藏，不能读取笔记内容。此连接会替换之前的剪藏连接。',
  'browserExtensions.connect': '连接',
  'browserExtensions.connected': '网页剪藏扩展已连接。',
  'browserExtensions.connectFailed': '无法连接网页剪藏扩展。请确认端口 27485 未被占用，然后重试。',
  'browserExtensions.title': '浏览器扩展',
  'browserExtensions.hint':
    '只有已注册的扩展可以使用此 API。请从剪藏设置中拷贝来源地址。更改会立即生效。',
  'browserExtensions.empty': '尚未注册浏览器扩展。',
  'browserExtensions.origin': '扩展来源地址',
  'browserExtensions.placeholder': 'chrome-extension://\u2026 或 moz-extension://\u2026',
  'browserExtensions.add': '添加扩展',
  'browserExtensions.remove': '移除',
  'browserExtensions.removeOrigin': '移除 {origin}',
  'browserExtensions.invalid': '最多输入八个扩展来源地址，不能包含末尾斜杠、路径或端口。',
}
