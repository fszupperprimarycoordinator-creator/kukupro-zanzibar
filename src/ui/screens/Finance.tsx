import { useState } from 'react'
import { read, useAction, useApp, useForm } from '../app-context'
import { Badge, Button, Card, Check, Choice, CorrectSheet, Empty, FormFoot, Note, NumField, opt, Page, Select, Sheet, Stat, TextField, useDate, useMethods } from '../kit'
import { Attachments } from './Documents'
import { PayForm } from './Sales'
import { pickedSupplier, SupplierField } from './Purchases'
import * as c from '../../data/commands'
import { bills } from '../../domain/purchasing'
import { cashFlow, profitAndLoss } from '../../domain/finance'
import { financeData } from '../../reports/build'
import { formatInt } from '../../domain/units'
import { monthStart } from '../../domain/dates'
import { EXPENSE_CATEGORIES, type Expense, type Payment } from '../../domain/schemas'
import type { Key } from '../../i18n'

export function Finance() {
  const { t, data, today, actor } = useApp()
  const date = useDate()
  const { busy, error, run, setError } = useAction(t)
  const [from, setFrom] = useState(monthStart(today))
  const [to, setTo] = useState(today)
  const [open, setOpen] = useState<'add' | { pay: Expense } | { fix: Expense } | { files: Expense } | null>(null)
  const close = () => { setOpen(null); setError(null) }
  const p = profitAndLoss(financeData(data), from, to)
  const cash = cashFlow(data, from, to)
  const balances = new Map(bills(data.expenses, data.payments).map((b) => [b.expense.id, b.balance]))
  const files = (id: string) => data.documents.filter((d) => d.linked_id === id && d.status === 'active').length
  const reversed = new Set(data.expenses.map((e) => e.reverses_id))
  const stockLinked = new Set(data.stock.map((m) => m.expense_id))
  const expenses = data.expenses.filter((e) => !e.reverses_id && e.expense_date >= from && e.expense_date <= to).sort((a, b) => b.expense_date.localeCompare(a.expense_date))
  const lines = (r: Record<string, number>, prefix: 'prod' | 'ec') => Object.entries(r).map(([k, v]) => <div key={k}><dt>{t(`${prefix}.${k}` as Key)}</dt><dd>{formatInt(v)}</dd></div>)
  return <Page title={t('nav.finance')} actions={<Button kind="primary" onClick={() => setOpen('add')}>{t('fin.add')}</Button>}>
    <div className="two"><TextField type="date" label={t('f.from')} value={from} max={to} onChange={(v) => v && setFrom(v)} /><TextField type="date" label={t('f.to')} value={to} max={today} onChange={(v) => v && setTo(v)} /></div>
    <dl className="stats"><Stat label={t('fin.revenue')} value={formatInt(p.revenue)} /><Stat label={t('fin.costs')} value={formatInt(p.totalCosts)} /><Stat label={t('fin.result')} value={formatInt(p.result)} sub="TZS" /></dl>
    <Card title={t('fin.pnl')}>{p.revenue === 0 && p.totalCosts === 0 ? <Empty>{t('fin.no_data')}</Empty> : <dl className="money-lines">{lines(p.revenueByProduct, 'prod')}<div className="sum"><dt>{t('fin.revenue')}</dt><dd>{formatInt(p.revenue)}</dd></div>{lines(p.costs, 'ec')}<div className="sum"><dt>{t('fin.costs')}</dt><dd>{formatInt(p.totalCosts)}</dd></div><div className="sum"><dt>{t('fin.result')} (TZS)</dt><dd>{formatInt(p.result)}</dd></div></dl>}{p.uncostedItems.length > 0 && <Note tone="warn">{t('fin.uncosted', { items: p.uncostedItems.join(', ') })}</Note>}<p className="hint">{t('fin.basis')}</p></Card>
    <Card title={t('fin.cash')}><dl className="money-lines"><div><dt>{t('fin.received')}</dt><dd>{formatInt(cash.received)}</dd></div><div><dt>{t('fin.paid_operating')}</dt><dd>{formatInt(-cash.paidOperating)}</dd></div><div><dt>{t('fin.paid_capital')}</dt><dd>{formatInt(-cash.paidCapital)}</dd></div><div className="sum"><dt>{t('fin.net_cash')} (TZS)</dt><dd>{formatInt(cash.net)}</dd></div><div><dt>{t('fin.receivables')}</dt><dd>{formatInt(cash.receivables)}</dd></div><div><dt>{t('fin.payables')}</dt><dd>{formatInt(cash.payables)}</dd></div>{cash.advances > 0 && <div><dt>{t('fin.advances')}</dt><dd>{formatInt(cash.advances)}</dd></div>}</dl><p className="hint">{t('fin.cash_basis')}</p></Card>
    <Card title={t('fin.expenses')} actions={<a href="#/purchases">{t('nav.purchases')}</a>}>{expenses.length === 0 ? <Empty>{t('fin.none')}</Empty> : <ul className="list">{expenses.map((e) => {
      const gone = reversed.has(e.id)
      const due = balances.get(e.id) ?? 0
      return <li key={e.id}><div className="item"><span><strong className={gone ? 'struck' : ''}>{e.description || t(`ec.${e.category}`)}</strong><br /><span className="hint">{date(e.expense_date)} · {t(`ec.${e.category}`)} · {t(`tr.${e.treatment}`)}</span></span><span className="end">{formatInt(e.amount_tzs)}<br />{gone ? <Badge>{t('mv.corrected')}</Badge> : <>{due > 0 && <Button kind="quiet" onClick={() => setOpen({ pay: e })}>{t('fin.unpaid', { amount: formatInt(due) })} · {t('fin.pay')}</Button>}<Button kind="quiet" label={`${files(e.id) > 0 ? t('doc.count', { n: files(e.id) }) : `+ ${t('doc.kind.receipt')}`}: ${e.description || t(`ec.${e.category}`)}`} onClick={() => setOpen({ files: e })}>{files(e.id) > 0 ? t('doc.count', { n: files(e.id) }) : `+ ${t('doc.kind.receipt')}`}</Button>{!stockLinked.has(e.id) && <Button kind="quiet" onClick={() => setOpen({ fix: e })}>{t('act.correct')}</Button>}</>}</span></div></li>
    })}</ul>}</Card>
    {open && typeof open === 'object' && 'files' in open && <Sheet title={open.files.description || t(`ec.${open.files.category}`)} onClose={close}><Attachments bare table="expenses" id={open.files.id} /></Sheet>}
    {open === 'add' && <ExpenseForm onClose={close} />}
    {open && typeof open === 'object' && 'pay' in open && <PayForm title={t('fin.pay')} balance={balances.get(open.pay.id) ?? 0} onClose={close} onSave={(v) => c.payExpense(actor, open.pay.id, v.amount, v.date, v.method, v.reference)} />}
    {open && typeof open === 'object' && 'fix' in open && <CorrectSheet title={t('act.correct')} note={t('mv.correct_note')} busy={busy} error={error} onClose={close} onSave={(r) => run(() => c.reverseExpense(actor, open.fix.id, r)).then((ok) => { if (ok) close() })} />}
  </Page>
}
function ExpenseForm({ onClose }: { onClose: () => void }) {
  const { t, data, today, actor } = useApp()
  const methods = useMethods()
  const { busy, error, run } = useAction(t)
  const { f, set } = useForm({ date: today, category: 'labour' as Expense['category'], treatment: 'operating' as 'operating' | 'capital', description: '', supplier: '', supplierId: '', due: '', amount: '', batch: '', paid: true, method: 'cash' as Payment['method'] })
  return <Sheet title={t('fin.add')} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); const from = pickedSupplier(f.supplierId, f.supplier, data.suppliers); void run(() => c.addExpense(actor, { supplier_id: from.supplierId, due_date: f.due || null, expense_date: read.date(f.date, t('f.date')), category: f.category, description: f.description, supplier: from.supplier, amount_tzs: read.int(f.amount, t('f.amount')), batch_id: f.batch || null, treatment: f.treatment }, f.paid, f.method)).then((ok) => ok && onClose()) }}>
    <Note>{t('fin.stock_hint')}</Note>
    <div className="two"><Select label={t('f.category')} value={f.category} onChange={(v) => { set('category')(v); set('treatment')(v === 'construction' || v === 'equipment' || v === 'land' ? 'capital' : 'operating') }} options={opt(EXPENSE_CATEGORIES.filter((x) => x !== 'feed'), (x) => t(`ec.${x}`))} /><NumField label={t('f.amount')} value={f.amount} onChange={set('amount')} /></div>
    <Choice label={t('fin.treatment')} value={f.treatment} onChange={set('treatment')} options={opt(['operating', 'capital'] as const, (x) => t(`tr.${x}`))} />
    <TextField optional label={t('f.description')} value={f.description} onChange={set('description')} />
    <div className="two"><TextField type="date" max={today} label={t('f.date')} value={f.date} onChange={set('date')} /><Select optional label={t('f.batch')} value={f.batch} onChange={set('batch')} options={[['', t('fin.whole_farm')], ...data.batches.map((b) => [b.id, b.code] as const)]} /></div>
    <SupplierField id={f.supplierId} name={f.supplier} onId={set('supplierId')} onName={set('supplier')} /><Check label={t('flock.paid_now')} value={f.paid} onChange={set('paid')} />{f.paid ? <Select label={t('f.method')} value={f.method} onChange={set('method')} options={methods} /> : <TextField type="date" optional label={t('po.due')} value={f.due} onChange={set('due')} />}
    <FormFoot onCancel={onClose} busy={busy} error={error} />
  </form></Sheet>
}
