import { expect, it } from 'vitest'
import { taskSchedule, taskLabelText, taskDay, nextTaskDay } from './taskSchedule'
it('keeps invalid and inline tokens literal and uses the local calendar', () => {
  expect(taskSchedule('@due(2026-02-29)')).toEqual({})
  expect(taskLabelText('Meet @due(2026-02-01)')).toBe('Meet @due(2026-02-01)')
  expect(taskLabelText('@due(2026-02-01) Test')).toBe('Test')
  expect(taskDay(new Date(2026, 1, 2, 23, 59))).toBe('2026-02-02')
  expect(nextTaskDay('2026-12-31', 'weekly')).toBe('2027-01-07')
  expect(nextTaskDay('2026-03-08', 'daily')).toBe('2026-03-09')
})
