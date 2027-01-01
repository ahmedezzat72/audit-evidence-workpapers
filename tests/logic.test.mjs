import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMoneyToPiasters, formatMoney, sumPiasters, computeStats, isOverdue,
  reorderByIds, nextCode, validateImportRows, validateBackup, sampleData,
  pbcFormSchema, sampleFormSchema,
} from '../src/logic.js';

test('money is integer piasters, arabic digits accepted, bad input rejected', () => {
  assert.equal(parseMoneyToPiasters('1250.50'), 125050);
  assert.equal(parseMoneyToPiasters('١٢٥٠٫٥'), 125050);
  assert.equal(parseMoneyToPiasters('1,000'), 100000);
  assert.equal(parseMoneyToPiasters(''), 0);
  assert.equal(parseMoneyToPiasters('12.345'), null);
  assert.equal(parseMoneyToPiasters('abc'), null);
});

test('dinero formatting and summing in piasters', () => {
  assert.equal(formatMoney(123456), '1,234.56 ج.م');
  assert.equal(formatMoney(0), '0.00 ج.م');
  assert.equal(sumPiasters([100050, 250, -300]), 100000);
  assert.equal(sumPiasters([]), 0);
});

test('stats: completion, overdue, exceptions, open findings', () => {
  const s = computeStats({
    pbc: [
      { status: 'مقبول', dueDate: '2027-01-01', amountPiasters: 10000 },
      { status: 'مطلوب', dueDate: '2026-12-01', amountPiasters: 5000 },
    ],
    workpapers: [{ status: 'مغلق' }, { status: 'مسودة' }],
    samples: [
      { sampleSize: 10, result: 'بدون ملاحظة', amountPiasters: 7000 },
      { sampleSize: 5, result: 'مستند ناقص', amountPiasters: 3000 },
    ],
    findings: [
      { status: 'مفتوح', severity: 'عالية', dueDate: '2026-12-01' },
      { status: 'مغلق', severity: 'عالية', dueDate: '2026-12-01' },
    ],
  }, '2027-01-01');
  assert.equal(s.pbcCompletion, 50);
  assert.equal(s.pbcOverdue, 1);
  assert.equal(s.wpClosed, 1);
  assert.equal(s.sampleItems, 15);
  assert.equal(s.exceptionRate, 50);
  assert.equal(s.testedPiasters, 10000);
  assert.equal(s.findingsOpen, 1);
  assert.equal(s.findingsHighOpen, 1);
  assert.equal(s.findingsOverdue, 1);
});

test('overdue excludes accepted and closed', () => {
  assert.equal(isOverdue({ status: 'مقبول', dueDate: '2020-01-01' }, '2027-01-01'), false);
  assert.equal(isOverdue({ status: 'مفتوح', dueDate: '2020-01-01' }, '2027-01-01'), true);
});

test('priority reorder rewrites persisted sortOrder', () => {
  const list = [{ id: 'a', sortOrder: 0 }, { id: 'b', sortOrder: 1 }, { id: 'c', sortOrder: 2 }];
  const out = reorderByIds(list, 'c', 'a');
  assert.deepEqual(out.map((x) => [x.id, x.sortOrder]), [['c', 0], ['a', 1], ['b', 2]]);
  assert.deepEqual(reorderByIds(list, 'a', 'missing').map((x) => x.id), ['a', 'b', 'c']);
});

test('next code increments from existing codes', () => {
  assert.equal(nextCode('PBC', [{ code: 'PBC-009' }, { code: 'PBC-002' }]), 'PBC-010');
  assert.equal(nextCode('WP', []), 'WP-001');
});

test('import validation: numbered errors, duplicates, arabic headers', () => {
  const { valid, errors } = validateImportRows([
    { code: 'PBC-100', title: 'كشف بنك', owner: 'الخزينة', area: 'خزينة وبنوك', dueDate: '2027-02-01', status: 'مطلوب', amount: '100.25' },
    { code: 'PBC-100', title: 'مكرر', owner: 'x y', dueDate: '01/02/2027', amount: 'abc' },
    { 'الكود': 'PBC-101', 'العنوان': 'جرد مخزون', 'المسؤول': 'المخزن', 'الموعد': '2027-02-03' },
    {},
  ], ['PBC-001']);
  assert.equal(valid.length, 2);
  assert.equal(valid[0].amountPiasters, 10025);
  assert.equal(valid[1].area, 'عام');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].row, 3);
  assert.ok(errors[0].messages.length >= 3);
});

test('zod form schemas reject short titles and bad amounts', () => {
  const bad = pbcFormSchema.safeParse({ code: 'PBC-1', title: 'x', owner: 'ab', area: 'عام', dueDate: '2027-01-01', status: 'مطلوب', amount: '1.234', note: '' });
  assert.equal(bad.success, false);
  const ok = sampleFormSchema.safeParse({ code: 'SMP-1', population: 'فواتير', method: 'اكبر قيم', sampleSize: '12', selectedRefs: 'INV-1', result: 'بدون ملاحظة', amount: '10', note: '' });
  assert.equal(ok.success, true);
  assert.equal(ok.data.sampleSize, 12);
});

test('backup validation and SAMPLE data are labelled', () => {
  assert.equal(validateBackup({ app: 'other', version: 1, pbc: [], workpapers: [], samples: [], findings: [] }).ok, false);
  const sample = sampleData('2027-01-01');
  assert.equal(validateBackup({ app: 'audit-evidence-workpapers', version: 1, ...sample }).ok, true);
  assert.ok(sample.pbc.every((x) => x.title.includes('SAMPLE')));
});
