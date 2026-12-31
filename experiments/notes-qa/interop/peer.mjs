// Test-only second implementation. Consume V1 updates without normalizing text.
import W from 'ywasm'

export function open(seed) {
  const doc = new W.YDoc({})
  const body = doc.getText('body')
  W.applyUpdate(doc, seed, 'seed')
  return {
    value: () => body.toString(),
    receive(update) {
      W.applyUpdate(doc, update, 'remote')
    },
  }
}
