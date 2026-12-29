import marks from '../../../../design/icons/agent-marks.json'

import workbuddy from '../../../../design/icons/agents/workbuddy-color.svg?url'
import codebuddy from '../../../../design/icons/agents/codebuddy-color.svg?url'
import qwenwork from '../../../../design/icons/agents/qwen-color.svg?url'
import gemini from '../../../../design/icons/agents/gemini-color.svg?url'
import codex from '../../../../design/icons/agents/codex-color.svg?url'
import claude from '../../../../design/icons/agents/claude-color.svg?url'
import claudeCode from '../../../../design/icons/agents/claudecode-color.svg?url'
import antigravity from '../../../../design/icons/agents/antigravity-color.svg?url'
const colored = { workbuddy, codebuddy, qwenwork, gemini, codex, claude, claudeCode, antigravity }
export type MarkName = keyof typeof marks | keyof typeof colored

export function ProductMark({ name }: { name: MarkName }) {
  return (
    <svg
      className="icon-svg icon-md"
      data-agent-mark={name}
      viewBox="0 0 24 24"
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden="true"
    >
      {name in colored ? (
        <image href={colored[name as keyof typeof colored]} width="24" height="24" />
      ) : (
        <path d={marks[name as keyof typeof marks]} />
      )}
    </svg>
  )
}
