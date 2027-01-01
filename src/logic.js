import { z } from 'zod';
import { dinero, EGP, toDecimal, add, toSnapshot } from 'dinero.js';

// اداة تجهيز ورقابة فقط: طلبات ادلة وفهرس اوراق عمل وعينات ومتابعة ملاحظات.
// لا تصدر راي مراجعة ولا تدعي تطبيق معايير محاسبة او مراجعة.

export const PBC_STATUSES = ['مطلوب', 'مستلم جزئيا', 'مستلم', 'قيد الفحص', 'مقبول', 'يحتاج استكمال'];
export const PBC_DONE = ['مقبول'];
export const AREAS = ['مبيعات وايرادات', 'مشتريات وموردون', 'خزينة وبنوك', 'مخزون', 'مرتبات', 'اصول ثابتة', 'ضرائب', 'عام'];
export const WP_STATUSES = ['مسودة', 'جاهز للفحص', 'تم فحصه', 'مغلق'];
export const SAMPLE_METHODS = ['اختيار عشوائي موثق', 'اختيار طبقي', 'اكبر قيم', 'اختيار حكمي موثق السبب'];
export const SAMPLE_RESULTS = ['بدون ملاحظة', 'يوجد فرق يحتاج متابعة', 'مستند ناقص', 'قيد الاستكمال'];
export const SEVERITIES = ['منخفضة', 'متوسطة', 'عالية'];
export const FINDING_STATUSES = ['مفتوح', 'قيد التنفيذ', 'بانتظار دليل الاغلاق', 'مغلق'];

const arabicDigits = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));

/** يحول مبلغا مكتوبا بالجنيه الى قروش صحيحة (integer piasters). يرجع null عند الخطا. */
export function parseMoneyToPiasters(input) {
  if (input === null || input === undefined || input === '') return 0;
  const s = arabicDigits(input).replace(/[,٬\s]/g, '').replace('٫', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const piasters = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(piasters)) return null;
  return neg ? -piasters : piasters;
}

/** تنسيق قروش صحيحة عبر Dinero.js بعملة EGP (الاس 2). */
export function formatMoney(piasters) {
  const p = Number.isSafeInteger(piasters) ? piasters : 0;
  const decimal = toDecimal(dinero({ amount: p, currency: EGP }));
  const [whole, frac = '00'] = String(decimal).split('.');
  const grouped = Number(whole).toLocaleString('en-US');
  return `${grouped}.${(frac + '00').slice(0, 2)} ج.م`;
}

/** جمع مبالغ بالقروش عبر Dinero.js بدون كسور عائمة. */
export function sumPiasters(list) {
  if (!list.length) return 0;
  const total = list.reduce(
    (acc, p) => add(acc, dinero({ amount: Number.isSafeInteger(p) ? p : 0, currency: EGP })),
    dinero({ amount: 0, currency: EGP }),
  );
  return toSnapshot(total).amount;
}

export const todayISO = (d = new Date()) => d.toISOString().slice(0, 10);

export function isOverdue(item, today = todayISO()) {
  return Boolean(item?.dueDate && item.dueDate < today && !PBC_DONE.includes(item.status) && item.status !== 'مغلق');
}

export function daysBetween(fromISO, toISO) {
  const a = Date.parse(fromISO); const b = Date.parse(toISO);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function computeStats(state, today = todayISO()) {
  const { pbc = [], workpapers = [], samples = [], findings = [] } = state || {};
  const pbcDone = pbc.filter((x) => PBC_DONE.includes(x.status)).length;
  const pbcOverdue = pbc.filter((x) => isOverdue(x, today)).length;
  const wpClosed = workpapers.filter((x) => x.status === 'مغلق' || x.status === 'تم فحصه').length;
  const sampleItems = samples.reduce((n, s) => n + (Number(s.sampleSize) || 0), 0);
  const sampleExceptions = samples.filter((s) => s.result !== 'بدون ملاحظة').length;
  const openFindings = findings.filter((f) => f.status !== 'مغلق');
  return {
    pbcTotal: pbc.length, pbcDone, pbcOverdue,
    pbcCompletion: pbc.length ? Math.round((pbcDone / pbc.length) * 100) : 0,
    wpTotal: workpapers.length, wpClosed,
    wpCompletion: workpapers.length ? Math.round((wpClosed / workpapers.length) * 100) : 0,
    sampleLogs: samples.length, sampleItems, sampleExceptions,
    exceptionRate: samples.length ? Math.round((sampleExceptions / samples.length) * 100) : 0,
    testedPiasters: sumPiasters(samples.map((s) => s.amountPiasters || 0)),
    linkedPiasters: sumPiasters(pbc.map((x) => x.amountPiasters || 0)),
    findingsTotal: findings.length, findingsOpen: openFindings.length,
    findingsHighOpen: openFindings.filter((f) => f.severity === 'عالية').length,
    findingsOverdue: findings.filter((f) => isOverdue(f, today)).length,
  };
}

/** اعادة ترتيب قائمة الاولوية واعادة كتابة sortOrder بشكل ثابت قابل للحفظ. */
export function reorderByIds(list, activeId, overId) {
  const sorted = [...list].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const from = sorted.findIndex((x) => x.id === activeId);
  const to = sorted.findIndex((x) => x.id === overId);
  if (from < 0 || to < 0 || from === to) return sorted;
  const [moved] = sorted.splice(from, 1);
  sorted.splice(to, 0, moved);
  return sorted.map((x, i) => ({ ...x, sortOrder: i }));
}

export function nextCode(prefix, items, field = 'code') {
  let max = 0;
  for (const it of items || []) {
    const m = String(it[field] || '').match(/(\d+)\s*$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

// ---------- Zod schemas (نماذج الادخال) ----------
const req = (label, max = 160) => z.string().trim().min(2, `${label} مطلوب (حرفان على الاقل)`).max(max, `${label} طويل جدا`);
const dateReq = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ مطلوب بصيغة سنة-شهر-يوم');
const moneyStr = z.string().trim().refine((v) => parseMoneyToPiasters(v) !== null, 'المبلغ غير صحيح، اكتبه بالجنيه مثل 1250.50');

export const pbcFormSchema = z.object({
  code: req('الكود', 30), title: req('عنوان الطلب'), owner: req('المسؤول عن التجهيز', 80),
  area: z.enum(AREAS), dueDate: dateReq, status: z.enum(PBC_STATUSES), amount: moneyStr,
  note: z.string().trim().max(400).optional().default(''),
});
export const workpaperFormSchema = z.object({
  code: req('مرجع ورقة العمل', 30), title: req('عنوان ورقة العمل'), linkedPbc: z.string().trim().max(30).optional().default(''),
  preparer: req('المعد', 80), reviewer: z.string().trim().max(80).optional().default(''),
  status: z.enum(WP_STATUSES), note: z.string().trim().max(400).optional().default(''),
});
export const sampleFormSchema = z.object({
  code: req('كود سجل العينة', 30), population: req('المجتمع او الملف المفحوص'), method: z.enum(SAMPLE_METHODS),
  sampleSize: z.coerce.number({ invalid_type_error: 'حجم العينة رقم' }).int('حجم العينة عدد صحيح').min(1, 'حجم العينة واحد على الاقل').max(100000),
  selectedRefs: req('مراجع البنود المختارة', 500), result: z.enum(SAMPLE_RESULTS), amount: moneyStr,
  note: z.string().trim().max(400).optional().default(''),
});
export const findingFormSchema = z.object({
  code: req('كود الملاحظة', 30), title: req('عنوان الملاحظة'), severity: z.enum(SEVERITIES),
  owner: req('المسؤول عن الاجراء', 80), dueDate: dateReq, status: z.enum(FINDING_STATUSES),
  action: req('الاجراء المطلوب', 500),
});

// ---------- استيراد طلبات الادلة: تحقق صف صف مع اخطاء مرقمة ----------
export const IMPORT_HEADERS = ['code', 'title', 'owner', 'area', 'dueDate', 'status', 'amount', 'note'];
const HEADER_ALIASES = {
  code: ['code', 'الكود', 'كود الطلب'], title: ['title', 'العنوان', 'عنوان الطلب'],
  owner: ['owner', 'المسؤول', 'المسؤول عن التجهيز'], area: ['area', 'المجال'],
  dueDate: ['dueDate', 'due_date', 'تاريخ الاستحقاق', 'الموعد'], status: ['status', 'الحالة'],
  amount: ['amount', 'المبلغ', 'المبلغ المرتبط'], note: ['note', 'ملاحظة', 'ملاحظات'],
};
export function normalizeImportRow(raw) {
  const out = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    const found = Object.keys(raw || {}).find((k) => aliases.includes(String(k).trim()));
    out[key] = found ? String(raw[found] ?? '').trim() : '';
  }
  return out;
}

/** rows: مصفوفة كائنات خام. يرجع valid جاهزة للحفظ وerrors مرقمة برقم الصف في الملف (العنوان صف 1). */
export function validateImportRows(rows, existingCodes = []) {
  const valid = []; const errors = []; const seen = new Set(existingCodes);
  (rows || []).forEach((raw, i) => {
    const rowNo = i + 2;
    const r = normalizeImportRow(raw);
    if (!Object.values(r).some(Boolean)) return; // صف فارغ يتجاهل
    const msgs = [];
    if (!r.code) msgs.push('الكود مفقود');
    else if (seen.has(r.code)) msgs.push(`الكود ${r.code} مكرر`);
    if (r.title.length < 2) msgs.push('العنوان مفقود او قصير');
    if (r.owner.length < 2) msgs.push('المسؤول مفقود');
    if (r.area && !AREAS.includes(r.area)) msgs.push(`المجال غير معروف: ${r.area}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.dueDate)) msgs.push('تاريخ الاستحقاق يجب ان يكون YYYY-MM-DD');
    if (r.status && !PBC_STATUSES.includes(r.status)) msgs.push(`الحالة غير معروفة: ${r.status}`);
    const piasters = parseMoneyToPiasters(r.amount);
    if (piasters === null) msgs.push('المبلغ غير صحيح');
    if (msgs.length) { errors.push({ row: rowNo, messages: msgs }); return; }
    seen.add(r.code);
    valid.push({
      code: r.code, title: r.title, owner: r.owner, area: r.area || 'عام', dueDate: r.dueDate,
      status: r.status || 'مطلوب', amountPiasters: piasters, note: r.note || '',
    });
  });
  return { valid, errors };
}

// ---------- نسخة احتياطية JSON ----------
const entity = z.object({ id: z.string().min(1) }).passthrough();
export const backupSchema = z.object({
  app: z.literal('audit-evidence-workpapers'),
  version: z.number().int().min(1),
  pbc: z.array(entity), workpapers: z.array(entity), samples: z.array(entity), findings: z.array(entity),
});
export function validateBackup(obj) {
  const parsed = backupSchema.safeParse(obj);
  if (!parsed.success) return { ok: false, error: 'الملف ليس نسخة احتياطية صالحة لهذا المشروع' };
  return { ok: true, data: parsed.data };
}

/** بيانات توضيحية فقط SAMPLE، لا تحمل الا بطلب صريح من المستخدم. */
export function sampleData(today = todayISO()) {
  const d = (offset) => { const x = new Date(`${today}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + offset); return x.toISOString().slice(0, 10); };
  return {
    pbc: [
      { id: 'sample-pbc-1', code: 'PBC-001', title: 'SAMPLE كشف مبيعات الشهر ومطابقته مع التحصيلات', owner: 'محاسب الايرادات', area: 'مبيعات وايرادات', dueDate: d(-2), status: 'يحتاج استكمال', amountPiasters: 48500000, note: 'بيانات توضيحية فقط', sortOrder: 0 },
      { id: 'sample-pbc-2', code: 'PBC-002', title: 'SAMPLE كشوف حساب البنوك ومذكرات التسوية', owner: 'امين الخزينة', area: 'خزينة وبنوك', dueDate: d(3), status: 'مستلم', amountPiasters: 12075025, note: 'بيانات توضيحية فقط', sortOrder: 1 },
      { id: 'sample-pbc-3', code: 'PBC-003', title: 'SAMPLE جرد المخزون ومحاضر العد', owner: 'مسؤول المخزن', area: 'مخزون', dueDate: d(6), status: 'مطلوب', amountPiasters: 0, note: 'بيانات توضيحية فقط', sortOrder: 2 },
      { id: 'sample-pbc-4', code: 'PBC-004', title: 'SAMPLE ملف مرتبات الشهر وكشوف السلف', owner: 'شؤون العاملين', area: 'مرتبات', dueDate: d(-5), status: 'مقبول', amountPiasters: 9650000, note: 'بيانات توضيحية فقط', sortOrder: 3 },
    ],
    workpapers: [
      { id: 'sample-wp-1', code: 'WP-A1', title: 'SAMPLE مطابقة المبيعات مع التحصيلات اليومية', linkedPbc: 'PBC-001', preparer: 'احمد عزت', reviewer: '', status: 'جاهز للفحص', note: 'فروق التوقيت موثقة في الملاحظات' },
      { id: 'sample-wp-2', code: 'WP-B1', title: 'SAMPLE فحص تسوية البنك وبنود التسوية القديمة', linkedPbc: 'PBC-002', preparer: 'احمد عزت', reviewer: '', status: 'مسودة', note: '' },
    ],
    samples: [
      { id: 'sample-s-1', code: 'SMP-001', population: 'SAMPLE فواتير مبيعات الشهر', method: 'اختيار عشوائي موثق', sampleSize: 25, selectedRefs: 'INV-101, INV-118, INV-140 ...', result: 'مستند ناقص', amountPiasters: 7320050, note: 'فاتورة واحدة بدون ايصال تحصيل مرفق' },
    ],
    findings: [
      { id: 'sample-f-1', code: 'FND-001', title: 'SAMPLE بنود تسوية بنكية قديمة بدون متابعة', severity: 'متوسطة', owner: 'امين الخزينة', dueDate: d(7), status: 'قيد التنفيذ', action: 'توثيق سبب كل بند واغلاق ما تمت تسويته بدليل' },
      { id: 'sample-f-2', code: 'FND-002', title: 'SAMPLE اختلاف عد مخزون صنف واحد عن الدفتر', severity: 'عالية', owner: 'مسؤول المخزن', dueDate: d(-1), status: 'مفتوح', action: 'اعادة عد الصنف بحضور محاسب وتوثيق الفرق' },
    ],
  };
}
