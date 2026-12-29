import type { messages as en } from '../en/widget'

export const messages: Record<keyof typeof en, string> = {
  'widget.today.name': '今天的笔记',
  'widget.today.description': '在 Devot 中打开今天的笔记。',
  'widget.today.label': '今天',
  'widget.today.title': '打开今天的笔记',
  'widget.note.title': '笔记快捷方式',
  'widget.note.description': '通过 Devot 链接打开指定笔记。',
  'widget.note.link': '笔记链接 (devot://note/…)',
  'widget.note.caption': '显示名称',
  'widget.note.setup': '编辑小组件并粘贴笔记链接。',
}
