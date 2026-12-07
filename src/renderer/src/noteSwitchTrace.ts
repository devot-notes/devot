type NoteSwitchTrace = (event: string, id?: string, previous?: string) => void

export function traceNoteSwitch(event: string, id?: string, previous?: string): void {
  if (typeof DEVOT_UI_TEST !== 'undefined' && DEVOT_UI_TEST) {
    const w = globalThis as { devotTraceNoteSwitch?: NoteSwitchTrace }
    w.devotTraceNoteSwitch?.(event, id, previous)
  }
}
