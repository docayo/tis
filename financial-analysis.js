// AFA — Financial Analysis (online) - v3
// Writes through TIS.upsertLearnerTerm with a whitelist matching offline MIRROR_FIELDS.
// 1st term 2026 is read-only.
(function () {
  'use strict';

  var state = {
    term: '1st', year: 2026,
    learners: [], terms: {}, payments: {}, additions: {},
    expandedClasses: {}, expandedLearners: {},
    showExited: false, unlocked: false
  };

  // ---- passcode ----
  function expectedPasscode() {
    var d = new Date();
    return String(d.getMonth() + 1).padStart(2, '0') + d.getFullYear();
  }
  function unlock() {
    var v = document.getElementById('passcode').value.trim();
    if (v === expectedPasscode()) {
      state.unlocked = true;
      document.getElementById('gate').style.display = 'none';
      document.getElementById('app').style.display = '';
      boot();
    } else {
      document.getElementById('gateErr').textContent = 'Incorrect.';
    }
  }
  document.getElementById('gateBtn').onclick = unlock;
  document.getElementById('passcode').addEventListener('keydown', function(e){ if (e.key === 'Enter') unlock(); });

  // ---- helpers ----
  function esc(s) { return (s === null || s === undefined ? '' : String(s)).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function money(v) { return '₦' + Number(v || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function num(v) { return Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')) || 0; }
  function isSacred(t, y) { return String(t) === '1st' && Number(y) === 2026; }
  function setStatus(msg, err) { var s = document.getElementById('status'); s.textContent = msg || ''; s.className = err ? 'err' : ''; }
  function setError(msg) { var e = document.getElementById('error'); if (!msg) { e.style.display = 'none'; return; } e.textContent = msg; e.style.display = 'block'; }

  // 15 editable fields (WHITELIST)
  var FEE_FIELDS = [
    ['tuition','Tuition'],
    ['other_bills_major','Text Books'],
    ['other_bills_minor','Dept Text Book'],
    ['books','NoteBooks'],
    ['uniform','Uniform'],
    ['sportswear','Sportswear'],
    ['waist_coat','Waist Coat'],
    ['tie','Tie'],
    ['extra_lesson','Extra Lesson'],
    ['special_lesson','Special Lesson'],
    ['registration_fee','Registration Fee'],
    ['scholarship','Scholarship / Deductions'],
    ['founders_scholarship','Founders Scholarship'],
    ['additions','Additions'],
    ['balance_bf','Balance B/F (editable)']
  ];
  var SAVE_WHITELIST = ['tuition','other_bills_major','other_bills_minor','books','uniform','sportswear','waist_coat','tie','extra_lesson','special_lesson','registration_fee','scholarship','founders_scholarship','additions','balance_bf'];

  async function boot() {
    wire();
    await populateYears();
    await load();
  }

  async function populateYears() {
    var sel = document.getElementById('year');
    var years = [];
    try {
      var tr = await window.TIS.listTerms();
      if (tr && tr.ok && Array.isArray(tr.data)) {
        var seen = {};
        tr.data.forEach(function (r) { if (r && r.year && !seen[r.year]) { seen[r.year] = true; years.push(Number(r.year)); } });
      }
    } catch (e) { console.error('populateYears', e); }
    if (!years.length) years = [2026, 2027, 2028];
    years.sort(function (a, b) { return b - a; });
    sel.innerHTML = '';
    years.forEach(function (y) { var o = document.createElement('option'); o.value = y; o.textContent = String(y); sel.appendChild(o); });
    if (!years.length) { var o2 = document.createElement('option'); o2.value = 2026; o2.textContent = '2026'; sel.appendChild(o2); }
    state.year = Number(sel.value) || 2026;
  }

  async function load() {
    setError('');
    setStatus('Loading…');
    state.term = document.getElementById('term').value;
    state.year = Number(document.getElementById('year').value) || 2026;
    state.expandedClasses = {};
    state.expandedLearners = {};
    try {
      var lr = await window.TIS.listLearners();
      if (!lr || !lr.ok) { setError('listLearners: ' + (lr && lr.error || 'failed')); setStatus('Load failed', true); return; }
      var all = (lr.data || []);
      state.learners = state.showExited ? all.slice() : all.filter(function (l) {
        return !(l.date_of_withdrawal && String(l.date_of_withdrawal).trim() && String(l.date_of_withdrawal).trim() !== 'N/A')
            && !(l.class_at_withdrawal && String(l.class_at_withdrawal).trim() && String(l.class_at_withdrawal).trim() !== 'N/A')
            && !(l.exit_reason && String(l.exit_reason).trim() && String(l.exit_reason).trim() !== 'N/A');
      });
      var tr = await window.TIS.listLearnerTerms(state.term, state.year);
      state.terms = {};
      if (tr && tr.ok) { (tr.data || []).forEach(function (t) { state.terms[t.learner_id] = t; }); }
      else if (tr) { setError('listLearnerTerms: ' + (tr.error || 'failed')); }
      state.payments = {};
      state.additions = {};
      await Promise.all(state.learners.map(async function (l) {
        try { var p = await window.TIS.listLearnerPayments(l.id, state.term, state.year); state.payments[l.id] = (p && p.ok && Array.isArray(p.data)) ? p.data : []; } catch (e) { state.payments[l.id] = []; }
        try { var a = await window.TIS.listLearnerAdditions(l.id, state.term, state.year); state.additions[l.id] = (a && a.ok && Array.isArray(a.data)) ? a.data : []; } catch (e) { state.additions[l.id] = []; }
      }));
      updateSummary();
      render();
      setStatus('Loaded ' + state.learners.length + ' learners, ' + Object.keys(state.terms).length + ' term rows');
    } catch (e) {
      setError('Load error: ' + (e && e.message ? e.message : String(e)));
      setStatus('Load failed', true);
    }
  }

  function updateSummary() {
    var expected = 0, collected = 0, outstanding = 0, credits = 0, debtors = 0, receipts = 0;
    state.learners.forEach(function (l) {
      var t = state.terms[l.id] || {};
      expected += num(t.bill);
      collected += num(t.total_part_payment);
      var cf = num(t.balance_cf);
      if (cf > 0) { outstanding += cf; debtors++; } else if (cf < 0) { credits += -cf; }
      receipts += (state.payments[l.id] || []).length;
    });
    document.getElementById('sumExpected').textContent = money(expected);
    document.getElementById('sumExpectedMeta').textContent = state.learners.length + ' active learners';
    document.getElementById('sumCollected').textContent = money(collected);
    document.getElementById('sumCollectedMeta').textContent = receipts + ' receipts in term window';
    document.getElementById('sumOutstanding').textContent = money(outstanding);
    document.getElementById('sumOutstandingMeta').textContent = debtors + ' learners owing' + (credits > 0 ? ' (' + money(credits) + ' credits)' : '');
    document.getElementById('sLearners').textContent = state.learners.length;
    document.getElementById('sExpected').textContent = money(expected);
    document.getElementById('sCollected').textContent = money(collected);
    document.getElementById('sOutstanding').textContent = money(outstanding);
  }

  function render() {
    var sacred = isSacred(state.term, state.year);
    var search = (document.getElementById('search').value || '').toLowerCase();
    var groups = {};
    state.learners.forEach(function (l) {
      if (search && String(l.name || '').toLowerCase().indexOf(search) === -1 && String(l.pin || '').toLowerCase().indexOf(search) === -1) return;
      var cn = l.class_name || 'Unassigned';
      if (!groups[cn]) groups[cn] = [];
      groups[cn].push(l);
    });
    var html = '';
    if (sacred) html += '<div class="learning-sacred-notice"><b>Read-only.</b> 1st term 2026 is the offline portal’s source of truth. Edits here will be rejected.</div>';
    Object.keys(groups).sort().forEach(function (cn) {
      var list = groups[cn];
      var expanded = state.expandedClasses[cn] ? ' expanded' : '';
      html += '<div class="class-group' + expanded + '">';
      html += '<div class="class-header" data-class-toggle="' + esc(cn) + '">' + esc(cn) + ' <span class="count">(' + list.length + ')</span></div>';
      html += '<div class="class-body">';
      list.forEach(function (l) {
        var t = state.terms[l.id] || {};
        var lExp = state.expandedLearners[l.id] ? ' expanded' : '';
        var cfCls = num(t.balance_cf) < 0 ? 'pos' : (num(t.balance_cf) > 0 ? 'neg' : '');
        html += '<div class="learner-row' + lExp + '">';
        html += '<div class="learner-head" data-learner-toggle="' + l.id + '">';
        html += '<span class="learner-name">' + esc(l.name) + '<span class="learner-pin">' + esc(l.pin) + '</span></span>';
        html += '<span class="learner-summary">Bill: <b>' + money(t.bill) + '</b> &middot; B/F: <b>' + money(t.balance_bf) + '</b> &middot; Running: <b>' + money(t.balance_cf) + '</b> &middot; Paid: <b>' + money(t.total_part_payment) + '</b> &middot; C/F: <b class="' + cfCls + '">' + money(t.balance_cf) + '</b></span>';
        html += '</div>';
        html += '<div class="learner-body">';
        html += '<div class="fee-grid">';
        FEE_FIELDS.forEach(function (f) {
          var key = f[0], label = f[1];
          var val = t[key] != null ? num(t[key]) : 0;
          html += '<div class="fee-cell"><label>' + esc(label) + '</label><input type="number" step="0.01" data-field="' + key + '" data-learner="' + l.id + '" value="' + val + '"' + (sacred ? ' disabled' : '') + '></div>';
        });
        html += '</div>';
        html += '<div class="totals-row">' +
                '<div><div class="lbl">Bill</div><div class="val">' + money(t.bill) + '</div></div>' +
                '<div><div class="lbl">Balance B/F</div><div class="val">' + money(t.balance_bf) + '</div></div>' +
                '<div><div class="lbl">Paid</div><div class="val">' + money(t.total_part_payment) + '</div></div>' +
                '<div><div class="lbl">Balance C/F</div><div class="val">' + money(t.balance_cf) + '</div></div>' +
                '<div><div class="lbl">Running</div><div class="val">' + money(t.balance_cf) + '</div></div>' +
                '</div>';
        var adds = state.additions[l.id] || [];
        var addTotal = 0; adds.forEach(function (a) { addTotal += num(a.amount); });
        html += '<div class="ledger"><div class="ledger-head">Additions Ledger';
        if (!sacred) html += '<button data-add-add="' + l.id + '">+ Add</button>';
        html += '</div><div class="ledger-body">';
        if (!adds.length) html += '<div class="ledger-empty">No additions.</div>';
        adds.forEach(function (a) {
          html += '<div class="ledger-row"><span class="lbl">' + esc(a.label) + '</span><span class="amt">' + money(a.amount) + '</span><span class="date">' + esc(a.created_at ? String(a.created_at).slice(0,10) : '') + '</span>';
          html += sacred ? '<span></span>' : '<span class="del" data-del-add="' + a.id + '" data-learner="' + l.id + '">&times;</span>';
          html += '</div>';
        });
        html += '</div>';
        if (adds.length) html += '<div class="ledger-total"><span>Total additions</span><span>' + money(addTotal) + '</span></div>';
        html += '</div>';
        var pays = state.payments[l.id] || [];
        html += '<div class="ledger"><div class="ledger-head">Payments Ledger';
        if (!sacred) html += '<button data-add-pay="' + l.id + '">+ Add</button>';
        html += '</div><div class="ledger-body">';
        if (!pays.length) html += '<div class="ledger-empty">No payments.</div>';
        pays.forEach(function (p) {
          html += '<div class="ledger-row"><span class="lbl">' + esc(p.note || 'Payment') + '</span><span class="amt">' + money(p.amount) + '</span><span class="date">' + esc(p.paid_on || '') + '</span>';
          html += sacred ? '<span></span>' : '<span class="del" data-del-pay="' + p.id + '" data-learner="' + l.id + '">&times;</span>';
          html += '</div>';
        });
        html += '</div></div>';
        if (!sacred) html += '<div class="learner-actions"><span class="save-indicator" data-save-indicator="' + l.id + '"></span><button class="secondary" data-learner-save="' + l.id + '">Save this learner</button></div>';
        html += '</div></div>';
      });
      html += '</div></div>';
    });
    document.getElementById('content').innerHTML = html;
  }

  function collectFeeValues(learnerId) {
    var inputs = document.querySelectorAll('input[data-field][data-learner="' + learnerId + '"]');
    var updates = {};
    for (var i = 0; i < inputs.length; i++) { var k = inputs[i].getAttribute('data-field'); updates[k] = num(inputs[i].value); }
    return updates;
  }
  async function saveLearner(learnerId) {
    if (isSacred(state.term, state.year)) return;
    var all = collectFeeValues(learnerId); var patch = {};
    SAVE_WHITELIST.forEach(function (k) { if (all[k] !== undefined) patch[k] = all[k]; });
    var ind = document.querySelector('[data-save-indicator="' + learnerId + '"]');
    if (ind) { ind.textContent = 'Saving…'; ind.className = 'save-indicator'; }
    try {
      var r = await window.TIS.upsertLearnerTerm(learnerId, state.term, state.year, patch);
      if (!r || !r.ok) { if (ind) { ind.textContent = 'Save failed: ' + (r && r.error || 'unknown'); ind.className = 'save-indicator error'; } return; }
      if (ind) ind.textContent = 'Saved';
      setTimeout(load, 350);
    } catch (e) { if (ind) { ind.textContent = 'Network: ' + (e && e.message ? e.message : String(e)); ind.className = 'save-indicator error'; } }
  }
  async function addPayment(learnerId) {
    if (isSacred(state.term, state.year)) return;
    var t = state.terms[learnerId] || {}; var defaultBill = num(t.bill);
    var amtStr = prompt('Payment amount:', ''); if (amtStr == null) return;
    var amt = num(amtStr); if (amt <= 0) { alert('Amount must be > 0'); return; }
    var dateISO = prompt('Payment date (YYYY-MM-DD):', new Date().toISOString().slice(0,10)); if (dateISO == null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) { alert('Invalid date'); return; }
    var mode = prompt('Payment mode / note (optional):', 'Cash'); if (mode == null) mode = '';
    try { var r = await window.TIS.recordPartPayment(learnerId, state.term, state.year, amt, dateISO, mode, defaultBill); if (!r || !r.ok) { alert('Payment failed: ' + (r && r.error || 'unknown')); return; } await load(); } catch (e) { alert('Network: ' + (e && e.message ? e.message : String(e))); }
  }
  async function revokePayment(learnerId, paymentId) {
    if (isSacred(state.term, state.year)) return; if (!confirm('Delete this payment receipt?')) return;
    try { var r = await window.TIS.revokeLearnerPaymentSlot(learnerId, state.term, state.year, paymentId); if (!r || !r.ok) { alert('Revoke failed: ' + (r && r.error || 'unknown')); return; } await load(); } catch (e) { alert('Network: ' + (e && e.message ? e.message : String(e))); }
  }
  async function addAddition(learnerId) {
    if (isSacred(state.term, state.year)) return;
    var label = prompt('Addition label:', 'e.g. Excursion'); if (label == null || !label.trim()) return;
    var amtStr = prompt('Amount:', ''); if (amtStr == null) return; var amt = num(amtStr); if (amt <= 0) { alert('Amount must be > 0'); return; }
    try { var r = await window.TIS.addLearnerAddition(learnerId, state.term, state.year, label.trim(), amt); if (!r || !r.ok) { alert('Add failed: ' + (r && r.error || 'unknown')); return; } await load(); } catch (e) { alert('Network: ' + (e && e.message ? e.message : String(e))); }
  }
  async function deleteAddition(learnerId, addId) {
    if (isSacred(state.term, state.year)) return; if (!confirm('Delete this addition?')) return;
    try { var r = await window.TIS.deleteLearnerAddition(addId); if (!r || !r.ok) { alert('Delete failed: ' + (r && r.error || 'unknown')); return; } await load(); } catch (e) { alert('Network: ' + (e && e.message ? e.message : String(e))); }
  }
  async function syncClasses() {
    var n = 0, errs = 0;
    for (var i = 0; i < state.learners.length; i++) { var l = state.learners[i]; var t = state.terms[l.id]; if (!t) continue; if ((l.class_name || '') !== (t.class_name || '')) { try { var r = await window.TIS.updateLearnerTermSnapshot(l.id, state.term, state.year, { class_name: l.class_name }); if (r && r.ok) n++; else errs++; } catch (e) { errs++; } } }
    alert('Sync Classes: ' + n + ' updated, ' + errs + ' errors');
    if (n) await load();
  }
  async function prepareNextYear() {
    var fromYear = prompt('Copy fee schedule FROM year:', String(state.year)); if (fromYear == null) return;
    var toYear = prompt('Copy fee schedule TO year:', String(Number(fromYear) + 1)); if (toYear == null) return;
    if (!/^\d{4}$/.test(fromYear) || !/^\d{4}$/.test(toYear)) { alert('Years must be 4-digit'); return; }
    if (fromYear === toYear) { alert('FROM and TO must differ'); return; }
    try {
      var r = await window.TIS.advanceTermFees({ fromTerm: '1st', fromYear: Number(fromYear), toTerm: '1st', toYear: Number(toYear), copySchedule: true, copyAdjustments: true });
      if (!r || !r.ok) { alert('Advance failed: ' + (r && r.error || 'unknown')); return; }
      var d = r.data || {};
      alert('Done. Classes copied: ' + (d.classesCopied || 0) + ', adjustments: ' + (d.adjustmentsCopied || 0));
      await populateYears(); await load();
    } catch (e) { alert('Network: ' + (e && e.message ? e.message : String(e))); }
  }

  function printA4() { window.print(); }
  function downloadCsv() {
    var rows = [['PIN','Name','Class','Term','Year','Bill','Balance_BF','Paid','Balance_CF','Tuition','Other_Major','Other_Minor','Books','Uniform','Sportswear','Waist_Coat','Tie','Extra_Lesson','Special_Lesson','Registration_Fee','Scholarship','Founders_Scholarship','Additions']];
    state.learners.forEach(function (l) { var t = state.terms[l.id] || {}; rows.push([l.pin || '', l.name || '', l.class_name || '', state.term, state.year, num(t.bill), num(t.balance_bf), num(t.total_part_payment), num(t.balance_cf), num(t.tuition), num(t.other_bills_major), num(t.other_bills_minor), num(t.books), num(t.uniform), num(t.sportswear), num(t.waist_coat), num(t.tie), num(t.extra_lesson), num(t.special_lesson), num(t.registration_fee), num(t.scholarship), num(t.founders_scholarship), num(t.additions)]); });
    var csv = rows.map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(','); }).join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = 'AFA_' + state.term + '_' + state.year + '.csv'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 500);
  }

  function openDrilldown(kind) {
    var modal = document.getElementById('drillModal'); var title = document.getElementById('drillTitle'); var body = document.getElementById('drillBody');
    title.textContent = (kind === 'collected' ? 'Collected — Who Paid This Term' : 'Outstanding — Who Owes This Term');
    body.innerHTML = '<div style="padding:20px;text-align:center;color:#666">Loading…</div>'; modal.classList.add('open');
    if (kind === 'collected') {
      var h = '<table class="drill-table"><thead><tr><th>Learner</th><th>PIN</th><th>Class</th><th>Amount</th><th>Date</th><th>Note</th></tr></thead><tbody>';
      state.learners.forEach(function (l) { (state.payments[l.id] || []).forEach(function (p) { h += '<tr><td>' + esc(l.name) + '</td><td>' + esc(l.pin) + '</td><td>' + esc(l.class_name) + '</td><td class="num">' + money(p.amount) + '</td><td>' + esc(p.paid_on || '') + '</td><td>' + esc(p.note || '') + '</td></tr>'; }); });
      body.innerHTML = h + '</tbody></table>';
    } else {
      var h2 = '<table class="drill-table"><thead><tr><th>Learner</th><th>PIN</th><th>Class</th><th>Balance C/F</th></tr></thead><tbody>';
      state.learners.forEach(function (l) { var t = state.terms[l.id] || {}; var cf = num(t.balance_cf); if (cf > 0) h2 += '<tr><td>' + esc(l.name) + '</td><td>' + esc(l.pin) + '</td><td>' + esc(l.class_name) + '</td><td class="num">' + money(cf) + '</td></tr>'; });
      body.innerHTML = h2 + '</tbody></table>';
    }
  }

  function wire() {
    document.getElementById('load').onclick = function () { load(); };
    document.getElementById('refreshBtn').onclick = function () { load(); };
    document.getElementById('search').oninput = function () { render(); };
    document.getElementById('showExited').onchange = function (e) { state.showExited = e.target.checked; load(); };
    document.getElementById('expandAll').onclick = function () { state.expandedClasses = {}; state.learners.forEach(function (l) { state.expandedClasses[l.class_name || 'Unassigned'] = true; }); render(); };
    document.getElementById('collapseAll').onclick = function () { state.expandedClasses = {}; state.expandedLearners = {}; render(); };
    document.getElementById('printBtn').onclick = printA4;
    document.getElementById('csvBtn').onclick = downloadCsv;
    document.getElementById('syncClassesBtn').onclick = syncClasses;
    document.getElementById('prepareNextBtn').onclick = prepareNextYear;
    document.getElementById('cardCollected').onclick = function () { openDrilldown('collected'); };
    document.getElementById('cardOutstanding').onclick = function () { openDrilldown('outstanding'); };
    document.getElementById('content').addEventListener('click', function (e) {
      var el = e.target.closest('[data-class-toggle]');
      if (el) { var cn = el.getAttribute('data-class-toggle'); state.expandedClasses[cn] = !state.expandedClasses[cn]; render(); return; }
      el = e.target.closest('[data-learner-toggle]');
      if (el) { var lid = Number(el.getAttribute('data-learner-toggle')); state.expandedLearners[lid] = !state.expandedLearners[lid]; render(); return; }
      el = e.target.closest('[data-learner-save]');
      if (el) { saveLearner(Number(el.getAttribute('data-learner-save'))); return; }
      el = e.target.closest('[data-add-pay]');
      if (el) { addPayment(Number(el.getAttribute('data-add-pay'))); return; }
      el = e.target.closest('[data-del-pay]');
      if (el) { revokePayment(Number(el.getAttribute('data-learner')), Number(el.getAttribute('data-del-pay'))); return; }
      el = e.target.closest('[data-add-add]');
      if (el) { addAddition(Number(el.getAttribute('data-add-add'))); return; }
      el = e.target.closest('[data-del-add]');
      if (el) { deleteAddition(Number(el.getAttribute('data-learner')), Number(el.getAttribute('data-del-add'))); return; }
    });
  }
})();