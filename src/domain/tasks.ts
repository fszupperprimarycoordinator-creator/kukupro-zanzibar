import { addDays } from './dates'
import type { Task, TaskEvent } from './schemas'

export interface TaskState { open: boolean; due: string | null; done: TaskEvent[] }
/** Completions are records of their own; what is due next is worked out from them. */
export function taskState(task: Task, events: readonly TaskEvent[]): TaskState {
  const mine = events.filter((e) => e.task_id === task.id)
  const undone = new Set(mine.map((e) => e.reverses_id))
  const done = mine.filter((e) => !e.reverses_id && !undone.has(e.id)).sort((a, b) => b.event_date.localeCompare(a.event_date) || b.created_at.localeCompare(a.created_at))
  const last = done[0]?.event_date
  return {
    open: task.status === 'active' && (task.repeat_days !== null || done.length === 0),
    due: last && task.repeat_days ? addDays(last, task.repeat_days) : task.due_date,
    done,
  }
}
/** Open tasks, the earliest due first; tasks without a date come last, urgent ones first within a day. */
export function openTasks(tasks: readonly Task[], events: readonly TaskEvent[]): { task: Task; due: string | null }[] {
  return tasks.map((task) => ({ task, ...taskState(task, events) })).filter((x) => x.open)
    .sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9') || Number(b.task.urgent) - Number(a.task.urgent) || a.task.title.localeCompare(b.task.title))
}
