// ============================================================
// AFA — Financial Analysis (online portal)
// Reads/writes Supabase. Uses TIS.feeRecalculateFromSchedule for cascade.
// 1st term 2026 is read-only (managed offline).
// ============================================================
(function () {
  'use strict';

  var state = {
    term: '2nd', year: 2026,
    learners: [], terms: {},
    expandedClasses: {}, expandedLearners: {},
    unlocked: false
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
  function money(v) { return 'N' + Number(v || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function isSacred(t, y) { return String(t) === '1st' && Number(y) === 2026; }
  function setStatus(msg, err) { var s = document.getElementById('status'); s.textContent = msg || ''; s.className = err ? 'err' : ''; }
  function setError(msg) { var e = document.getElementById('error'); if (!msg) { e.style.display = 'none'; return; } e.textContent = msg; e.style.display = 'block'; }

  var FEE_FIELDS = [
    ['tuition', 'Tuition'],
    ['other_bills_major', 'Text Books'],
    ['other_bills_minor', 'Dept Text Book'],
    ['books', 'NoteBooks'],
    ['uniform', 'Uniform'],
    ['sportswear', 'Sportswear'],
    ['waist_coat', 'Waist Coat'],
    ['tie', 'Tie'],
    ['extra_lesson', 'Extra Lesson'],
    ['special_lesson', 'Special Lesson'],
    ['registration_fee', 'Registration Fee'],
    ['scholarship', 'Scholarship / Deductions'],
    ['founders_scholarship', 'Founders Scholarship'],
    ['additions', 'Additions'],
    ['balance_bf', 'Balance B/F (editable)']
  ];

  async function boot() {
    wire();
    await load();
  }

  async function load() {
    setError('');
    setStatus('Loading…');
    state.term = document.getElementById('term').value;
    state.year = Number(document.getElementById('year').value);
    state.expandedClasses = {};
    state.expandedLearners = {};

    try {
      // 1. Learners
      var lr = await window.TIS.listLearners({});
      if (!lr || !lr.ok) { setError('listLearners: ' + (lr && lr.error || 'failed')); setStatus('Load failed', true); return; }
      state.learners = (lr.data || []).filter(function (l) {
        return !(l.date_of_withdrawal && String(l.date_of_withdrawal).trim() && String(l.date_of_withdrawal).trim() !== 'N/A')
            && !(l.class_at_withdrawal && String(l.class_at_withdrawal).trim() && String(l.class_at_withdrawal).trim() !== 'N/A')
            && !(l.exit_reason && String(l.exit_reason).trim() && String(l.exit_reason).trim() !== 'N/A');
      });

      // 2. Bulk term rows
      var tr = await window.TIS.listLearnerTerms(state.term, state.year);
      state.terms = {};
      if (tr && tr.ok) {
        (tr.data || []).forEach(function (t) { state.terms[t.learner_id] = t; });
      } else if (tr) {
        setError('listLearnerTerms: ' + (tr.error || 'failed'));
      }

      setStatus('Loaded ' + state.learners.length + ' learners, ' + Object.keys(state.terms).length + ' term rows');
      render();
    } catch (e) {
      setError('Load error: ' + e.message);
      setStatus('Load failed', true);
    }
  }

  function render() {
    var sacred = isSacred(state.term, state.year);
    var search = (document.getElementById('search').value || '').toLowerCase();

    var groups = {};
    state.learners.forEach(function (l) {
      if (search && String(l.name || '').toLowerCase().indexOf(search) === -1 && String(l.pin || '').toLowerCase().indexOf(search) === -1) return;
      if (!groups[l.class_name]) groups[l.class_name] = [];
      groups[l.class_name].push(l);
    });

    var html = '';
    if (sacred) {
      html += '<div class="learning-sacred-notice"><b>Read-only.</b> 1st term 2026 is the offline portal’s source of truth. Edits here will be rejected.</div>';
    }

    Object.keys(groups).sort().forEach(function (cn) {
      var list = groups[cn];
      var expanded = state.expandedClasses[cn] ? ' expanded' : '';
      html += '<div class="class-group' + expanded + '">';
      html += '<div class="class-header" data-class-toggle="' + esc(cn) + '">' + esc(cn) + ' <span class="count">(' + list.length + ')</span></div>';
      html += '<div class="class-body">';
      list.forEach(function (l) {
        var t = state.terms[l.id] || {};
        var lExp = state.expandedLearners[l.id] ? ' expanded' : '';
        html += '<div class="learner-row' + lExp + '">';
        html += '<div class="learner-head" data-learner-toggle="' + l.id + '">';
        html += '<span class="learner-name">' + esc(l.name) + '<span class="learner-pin">' + esc(l.pin) + '</span></span>';
        html += '<span class="learner-summary">Bill: <b>' + money(t.bill) + '</b> &middot; B/F: <b>' + money(t.balance_bf) + '</b> &middot; C/F: <b>' + money(t.balance_cf) + '</b></span>';
        html += '</div>';
        html += '<div class="learner-body">';
        html += '<div class="fee-grid">';
        FEE_FIELDS.forEach(function (f) {
          var key = f[0], label = f[1];
          var val = t[key] != null ? Number(t[key]) : 0;
          html += '<div class="fee-cell"><label>' + esc(label) + '</label>' +
                  '<input type="number" step="0.01" data-field="' + key + '" data-learner="' + l.id + '" value="' + val + '"' + (sacred ? ' disabled' : '') + '></div>';
        });
        html += '</div>';
        html += '<div class="totals-row">' +
                '<div><div class="lbl">Bill</div><div class="val">' + money(t.bill) + '</div></div>' +
                '<div><div class="lbl">Balance B/F</div><div class="val">' + money(t.balance_bf) + '</div></div>' +
                '<div><div class="lbl">Paid</div><div class="val">' + money(t.total_part_payment) + '</div></div>' +
                '<div><div class="lbl">Balance C/F</div><div class="val">' + money(t.balance_cf) + '</div></div>' +
                '</div>';
        if (!sacred) {
          html += '<div class="learner-actions">' +
                  '<span class="save-indicator" data-save-indicator="' + l.id + '"></span>' +
                  '<button class="secondary" data-learner-save="' + l.id + '">Save this learner</button>' +
                  '</div>';
        }
        html += '</div></div>';
      });
      html += '</div></div>';
    });

    document.getElementById('content').innerHTML = html;
  }

  async function saveLearner(learnerId) {
    if (isSacred(state.term, state.year)) return;
    var inputs = document.querySelectorAll('input[data-field][data-learner="' + learnerId + '"]');
    var updates = {};
    for (var i = 0; i < inputs.length; i++) {
      var k = inputs[i].getAttribute('data-field');
      updates[k] = Number(inputs[i].value || 0);
    }
    var ind = document.querySelector('[data-save-indicator="' + learnerId + '"]');
    if (ind) { ind.textContent = 'Saving…'; ind.className = 'save-indicator'; }

    var t = state.terms[learnerId] || {};
    var payload = Object.assign({}, t, updates, {
      learner_id: learnerId,
      term_type: state.term,
      year: state.year
    });

    try {
      var r = await window.TIS.upsertLearnerTerm(payload);
      if (!r || !r.ok) {
        if (ind) { ind.textContent = 'Save failed: ' + (r && r.error || 'unknown'); ind.className = 'save-indicator error'; }
        return;
      }
      if (ind) { ind.textContent = 'Saved ✓'; ind.className = 'save-indicator'; }
      // Reload just this term row to reflect recalc cascade
      setTimeout(load, 400);
    } catch (e) {
      if (ind) { ind.textContent = 'Network: ' + e.message; ind.className = 'save-indicator error'; }
    }
  }

  function wire() {
    document.getElementById('load').onclick = function () { load(); };
    document.getElementById('refreshBtn').onclick = function () { load(); };
    document.getElementById('search').oninput = function () { render(); };
    document.getElementById('expandAll').onclick = function () {
      state.expandedClasses = {};
      state.learners.forEach(function (l) { state.expandedClasses[l.class_name] = true; });
      render();
    };
    document.getElementById('collapseAll').onclick = function () {
      state.expandedClasses = {}; state.expandedLearners = {}; render();
    };
    document.getElementById('content').addEventListener('click', function (e) {
      var el = e.target.closest('[data-class-toggle]');
      if (el) { var cn = el.getAttribute('data-class-toggle'); state.expandedClasses[cn] = !state.expandedClasses[cn]; render(); return; }
      el = e.target.closest('[data-learner-toggle]');
      if (el) { var lid = Number(el.getAttribute('data-learner-toggle')); state.expandedLearners[lid] = !state.expandedLearners[lid]; render(); return; }
      el = e.target.closest('[data-learner-save]');
      if (el) { saveLearner(Number(el.getAttribute('data-learner-save'))); return; }
    });
  }

})();
