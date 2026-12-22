import { useState } from 'react'
import { go, read, useAction, useApp, useCan, useForm } from '../app-context'
import { Badge, Button, Card, Check, CorrectSheet, Empty, FormFoot, Note, NumField, Page, Select, Sheet, TextField, useDate } from '../kit'
import { Attachments } from './Documents'
import * as c from '../../data/commands'
import { newId } from '../../data/db'
import { addDays } from '../../domain/dates'
import { openTasks, taskState } from '../../domain/tasks'
import type { Task } from '../../domain/schemas'

function useTaskWords() {
  const { t, data, actor } = useApp()
  return {
    place: (x: Task) => data.houses.find((h) => h.id === x.house_id)?.name ?? t('fin.whole_farm'),
    person: (id: string | null) => { const m = data.members.find((y) => y.id === id); return !id ? '' : m?.user_id === actor.userId ? t('task.me') : m?.display_name ?? t('task.someone') },
    author: (user: string) => (user === actor.userId ? t('task.me') : data.members.find((m) => m.user_id === user)?.display_name || (user === data.farm.created_by ? t('role.owner') : '')),
    every: (x: Task) => (x.repeat_days === null ? '' : x.repeat_days === 1 ? t('task.daily') : t('task.every', { n: x.repeat_days })),
  }
}
export function Tasks() {
  const { t, data, today } = useApp()
  const can = useCan()
  const date = useDate()
  const words = useTaskWords()
  const [adding, setAdding] = useState(false)
  const [finish, setFinish] = useState<Task | null>(null)
  const open = openTasks(data.tasks, data.taskEvents)
  const done = data.tasks.flatMap((task) => taskState(task, data.taskEvents).done.map((e) => ({ task, e }))).sort((a, b) => b.e.event_date.localeCompare(a.e.event_date) || b.e.created_at.localeCompare(a.e.created_at)).slice(0, 30)
  const groups = [
    { title: t('task.now'), rows: open.filter((x) => x.due && x.due <= today) },
    { title: t('task.later'), rows: open.filter((x) => x.due && x.due > today) },
    { title: t('task.no_date'), rows: open.filter((x) => !x.due) },
  ]
  return <Page title={t('nav.tasks')} actions={can('tasks.manage') ? <Button kind="primary" onClick={() => setAdding(true)}>{t('task.new')}</Button> : undefined}>
    {open.length === 0 && <Card><Empty>{t(can('tasks.manage') ? 'task.none' : 'task.none_worker')}</Empty></Card>}
    {groups.filter((g) => g.rows.length > 0).map((g) => <Card key={g.title} title={g.title}><ul className="list">{g.rows.map(({ task, due }) => <li key={task.id}><div className="item"><a className="plain" href={`#/task/${task.id}`}><strong>{task.title}</strong><br /><span className="hint">{[due && date(due), words.place(task), words.person(task.assigned_to), words.every(task)].filter(Boolean).join(' · ')}</span></a><span className="end">{task.urgent && <Badge tone="bad">{t('sev.urgent')}</Badge>}{due && due < today && <Badge tone="warn">{t('hl.late')}</Badge>}<Button kind="quiet" label={`${t('task.finish')}: ${task.title}`} onClick={() => setFinish(task)}>{t('task.finish')}</Button></span></div></li>)}</ul></Card>)}
    {done.length > 0 && <Card title={t('task.done_title')} actions={<a href="#/reports/tasks">{t('nav.reports')}</a>}><ul className="list">{done.map(({ task, e }) => <li key={e.id}><a className="item" href={`#/task/${task.id}`}><span><strong>{task.title}</strong><br /><span className="hint">{[date(e.event_date), words.author(e.created_by), e.note].filter(Boolean).join(' · ')}</span></span><span className="end">✓</span></a></li>)}</ul></Card>}
    {adding && <TaskForm onClose={() => setAdding(false)} />}
    {finish && <FinishTask task={finish} onClose={() => setFinish(null)} />}
  </Page>
}

function TaskForm({ task, onClose }: { task?: Task; onClose: (id?: string) => void }) {
  const { t, data, actor, today } = useApp()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ title: task?.title ?? '', notes: task?.notes ?? '', due: task ? task.due_date ?? '' : today, repeat: task?.repeat_days ? String(task.repeat_days) : '', house: task?.house_id ?? '', person: task?.assigned_to ?? '', urgent: task?.urgent ?? false })
  const people = data.members.filter((m) => (m.active && ['owner', 'manager', 'worker', 'vet'].includes(m.role)) || m.id === task?.assigned_to)
  const moved = task && (f.house !== (task.house_id ?? '') || f.person !== (task.assigned_to ?? ''))
  return <Sheet title={t(task ? 'act.edit' : 'task.new')} onClose={() => onClose()}><form onSubmit={(e) => { e.preventDefault(); void run(async () => onClose(await c.saveTask(actor, task?.id ?? null, { title: read.text(f.title, t('task.title')), notes: f.notes, due_date: f.due || null, repeat_days: read.optionalInt(f.repeat, t('task.repeat')), house_id: f.house || null, assigned_to: f.person || null, urgent: f.urgent }))) }}>
    <TextField label={t('task.title')} hint={t('task.title_help')} value={f.title} onChange={set('title')} />
    <div className="two"><TextField type="date" optional label={t('task.due')} value={f.due} onChange={set('due')} /><NumField optional label={t('task.repeat')} hint={t('task.repeat_help')} value={f.repeat} onChange={set('repeat')} /></div>
    <Select label={t('task.place')} value={f.house} onChange={set('house')} options={[['', t('fin.whole_farm')], ...data.houses.filter((h) => h.active || h.id === task?.house_id).map((h) => [h.id, h.name] as const)]} />
    {people.length > 1 && <Select optional label={t('task.for')} value={f.person} onChange={set('person')} options={[['', t('task.anyone')], ...people.map((m) => [m.id, m.display_name] as const)]} />}
    <p className="hint">{t(f.person ? 'task.sees_person' : f.house ? 'task.sees_house' : 'task.sees_managers')}</p>
    {moved && <Note>{t('task.moved_note')}</Note>}
    <Check label={t('sev.urgent')} value={f.urgent} onChange={set('urgent')} />
    <TextField multiline optional label={t('f.notes')} value={f.notes} onChange={set('notes')} />
    <FormFoot onCancel={() => onClose()} busy={busy} error={error} />
  </form></Sheet>
}
function FinishTask({ task, onClose }: { task: Task; onClose: () => void }) {
  const { t, data, actor, today, notify } = useApp()
  const date = useDate()
  const { busy, error, run } = useAction(t)
  const [id] = useState(newId)
  const { f, set } = useForm({ date: today, note: '' })
  return <Sheet title={`${t('task.finish')}: ${task.title}`} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void run(async () => { await c.finishTask(actor, { id, taskId: task.id, date: read.date(f.date, t('f.date')), note: f.note }); notify(t('act.saved')) }).then((ok) => ok && onClose()) }}>
    <TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} />{task.repeat_days && f.date && <p className="hint">{t('task.next', { date: date(addDays([f.date, ...taskState(task, data.taskEvents).done.map((e) => e.event_date)].sort().at(-1)!, task.repeat_days)) })}</p>}
    <TextField multiline optional label={t('f.notes')} value={f.note} onChange={set('note')} /><FormFoot onCancel={onClose} busy={busy} error={error} label={t('task.finish')} />
  </form></Sheet>
}

export function TaskPage({ id }: { id: string }) {
  const { t, data, actor, today } = useApp()
  const can = useCan()
  const date = useDate()
  const words = useTaskWords()
  const { busy, error, run, setError } = useAction(t)
  const [open, setOpen] = useState<'finish' | 'edit' | 'cancel' | { undo: string } | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const task = data.tasks.find((x) => x.id === id)
  if (!task) return <Page title={t('nav.tasks')} back="/tasks"><Empty>{t('err.not_found')}</Empty></Page>
  const s = taskState(task, data.taskEvents)
  const late = s.open && s.due && s.due < today
  return <Page title={task.title} back="/tasks" actions={<>{s.open && <Button kind="primary" onClick={() => setOpen('finish')}>{t('task.finish')}</Button>}{s.open && can('tasks.manage') && <><Button onClick={() => setOpen('edit')}>{t('act.edit')}</Button><Button kind="quiet" onClick={() => setOpen('cancel')}>{t('task.cancel')}</Button></>}</>}>
    <Card><p><Badge tone={task.status === 'cancelled' ? 'plain' : !s.open ? 'good' : late ? 'warn' : 'plain'}>{t(task.status === 'cancelled' ? 'hl.cancelled' : !s.open ? 'task.is_done' : late ? 'hl.late' : 'task.open')}</Badge> {task.urgent && s.open && <Badge tone="bad">{t('sev.urgent')}</Badge>}</p>
      <dl className="facts">{([[t('task.due'), s.open && s.due && date(s.due)], [t('task.repeat'), words.every(task)], [t('task.place'), words.place(task)], [t('task.for'), words.person(task.assigned_to) || t('task.anyone')], [t('f.notes'), task.notes], [t('f.reason'), task.cancel_reason === 'moved' ? t('task.moved') : task.cancel_reason]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Card>
    <Card title={t('task.done_title')}>{s.done.length === 0 ? <Empty>{t('task.never')}</Empty> : <ul className="list">{s.done.slice(0, 60).map((e) => <li key={e.id}><div className="item"><span><strong>{date(e.event_date)}</strong><br /><span className="hint">{[words.author(e.created_by), e.note].filter(Boolean).join(' · ')}</span></span>{can('tasks.manage') && <span className="end"><Button kind="quiet" label={`${t('act.correct')}: ${date(e.event_date)}`} onClick={() => setOpen({ undo: e.id })}>{t('act.correct')}</Button></span>}</div></li>)}</ul>}</Card>
    <Attachments table="tasks" id={id} />
    {open === 'finish' && <FinishTask task={task} onClose={close} />}
    {open === 'edit' && <TaskForm task={task} onClose={(next) => { close(); if (next) go(`/task/${next}`) }} />}
    {open === 'cancel' && <CorrectSheet title={t('task.cancel')} label={t('task.cancel')} note={t('task.cancel_note')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.cancelTask(actor, id, r)).then((ok) => { if (ok) go('/tasks') })} />}
    {open && typeof open === 'object' && <CorrectSheet title={t('act.correct')} note={t('task.undo_note')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.undoTask(actor, open.undo, r)).then((ok) => { if (ok) close() })} />}
  </Page>
}
