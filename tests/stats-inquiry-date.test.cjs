const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const membershipRows = [
  { product: '6개월', sales_manager: '테스트직원', total_payment: 264000, registered_date: '2026-11-02',
    inquiry: { inquiry_date: '2026-11-02', category: '재등록' } },
  { product: '12개월', sales_manager: '테스트직원', total_payment: 330000, registered_date: '2026-11-02',
    inquiry: { inquiry_date: '2026-10-30', category: '재등록' } },
];

async function flush() { await new Promise(resolve => setImmediate(resolve)); }

async function renderStats(t, { fcRows = membershipRows, ptRows = [], excluded = [] } = {}) {
  const dom = new JSDOM('<!doctype html><div id="tab-stats"></div>', {
    url: 'https://membership.example.test/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  t.after(() => dom.window.close());
  const { window } = dom;
  const ActualDate = window.Date;
  window.Date = class extends ActualDate {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 2, 18, 13])); }
    static now() { return new ActualDate(2026, 10, 2, 18, 13).getTime(); }
  };
  window.localStorage.setItem('stats.fc_excluded_products', JSON.stringify(excluded));
  const queries = [], copied = [];
  window.supabase = {
    from(table) {
      const spec = { table, selection: '', filters: [] };
      const query = {
        select(selection) { spec.selection = selection; return this; },
        gte(field, value) { spec.filters.push(['gte', field, value]); return this; },
        lte(field, value) { spec.filters.push(['lte', field, value]); return this; },
        eq(field, value) { spec.filters.push(['eq', field, value]); return this; },
        not() { return this; }, order() { return this; },
        then(resolve, reject) {
          queries.push(spec);
          let rows = table === 'registrations' ? structuredClone(fcRows)
            : table === 'pt_registrations' ? structuredClone(ptRows) : [];
          if (spec.selection.includes('inquiry:inquiries!inner(')) rows = rows.filter(row => row.inquiry);
          rows = rows.filter(row => spec.filters.every(([op, field, expected]) => {
            const actual = field.split('.').reduce((value, part) => value?.[part], row);
            if (actual == null) return false;
            return op === 'gte' ? actual >= expected : op === 'lte' ? actual <= expected : actual === expected;
          }));
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  window.Toast = { success() {}, error() {} };
  Object.defineProperty(window.navigator, 'clipboard', { value: {
    async writeText(text) { copied.push(text); },
  } });
  for (const file of ['js/utils.js', 'js/tabs/stats.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), dom.getInternalVMContext(), { filename: file });
  }
  window.eval('StatsTab.init()');
  for (let i = 0; i < 20 && !window.document.querySelector('#weeklyBreakdown table'); i++) await flush();
  assert.ok(window.document.querySelector('#weeklyBreakdown table'), 'the revenue screen finishes loading');
  return { window, doc: window.document, queries, copied };
}

function cardRow(doc, label) {
  const row = [...doc.querySelectorAll('.stats-current-column .stats-row')]
    .find(element => element.querySelector('span')?.textContent === label);
  assert.ok(row, `revenue row ${label} exists`);
  return row.querySelector('b').textContent.trim();
}

test('a 264000 November inquiry and a 330000 October inquiry produce 240000 November FC revenue', async t => {
  const { doc } = await renderStats(t);
  assert.equal(cardRow(doc, 'FC 총 매출 (부가세 제외)'), '240,000원');
  assert.equal(cardRow(doc, 'FC 금일 매출'), '240,000원');
  assert.deepEqual([...doc.querySelectorAll('.stats-today-value')].map(element => element.textContent), ['240,000원', '240,000원']);
  const priorMonth = doc.querySelector('.stats-compare-row .stats-card-v2');
  assert.equal(priorMonth.querySelector('.stats-total').textContent, '300,000원');
});

test('staff membership totals use inquiry date and retain the new/renewal split', async t => {
  const { window, doc } = await renderStats(t);
  const totalCells = () => [...doc.querySelectorAll('#staffBodyFc tfoot td')].map(cell => cell.textContent.trim());
  assert.equal(totalCells()[1], '1건');
  assert.equal(totalCells()[2], '240,000원');
  assert.match(totalCells()[4], /240,000원.*1건/);
  const month = doc.querySelector('select[data-card="fc"][data-field="sub"]');
  month.value = '10';
  month.dispatchEvent(new window.Event('change'));
  await flush();
  assert.equal(totalCells()[1], '1건');
  assert.equal(totalCells()[2], '300,000원');
});

test('weekly membership buckets follow inquiry weeks rather than registration weeks', async t => {
  const rows = [{ ...membershipRows[0], inquiry: { inquiry_date: '2026-11-01', category: '신규' } }];
  const { doc } = await renderStats(t, { fcRows: rows });
  const weeks = doc.querySelectorAll('#weeklyBreakdown tbody tr');
  assert.equal(weeks[0].querySelectorAll('td')[2].textContent, '240,000원');
  assert.equal(weeks[1].querySelectorAll('td')[2].textContent, '0원');
  assert.equal(cardRow(doc, 'FC 금일 매출'), '0원');
  assert.equal(cardRow(doc, 'FC 총 매출 (부가세 제외)'), '240,000원');
});

test('excluded products stay excluded and PT continues to use its contract date', async t => {
  const { doc } = await renderStats(t, {
    fcRows: [...membershipRows,
      { ...membershipRows[0], product: '쿠폰', total_payment: 110000 },
      { ...membershipRows[0], total_payment: 220000, inquiry: null },
    ],
    excluded: ['쿠폰'],
    ptRows: [{ contract_date: '2026-11-02', contract_amount: 100000, category: '신규', contract_trainer: { name: '테스트코치' } }],
  });
  assert.equal(cardRow(doc, 'FC 총 매출 (부가세 제외)'), '240,000원');
  assert.equal(cardRow(doc, 'PT 매출 (계약금액)'), '100,000원');
  assert.equal(cardRow(doc, 'PT 금일 매출'), '100,000원');
  assert.equal(doc.querySelector('.stats-today-value').textContent, '340,000원');
});

test('copied revenue reports use the same corrected inquiry-date FC totals', async t => {
  const { doc, copied } = await renderStats(t);
  doc.querySelector('#stats-kakao-copy').click();
  await flush();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /FC 금일 매출 240,000원/);
  assert.match(copied[0], /총 누적매출 240,000원/);
});

test('all three membership aggregations filter their joined inquiry date at the server', async t => {
  const { queries, doc } = await renderStats(t);
  const revenueQueries = queries.filter(spec => spec.table === 'registrations' && spec.filters.length);
  assert.ok(revenueQueries.length >= 7, 'cards, staff totals and weekly breakdown all query their periods');
  for (const spec of revenueQueries) {
    assert.match(spec.selection, /inquiry:inquiries!inner\([^)]*inquiry_date/);
    assert.deepEqual(spec.filters.map(filter => filter[1]), ['inquiry.inquiry_date', 'inquiry.inquiry_date']);
  }
  assert.match(doc.querySelector('.stats-today-hint').textContent, /회원권.*문의일.*PT.*계약일/);
});
