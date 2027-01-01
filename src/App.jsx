import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';
import Fuse from 'fuse.js';
import Papa from 'papaparse';
// مكتبتا Excel تحملان عند الطلب فقط حتى لا تكبر الحزمة الاولى
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Toaster, toast } from 'sonner';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  useReactTable, getCoreRowModel, getSortedRowModel, flexRender, createColumnHelper,
} from '@tanstack/react-table';
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, useSortable, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ClipboardList, FolderOpen, FlaskConical, AlertTriangle, LayoutDashboard, Database,
  BookOpen, Search, Plus, Pencil, Trash2, GripVertical, Download, Upload, Printer,
  FileSpreadsheet, FileJson, Eraser, Sparkles, CheckCircle2, Clock, ShieldCheck,
} from 'lucide-react';
import { useStore } from './store.js';
import { loadAll, saveAll, wipeAll } from './db.js';
import {
  PBC_STATUSES, AREAS, WP_STATUSES, SAMPLE_METHODS, SAMPLE_RESULTS, SEVERITIES, FINDING_STATUSES,
  pbcFormSchema, workpaperFormSchema, sampleFormSchema, findingFormSchema,
  parseMoneyToPiasters, formatMoney, computeStats, isOverdue, nextCode,
  validateImportRows, validateBackup, sampleData, todayISO, IMPORT_HEADERS,
} from './logic.js';

const Charts = lazy(() => import('./Charts.jsx'));
const uid = () => `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const TABS = [
  { id: 'dashboard', label: 'لوحة المتابعة', icon: LayoutDashboard },
  { id: 'pbc', label: 'طلبات الادلة PBC', icon: ClipboardList },
  { id: 'workpapers', label: 'فهرس اوراق العمل', icon: FolderOpen },
  { id: 'samples', label: 'سجل العينات', icon: FlaskConical },
  { id: 'findings', label: 'الملاحظات والمتابعة', icon: AlertTriangle },
  { id: 'data', label: 'البيانات', icon: Database },
  { id: 'guide', label: 'الدليل', icon: BookOpen },
];

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// نموذج عام: React Hook Form + Zod عبر @hookform/resolvers
function EntityForm({ schema, fields, defaults, onSubmit, submitLabel }) {
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(schema), defaultValues: defaults,
  });
  return (
    <form className="form card" onSubmit={handleSubmit(onSubmit)} noValidate>
      {fields.map((f) => (
        <label key={f.name} className={clsx('field', f.wide && 'wide')}>
          <span>{f.label}</span>
          {f.type === 'select' ? (
            <select {...register(f.name)}>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
          ) : f.type === 'textarea' ? (
            <textarea rows={2} {...register(f.name)} placeholder={f.placeholder || ''} />
          ) : (
            <input type={f.type || 'text'} step={f.step} {...register(f.name)} placeholder={f.placeholder || ''} />
          )}
          {errors[f.name] && <em className="err">{errors[f.name].message}</em>}
        </label>
      ))}
      <button className="btn primary wide" type="submit"><Plus size={17} /> {submitLabel}</button>
    </form>
  );
}

function SortablePriorityItem({ item, rank }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const overdue = isOverdue(item);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={clsx('queue-item', isDragging && 'dragging', overdue && 'overdue')}>
      <button type="button" className="grip" aria-label={`اسحب لاعادة ترتيب ${item.code}`} {...attributes} {...listeners}>
        <GripVertical size={18} />
      </button>
      <b className="rank">{rank}</b>
      <div className="grow">
        <strong>{item.code} - {item.title}</strong>
        <small>{item.owner} | الموعد {item.dueDate}{overdue ? ' | متأخر' : ''}</small>
      </div>
      <span className={clsx('chip', item.status === 'يحتاج استكمال' && 'warn')}>{item.status}</span>
    </li>
  );
}

const col = createColumnHelper();

export default function App() {
  const { loaded, tab, setTab, pbc, workpapers, samples, findings, setAll, upsert, remove, reorderPbc, clearAll } = useStore();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // {kind, item}
  const [importPreview, setImportPreview] = useState(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeText, setWipeText] = useState('');
  const [sorting, setSorting] = useState([]);
  const wpScrollRef = useRef(null);
  const stats = useMemo(() => computeStats({ pbc, workpapers, samples, findings }), [pbc, workpapers, samples, findings]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => { loadAll().then(setAll).catch(() => setAll({})); }, [setAll]);
  useEffect(() => {
    if (!loaded) return undefined;
    const t = setTimeout(() => { saveAll({ pbc, workpapers, samples, findings }).catch(() => toast.error('تعذر الحفظ المحلي')); }, 250);
    return () => clearTimeout(t);
  }, [loaded, pbc, workpapers, samples, findings]);

  // بحث تقريبي عبر Fuse.js في الطلبات واوراق العمل والملاحظات
  const fuse = useMemo(() => new Fuse([
    ...pbc.map((x) => ({ ...x, kind: 'pbc', kindLabel: 'طلب دليل' })),
    ...workpapers.map((x) => ({ ...x, kind: 'workpapers', kindLabel: 'ورقة عمل' })),
    ...findings.map((x) => ({ ...x, kind: 'findings', kindLabel: 'ملاحظة' })),
  ], { keys: ['code', 'title', 'owner', 'preparer'], threshold: 0.35 }), [pbc, workpapers, findings]);
  const results = query.trim() ? fuse.search(query.trim()).slice(0, 8).map((r) => r.item) : [];

  const pendingQueue = useMemo(
    () => [...pbc].filter((x) => x.status !== 'مقبول').sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [pbc],
  );

  const columns = useMemo(() => [
    col.accessor('code', { header: 'الكود' }),
    col.accessor('title', { header: 'الطلب' }),
    col.accessor('owner', { header: 'المسؤول' }),
    col.accessor('area', { header: 'المجال' }),
    col.accessor('dueDate', { header: 'الموعد', cell: (c) => <span className={clsx(isOverdue(c.row.original) && 'late')}>{c.getValue()}{isOverdue(c.row.original) ? ' متأخر' : ''}</span> }),
    col.accessor('status', { header: 'الحالة', cell: (c) => <span className={clsx('chip', c.getValue() === 'مقبول' && 'ok', c.getValue() === 'يحتاج استكمال' && 'warn')}>{c.getValue()}</span> }),
    col.accessor('amountPiasters', { header: 'المبلغ المرتبط', cell: (c) => formatMoney(c.getValue() || 0) }),
    col.display({
      id: 'actions', header: 'اجراء',
      cell: (c) => (
        <span className="row-actions">
          <button type="button" aria-label="تعديل" onClick={() => setEditing({ kind: 'pbc', item: c.row.original })}><Pencil size={16} /></button>
          <button type="button" aria-label="حذف" onClick={() => { remove('pbc', c.row.original.id); toast.success('تم حذف الطلب'); }}><Trash2 size={16} /></button>
        </span>
      ),
    }),
  ], [remove]);
  const table = useReactTable({ data: pbc, columns, state: { sorting }, onSortingChange: setSorting, getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel() });

  // قائمة افتراضية التمرير لفهرس اوراق العمل عند طوله
  const wpVirtual = useVirtualizer({
    count: workpapers.length, getScrollElement: () => wpScrollRef.current,
    estimateSize: () => 76, overscan: 6,
  });

  const saveEntity = (kind, values, extra = {}) => {
    const base = editing?.kind === kind ? editing.item : { id: uid() };
    upsert(kind, { ...base, ...values, ...extra });
    setEditing(null);
    toast.success('تم الحفظ محليا في متصفحك');
  };

  const onImportFile = async (file) => {
    if (!file) return;
    try {
      let rows = [];
      if (/\.csv$/i.test(file.name)) {
        const text = await file.text();
        rows = Papa.parse(text, { header: true, skipEmptyLines: true }).data;
      } else {
        const { default: readXlsxFile } = await import('read-excel-file');
        const grid = await readXlsxFile(file);
        const [head, ...body] = grid;
        rows = body.map((r) => Object.fromEntries((head || []).map((h, i) => [String(h ?? ''), r[i] instanceof Date ? r[i].toISOString().slice(0, 10) : r[i] ?? ''])));
      }
      const { valid, errors } = validateImportRows(rows, pbc.map((x) => x.code));
      setImportPreview({ fileName: file.name, valid, errors });
      toast.info(`معاينة الاستيراد: ${valid.length} صف صالح و${errors.length} صف به اخطاء`);
    } catch { toast.error('تعذر قراءة الملف، تأكد انه CSV او Excel صالح'); }
  };

  const confirmImport = () => {
    const start = pbc.length;
    importPreview.valid.forEach((v, i) => upsert('pbc', { ...v, id: uid(), sortOrder: start + i }));
    toast.success(`تم استيراد ${importPreview.valid.length} طلب دليل`);
    setImportPreview(null); setTab('pbc');
  };

  const exportCSV = () => {
    const csv = Papa.unparse(pbc.map((x) => ({
      code: x.code, title: x.title, owner: x.owner, area: x.area, dueDate: x.dueDate,
      status: x.status, amount: (x.amountPiasters / 100).toFixed(2), note: x.note || '',
    })));
    download('pbc-requests.csv', new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    toast.success('تم تصدير CSV');
  };

  const exportExcel = async () => {
    const sheet = (head, rows) => [
      head.map((h) => ({ value: h, fontWeight: 'bold', backgroundColor: '#123F48', textColor: '#FFFFFF' })),
      ...rows.map((r) => r.map((v) => ({ value: v }))),
    ];
    const { default: writeXlsxFile } = await import('write-excel-file');
    await writeXlsxFile([
      sheet(['الكود', 'الطلب', 'المسؤول', 'المجال', 'الموعد', 'الحالة', 'المبلغ بالجنيه', 'ملاحظة'],
        pbc.map((x) => [x.code, x.title, x.owner, x.area, x.dueDate, x.status, x.amountPiasters / 100, x.note || ''])),
      sheet(['المرجع', 'ورقة العمل', 'طلب مرتبط', 'المعد', 'الفاحص', 'الحالة', 'ملاحظة'],
        workpapers.map((x) => [x.code, x.title, x.linkedPbc || '', x.preparer, x.reviewer || '', x.status, x.note || ''])),
      sheet(['الكود', 'المجتمع المفحوص', 'الطريقة', 'حجم العينة', 'البنود المختارة', 'النتيجة', 'قيمة مفحوصة بالجنيه'],
        samples.map((x) => [x.code, x.population, x.method, x.sampleSize, x.selectedRefs, x.result, x.amountPiasters / 100])),
      sheet(['الكود', 'الملاحظة', 'الاهمية', 'المسؤول', 'الموعد', 'الحالة', 'الاجراء المطلوب'],
        findings.map((x) => [x.code, x.title, x.severity, x.owner, x.dueDate, x.status, x.action])),
    ], { sheets: ['PBC', 'Workpapers', 'Samples', 'Findings'], fileName: 'audit-evidence-workpapers.xlsx' });
    toast.success('تم تصدير ملف Excel باربع اوراق');
  };

  const backup = () => {
    download('audit-evidence-backup.json', new Blob([JSON.stringify({
      app: 'audit-evidence-workpapers', version: 1, exportedAt: new Date().toISOString(),
      pbc, workpapers, samples, findings,
    }, null, 2)], { type: 'application/json' }));
    toast.success('تم تنزيل النسخة الاحتياطية JSON');
  };

  const restore = async (file) => {
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      const check = validateBackup(obj);
      if (!check.ok) { toast.error(check.error); return; }
      setAll(check.data); toast.success('تمت استعادة النسخة الاحتياطية');
    } catch { toast.error('تعذر قراءة ملف النسخة الاحتياطية'); }
  };

  const loadSample = () => { setAll(sampleData()); toast.success('تم تحميل بيانات توضيحية SAMPLE فقط'); };
  const doWipe = async () => {
    await wipeAll(); clearAll(); setWipeOpen(false); setWipeText('');
    toast.success('تم مسح كل البيانات المحلية');
  };

  const kpis = [
    { label: 'طلبات ادلة', value: stats.pbcTotal, sub: `مقبول ${stats.pbcDone} من ${stats.pbcTotal}`, icon: ClipboardList },
    { label: 'نسبة قبول الادلة', value: stats.pbcCompletion, suffix: '%', sub: `متأخر ${stats.pbcOverdue} طلب`, icon: CheckCircle2 },
    { label: 'اوراق عمل مفحوصة او مغلقة', value: stats.wpClosed, sub: `من ${stats.wpTotal} ورقة`, icon: FolderOpen },
    { label: 'بنود عينات موثقة', value: stats.sampleItems, sub: `نسبة سجلات بها ملاحظة ${stats.exceptionRate}%`, icon: FlaskConical },
    { label: 'ملاحظات مفتوحة', value: stats.findingsOpen, sub: `عالية الاهمية ${stats.findingsHighOpen} ومتأخرة ${stats.findingsOverdue}`, icon: AlertTriangle },
    { label: 'قيمة مفحوصة بالعينات', text: formatMoney(stats.testedPiasters), sub: `مبالغ مرتبطة بالطلبات ${formatMoney(stats.linkedPiasters)}`, icon: ShieldCheck },
  ];

  if (!loaded) return <main className="loading">جاري تحميل بياناتك المحلية...</main>;

  return (
    <div className="app">
      <Toaster position="bottom-center" richColors dir="rtl" />
      <header className="hero no-print">
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
          <p className="eyebrow">احمد عزت احمد | تجهيز ورقابة</p>
          <h1>طلبات الادلة واوراق العمل</h1>
          <p className="hero-sub">
            تتبع طلبات الادلة PBC وفهرس اوراق العمل وسجل اختيار العينات ومتابعة اجراءات الملاحظات في مكان واحد.
            اداة تنظيم وتجهيز فقط، لا تصدر راي مراجعة.
          </p>
          <div className="searchbox">
            <Search size={18} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث بالكود او العنوان او المسؤول..." aria-label="بحث" />
            {results.length > 0 && (
              <ul className="search-results">
                {results.map((r) => (
                  <li key={`${r.kind}-${r.id}`}>
                    <button type="button" onClick={() => { setTab(r.kind === 'pbc' ? 'pbc' : r.kind); setQuery(''); }}>
                      <b>{r.code}</b> {r.title} <small>{r.kindLabel}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </motion.div>
      </header>

      <nav className="tabs no-print" aria-label="اقسام التطبيق">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={clsx('tab', tab === t.id && 'active')} onClick={() => setTab(t.id)}>
            <t.icon size={17} /> {t.label}
          </button>
        ))}
      </nav>

      <main className="content">
        <AnimatePresence mode="wait">
          <motion.section key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
            {tab === 'dashboard' && (
              <>
                <div className="kpis">
                  {kpis.map((k, i) => (
                    <motion.article key={k.label} className="card kpi" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07 }}>
                      <k.icon size={22} />
                      <div className="kpi-value">{k.text || <><NumberFlow value={k.value} />{k.suffix || ''}</>}</div>
                      <h3>{k.label}</h3><p className="muted">{k.sub}</p>
                    </motion.article>
                  ))}
                </div>
                {stats.pbcTotal === 0 && (
                  <div className="card empty">
                    <Sparkles size={26} />
                    <h3>البداية فارغة كما طلبت</h3>
                    <p>لا توجد بيانات محملة تلقائيا. اضف اول طلب دليل، او جرب بيانات توضيحية موسومة SAMPLE ثم امسحها وقت ما تحب.</p>
                    <div className="btn-row">
                      <button type="button" className="btn primary" onClick={() => setTab('pbc')}>اضافة طلب دليل</button>
                      <button type="button" className="btn" onClick={loadSample}>تحميل بيانات SAMPLE توضيحية</button>
                    </div>
                  </div>
                )}
                <Suspense fallback={<p className="muted">جاري تحميل الرسوم...</p>}>
                  <Charts pbc={pbc} findings={findings} />
                </Suspense>
                <div className="card">
                  <h3><Clock size={18} /> اقرب المواعيد والمتأخرات</h3>
                  {[...pbc].filter((x) => x.status !== 'مقبول').sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 6).map((x) => (
                    <p key={x.id} className={clsx('line', isOverdue(x) && 'late')}>
                      <b>{x.code}</b> {x.title} - {x.owner} - {x.dueDate}{isOverdue(x) ? ' (متأخر)' : ''}
                    </p>
                  ))}
                  {pendingQueue.length === 0 && <p className="muted">لا توجد طلبات معلقة.</p>}
                </div>
              </>
            )}

            {tab === 'pbc' && (
              <>
                <h2>طلبات الادلة PBC</h2>
                <p className="muted">سجل كل مستند مطلوب ومن المسؤول عن تجهيزه وموعد التسليم وحالة الاستلام والفحص. المبلغ المرتبط اختياري ويحفظ بالقروش الصحيحة.</p>
                <EntityForm key={editing?.kind === 'pbc' ? editing.item.id : 'new-pbc'} schema={pbcFormSchema}
                  submitLabel={editing?.kind === 'pbc' ? 'حفظ تعديل الطلب' : 'اضافة طلب دليل'}
                  defaults={editing?.kind === 'pbc'
                    ? { ...editing.item, amount: (editing.item.amountPiasters / 100).toFixed(2) }
                    : { code: nextCode('PBC', pbc), title: '', owner: '', area: 'عام', dueDate: todayISO(), status: 'مطلوب', amount: '0', note: '' }}
                  fields={[
                    { name: 'code', label: 'الكود' }, { name: 'title', label: 'عنوان الطلب', wide: true },
                    { name: 'owner', label: 'المسؤول عن التجهيز' },
                    { name: 'area', label: 'المجال', type: 'select', options: AREAS },
                    { name: 'dueDate', label: 'موعد التسليم', type: 'date' },
                    { name: 'status', label: 'الحالة', type: 'select', options: PBC_STATUSES },
                    { name: 'amount', label: 'المبلغ المرتبط بالجنيه (اختياري)' },
                    { name: 'note', label: 'ملاحظة', type: 'textarea', wide: true },
                  ]}
                  onSubmit={(v) => saveEntity('pbc', { code: v.code, title: v.title, owner: v.owner, area: v.area, dueDate: v.dueDate, status: v.status, note: v.note || '' },
                    { amountPiasters: parseMoneyToPiasters(v.amount), sortOrder: editing?.kind === 'pbc' ? editing.item.sortOrder ?? pbc.length : pbc.length })} />

                <div className="card">
                  <h3>قائمة اولوية التجهيز (اسحب لاعادة الترتيب، ويحفظ الترتيب محليا)</h3>
                  {pendingQueue.length ? (
                    <DndContext sensors={sensors} collisionDetection={closestCenter}
                      onDragEnd={({ active, over }) => { if (over && active.id !== over.id) { reorderPbc(active.id, over.id); toast.success('تم حفظ ترتيب الاولوية الجديد'); } }}>
                      <SortableContext items={pendingQueue.map((x) => x.id)} strategy={verticalListSortingStrategy}>
                        <ul className="queue">{pendingQueue.map((x, i) => <SortablePriorityItem key={x.id} item={x} rank={i + 1} />)}</ul>
                      </SortableContext>
                    </DndContext>
                  ) : <p className="muted">لا توجد طلبات معلقة في قائمة الاولوية.</p>}
                </div>

                <div className="card table-wrap">
                  <h3>كل الطلبات (اضغط عنوان العمود للفرز)</h3>
                  <table>
                    <thead>{table.getHeaderGroups().map((hg) => (
                      <tr key={hg.id}>{hg.headers.map((h) => (
                        <th key={h.id} onClick={h.column.getToggleSortingHandler()} className={clsx(h.column.getCanSort() && 'sortable')}>
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {{ asc: ' ↑', desc: ' ↓' }[h.column.getIsSorted()] || ''}
                        </th>
                      ))}</tr>
                    ))}</thead>
                    <tbody>
                      {table.getRowModel().rows.map((row) => (
                        <tr key={row.id}>{row.getVisibleCells().map((c) => <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>)}</tr>
                      ))}
                      {pbc.length === 0 && <tr><td colSpan={8} className="muted">لا توجد طلبات بعد.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {tab === 'workpapers' && (
              <>
                <h2>فهرس اوراق العمل</h2>
                <p className="muted">مرجع ثابت لكل ورقة عمل وربطها بطلب الدليل، ومن اعدها ومن فحصها وحالتها. الفهرس يعرض بتمرير افتراضي حتى يظل سريعا مع مئات الاوراق.</p>
                <EntityForm key={editing?.kind === 'workpapers' ? editing.item.id : 'new-wp'} schema={workpaperFormSchema}
                  submitLabel={editing?.kind === 'workpapers' ? 'حفظ تعديل ورقة العمل' : 'اضافة ورقة عمل'}
                  defaults={editing?.kind === 'workpapers' ? editing.item
                    : { code: nextCode('WP', workpapers), title: '', linkedPbc: '', preparer: '', reviewer: '', status: 'مسودة', note: '' }}
                  fields={[
                    { name: 'code', label: 'المرجع مثل WP-A1' }, { name: 'title', label: 'عنوان ورقة العمل', wide: true },
                    { name: 'linkedPbc', label: 'طلب دليل مرتبط (اختياري)' },
                    { name: 'preparer', label: 'المعد' }, { name: 'reviewer', label: 'الفاحص (اختياري)' },
                    { name: 'status', label: 'الحالة', type: 'select', options: WP_STATUSES },
                    { name: 'note', label: 'ملاحظة تجهيز', type: 'textarea', wide: true },
                  ]}
                  onSubmit={(v) => saveEntity('workpapers', v)} />
                <div className="card">
                  <h3>الفهرس ({workpapers.length} ورقة)</h3>
                  {workpapers.length ? (
                    <div ref={wpScrollRef} className="virtual-box">
                      <div style={{ height: wpVirtual.getTotalSize(), position: 'relative' }}>
                        {wpVirtual.getVirtualItems().map((vi) => {
                          const x = workpapers[vi.index];
                          return (
                            <div key={x.id} className="virtual-row" style={{ transform: `translateY(${vi.start}px)` }}>
                              <div className="grow">
                                <strong>{x.code} - {x.title}</strong>
                                <small>المعد: {x.preparer}{x.reviewer ? ` | الفاحص: ${x.reviewer}` : ''}{x.linkedPbc ? ` | مرتبط بـ ${x.linkedPbc}` : ''}</small>
                              </div>
                              <span className={clsx('chip', (x.status === 'مغلق' || x.status === 'تم فحصه') && 'ok')}>{x.status}</span>
                              <span className="row-actions">
                                <button type="button" aria-label="تعديل" onClick={() => setEditing({ kind: 'workpapers', item: x })}><Pencil size={16} /></button>
                                <button type="button" aria-label="حذف" onClick={() => { remove('workpapers', x.id); toast.success('تم حذف ورقة العمل من الفهرس'); }}><Trash2 size={16} /></button>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : <p className="muted">لا توجد اوراق عمل في الفهرس بعد.</p>}
                </div>
              </>
            )}

            {tab === 'samples' && (
              <>
                <h2>سجل اختيار العينات</h2>
                <p className="muted">وثق المجتمع المفحوص وطريقة الاختيار وحجم العينة ومراجع البنود المختارة والنتيجة، حتى يمكن اعادة تتبع الاختيار لاحقا.</p>
                <EntityForm key={editing?.kind === 'samples' ? editing.item.id : 'new-smp'} schema={sampleFormSchema}
                  submitLabel={editing?.kind === 'samples' ? 'حفظ تعديل سجل العينة' : 'اضافة سجل عينة'}
                  defaults={editing?.kind === 'samples'
                    ? { ...editing.item, amount: (editing.item.amountPiasters / 100).toFixed(2) }
                    : { code: nextCode('SMP', samples), population: '', method: SAMPLE_METHODS[0], sampleSize: 10, selectedRefs: '', result: SAMPLE_RESULTS[0], amount: '0', note: '' }}
                  fields={[
                    { name: 'code', label: 'الكود' }, { name: 'population', label: 'المجتمع او الملف المفحوص', wide: true },
                    { name: 'method', label: 'طريقة الاختيار', type: 'select', options: SAMPLE_METHODS },
                    { name: 'sampleSize', label: 'حجم العينة (عدد البنود)', type: 'number' },
                    { name: 'selectedRefs', label: 'مراجع البنود المختارة', type: 'textarea', wide: true },
                    { name: 'result', label: 'النتيجة', type: 'select', options: SAMPLE_RESULTS },
                    { name: 'amount', label: 'القيمة المفحوصة بالجنيه' },
                    { name: 'note', label: 'ملاحظة', type: 'textarea', wide: true },
                  ]}
                  onSubmit={(v) => saveEntity('samples',
                    { code: v.code, population: v.population, method: v.method, sampleSize: v.sampleSize, selectedRefs: v.selectedRefs, result: v.result, note: v.note || '' },
                    { amountPiasters: parseMoneyToPiasters(v.amount) })} />
                <div className="cards-grid">
                  {samples.map((x) => (
                    <article key={x.id} className="card">
                      <h3>{x.code} - {x.population}</h3>
                      <p>{x.method} | {x.sampleSize} بند | {formatMoney(x.amountPiasters || 0)}</p>
                      <p className="muted">البنود: {x.selectedRefs}</p>
                      <span className={clsx('chip', x.result === 'بدون ملاحظة' ? 'ok' : 'warn')}>{x.result}</span>
                      <span className="row-actions">
                        <button type="button" aria-label="تعديل" onClick={() => setEditing({ kind: 'samples', item: x })}><Pencil size={16} /></button>
                        <button type="button" aria-label="حذف" onClick={() => { remove('samples', x.id); toast.success('تم حذف سجل العينة'); }}><Trash2 size={16} /></button>
                      </span>
                    </article>
                  ))}
                  {samples.length === 0 && <p className="muted">لا توجد سجلات عينات بعد.</p>}
                </div>
              </>
            )}

            {tab === 'findings' && (
              <>
                <h2>الملاحظات ومتابعة الاجراءات</h2>
                <p className="muted">كل ملاحظة لها مسؤول واجراء مطلوب وموعد، ولا تغلق الا بعد دليل اغلاق موثق في ورقة عمل مرتبطة.</p>
                <EntityForm key={editing?.kind === 'findings' ? editing.item.id : 'new-fnd'} schema={findingFormSchema}
                  submitLabel={editing?.kind === 'findings' ? 'حفظ تعديل الملاحظة' : 'اضافة ملاحظة'}
                  defaults={editing?.kind === 'findings' ? editing.item
                    : { code: nextCode('FND', findings), title: '', severity: 'متوسطة', owner: '', dueDate: todayISO(), status: 'مفتوح', action: '' }}
                  fields={[
                    { name: 'code', label: 'الكود' }, { name: 'title', label: 'عنوان الملاحظة', wide: true },
                    { name: 'severity', label: 'الاهمية', type: 'select', options: SEVERITIES },
                    { name: 'owner', label: 'المسؤول عن الاجراء' },
                    { name: 'dueDate', label: 'موعد الاغلاق المستهدف', type: 'date' },
                    { name: 'status', label: 'الحالة', type: 'select', options: FINDING_STATUSES },
                    { name: 'action', label: 'الاجراء المطلوب', type: 'textarea', wide: true },
                  ]}
                  onSubmit={(v) => saveEntity('findings', v)} />
                <div className="cards-grid">
                  {[...findings].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((x) => (
                    <article key={x.id} className={clsx('card', isOverdue(x) && 'card-late')}>
                      <h3>{x.code} - {x.title}</h3>
                      <p>{x.owner} | الموعد {x.dueDate}{isOverdue(x) ? ' (متأخر)' : ''}</p>
                      <p className="muted">{x.action}</p>
                      <span className={clsx('chip', x.severity === 'عالية' && 'danger', x.severity === 'متوسطة' && 'warn', x.status === 'مغلق' && 'ok')}>
                        {x.severity} | {x.status}
                      </span>
                      <span className="row-actions">
                        <button type="button" aria-label="تعديل" onClick={() => setEditing({ kind: 'findings', item: x })}><Pencil size={16} /></button>
                        <button type="button" aria-label="حذف" onClick={() => { remove('findings', x.id); toast.success('تم حذف الملاحظة'); }}><Trash2 size={16} /></button>
                      </span>
                    </article>
                  ))}
                  {findings.length === 0 && <p className="muted">لا توجد ملاحظات بعد.</p>}
                </div>
              </>
            )}

            {tab === 'data' && (
              <>
                <h2>البيانات: استيراد وتصدير ونسخ احتياطي</h2>
                <div className="card">
                  <h3><Upload size={18} /> استيراد طلبات ادلة من CSV او Excel</h3>
                  <p className="muted">
                    الاعمدة المطلوبة: {IMPORT_HEADERS.join(', ')} (تقبل ايضا عناوين عربية مثل الكود والعنوان والمسؤول).
                    ستظهر معاينة واخطاء مرقمة برقم الصف قبل اي حفظ.
                  </p>
                  <label className="btn file-btn">
                    اختيار ملف للمعاينة
                    <input type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => onImportFile(e.target.files?.[0])} />
                  </label>
                  {importPreview && (
                    <div className="preview">
                      <h4>معاينة {importPreview.fileName}: {importPreview.valid.length} صف صالح</h4>
                      {importPreview.errors.length > 0 && (
                        <ul className="errors">
                          {importPreview.errors.map((e) => <li key={e.row}>صف {e.row}: {e.messages.join('، ')}</li>)}
                        </ul>
                      )}
                      <ul className="preview-list">
                        {importPreview.valid.slice(0, 10).map((v) => <li key={v.code}><b>{v.code}</b> {v.title} - {v.owner} - {v.dueDate}</li>)}
                      </ul>
                      {importPreview.valid.length > 10 && <p className="muted">و{importPreview.valid.length - 10} صف اخر...</p>}
                      <div className="btn-row">
                        <button type="button" className="btn primary" disabled={!importPreview.valid.length} onClick={confirmImport}>
                          استيراد الصفوف الصالحة فقط
                        </button>
                        <button type="button" className="btn" onClick={() => setImportPreview(null)}>الغاء المعاينة</button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="card">
                  <h3><Download size={18} /> تصدير وطباعة</h3>
                  <div className="btn-row">
                    <button type="button" className="btn" onClick={exportExcel}><FileSpreadsheet size={17} /> Excel باربع اوراق</button>
                    <button type="button" className="btn" onClick={exportCSV}><Download size={17} /> CSV لطلبات الادلة</button>
                    <button type="button" className="btn" onClick={() => window.print()}><Printer size={17} /> طباعة ملخص المتابعة</button>
                  </div>
                </div>

                <div className="card">
                  <h3><FileJson size={18} /> نسخة احتياطية JSON</h3>
                  <p className="muted">بياناتك محفوظة محليا في هذا المتصفح فقط (IndexedDB). خذ نسخة احتياطية قبل تغيير الجهاز او مسح بيانات المتصفح.</p>
                  <div className="btn-row">
                    <button type="button" className="btn" onClick={backup}>تنزيل نسخة احتياطية</button>
                    <label className="btn file-btn">
                      استعادة نسخة احتياطية
                      <input type="file" accept=".json,application/json" hidden onChange={(e) => restore(e.target.files?.[0])} />
                    </label>
                  </div>
                </div>

                <div className="card danger-zone">
                  <h3><Eraser size={18} /> بيانات توضيحية ومسح كامل</h3>
                  <div className="btn-row">
                    <button type="button" className="btn" onClick={loadSample}><Sparkles size={17} /> تحميل بيانات SAMPLE توضيحية</button>
                    <button type="button" className="btn danger" onClick={() => setWipeOpen(true)}>مسح كل البيانات</button>
                  </div>
                  <p className="muted">تحميل SAMPLE يستبدل البيانات الحالية ببيانات توضيحية موسومة. المسح الكامل يطلب كتابة كلمة مسح للتأكيد.</p>
                </div>
              </>
            )}

            {tab === 'guide' && (
              <div className="card guide">
                <h2>دليل الاستخدام</h2>
                <ol>
                  <li><b>ابدأ بطلبات الادلة PBC:</b> سجل كل مستند تحتاجه قبل الفحص، وحدد المسؤول عن تجهيزه وموعد التسليم، ثم حدث الحالة عند الاستلام والفحص حتى تصبح مقبول او يحتاج استكمال.</li>
                  <li><b>رتب الاولوية بالسحب:</b> قائمة الاولوية في تبويب الطلبات ترتب بالسحب او بلوحة المفاتيح، ويحفظ الترتيب تلقائيا في متصفحك.</li>
                  <li><b>افهرس اوراق العمل:</b> اعط كل ورقة مرجعا ثابتا مثل WP-A1 واربطها بكود طلب الدليل، وسجل المعد والفاحص والحالة.</li>
                  <li><b>وثق العينات:</b> اكتب المجتمع المفحوص وطريقة الاختيار ومراجع البنود المختارة والنتيجة، حتى يستطيع غيرك تتبع كيف اخترت البنود.</li>
                  <li><b>تابع الملاحظات:</b> حول كل فرق او مستند ناقص الى ملاحظة بمسؤول واجراء وموعد، ولا تغلقها الا بدليل اغلاق موثق.</li>
                  <li><b>استورد واصدر:</b> من تبويب البيانات استورد طلبات من CSV او Excel مع معاينة واخطاء مرقمة، وصدر Excel باربع اوراق او CSV، واطبع ملخص المتابعة.</li>
                  <li><b>احفظ نسخة احتياطية:</b> البيانات محلية في متصفحك فقط، فنزل نسخة JSON دوريا. المسح الكامل يطلب كتابة مسح.</li>
                </ol>
                <p className="muted">
                  حدود الاداة: تنظيم وتجهيز ومتابعة فقط. لا تصدر راي مراجعة، ولا تحل محل حكم المحاسب او المراجع،
                  ولا تدعي تطبيق معايير بعينها. البيانات التوضيحية موسومة SAMPLE وليست بيانات شركة حقيقية.
                </p>
                <p className="muted">اعداد: احمد عزت احمد - محاسب، تقارير مالية ومطابقة ايرادات واكسل.</p>
              </div>
            )}
          </motion.section>
        </AnimatePresence>
      </main>

      <footer className="footer no-print">
        طلبات الادلة واوراق العمل - احمد عزت احمد | البيانات محفوظة محليا في متصفحك فقط
      </footer>

      {wipeOpen && (
        <div className="modal-backdrop no-print" role="dialog" aria-modal="true" aria-label="تأكيد المسح الكامل">
          <motion.div className="modal card" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}>
            <h3>مسح كل البيانات نهائيا؟</h3>
            <p>سيحذف كل طلبات الادلة واوراق العمل والعينات والملاحظات من هذا المتصفح. اكتب كلمة <b>مسح</b> للتأكيد.</p>
            <input value={wipeText} onChange={(e) => setWipeText(e.target.value)} placeholder="اكتب: مسح" aria-label="اكتب مسح للتأكيد" />
            <div className="btn-row">
              <button type="button" className="btn danger" disabled={wipeText.trim() !== 'مسح'} onClick={doWipe}>تأكيد المسح</button>
              <button type="button" className="btn" onClick={() => { setWipeOpen(false); setWipeText(''); }}>الغاء</button>
            </div>
          </motion.div>
        </div>
      )}

      <section className="print-area">
        <h1>ملخص متابعة طلبات الادلة واوراق العمل</h1>
        <p>احمد عزت احمد | تاريخ الطباعة {todayISO()}</p>
        <p>طلبات ادلة: {stats.pbcTotal} (مقبول {stats.pbcDone}، متأخر {stats.pbcOverdue}) | اوراق عمل: {stats.wpTotal} |
          سجلات عينات: {stats.sampleLogs} | ملاحظات مفتوحة: {stats.findingsOpen}</p>
        <h2>طلبات الادلة</h2>
        <table><thead><tr><th>الكود</th><th>الطلب</th><th>المسؤول</th><th>الموعد</th><th>الحالة</th></tr></thead>
          <tbody>{pbc.map((x) => <tr key={x.id}><td>{x.code}</td><td>{x.title}</td><td>{x.owner}</td><td>{x.dueDate}</td><td>{x.status}</td></tr>)}</tbody></table>
        <h2>الملاحظات المفتوحة</h2>
        <table><thead><tr><th>الكود</th><th>الملاحظة</th><th>المسؤول</th><th>الموعد</th><th>الحالة</th></tr></thead>
          <tbody>{findings.filter((x) => x.status !== 'مغلق').map((x) => <tr key={x.id}><td>{x.code}</td><td>{x.title}</td><td>{x.owner}</td><td>{x.dueDate}</td><td>{x.status}</td></tr>)}</tbody></table>
      </section>
    </div>
  );
}
