/**
 * The latest `limit` answers by key, kept while `keep` says so; an answer
 * still on its way is shared by everyone who asks for its key.
 */
export function keptAnswers<T>(limit: number, keep: (answer: T) => boolean) {
  const answers = new Map<string, Promise<T>>()
  const resolved = new Map<string, T>()
  const get = (key: string, ask: () => Promise<T>): Promise<T> => {
    const known = answers.get(key)
    if (known) {
      answers.delete(key)
      answers.set(key, known)
      return known
    }
    const answer = ask()
    answers.set(key, answer)
    if (answers.size > limit) {
      const oldest = answers.keys().next().value!
      answers.delete(oldest)
      resolved.delete(oldest)
    }
    const forget = () => {
      if (answers.get(key) === answer) {
        answers.delete(key)
        resolved.delete(key)
      }
    }
    answer.then((value) => {
      if (!keep(value)) forget()
      else if (answers.get(key) === answer) resolved.set(key, value)
    }, forget)
    return answer
  }
  return Object.assign(get, {
    has: (key: string | ((key: string) => boolean)) =>
      typeof key === 'string' ? answers.has(key) : [...answers.keys()].some(key),
    peek: (key: string): T | undefined => resolved.get(key),
  })
}
