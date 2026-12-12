import { registerMessages, t } from './i18n'
import { messages } from './i18n/en/searchExamples'

registerMessages(messages)

const SYNTAX = [
  ['word  "a phrase"  \'a phrase\'', 'text'],
  ['title:  body:', 'part'],
  ['task:  task-todo:  task-done:', 'task'],
  ['line:(red blue)', 'line'],
  ['block:(red blue)', 'block'],
  ['section:(red blue)', 'section'],
  ['book:Name  in:Name', 'book'],
  ['tag:Name  #Name', 'tag'],
  ['status:Name  is:Name', 'status'],
  ['bookId:ID  tagId:ID', 'ids'],
  ['pinned:true  pinned:false', 'pinned'],
  ['-word  -book:  -tag:  -status:  -pinned:', 'exclude'],
] as const

export function SearchExamples() {
  return (
    <dl>
      {SYNTAX.map(([example, key]) => (
        <div key={key}>
          <dt>{example}</dt>
          <dd>{t(`search.help.${key}`)}</dd>
        </div>
      ))}
    </dl>
  )
}
