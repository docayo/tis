// ResultPage-2026-12-04: full renderer with builders
(function () {
  'use strict';
  var PIN_KEY = 'tis_cbt_pin';
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function buildTermlyHtml(learner, term, year, payload) {
    var R = window.TISReport;
    var scores = (payload && payload.scores) ? payload.scores : [];
    var scoreMap = {};
    scores.forEach(function (s) {
      var __hasScore = (s.test1 != null && Number(s.test1) > 0) || (s.test2 != null && Number(s.test2) > 0) || (s.exam != null && Number(s.exam) > 0);
      if (!__hasScore) return;
 scoreMap[s.subject_code] = s; });
    var subjectMap = {};
    // Subject display names — class-aware (uses subject_display_names if available)
var classLevel = 'BASIC';
if (learner.class_name) {
  if (/^JSS/i.test(learner.class_name)) classLevel = 'JSS';
  else if (/^SS/i.test(learner.class_name)) classLevel = 'SS';
}
if (payload.subject_display_names && payload.subject_display_names.length > 0) {
  payload.subject_display_names.forEach(function (s) {
    if (s.class_level === classLevel) subjectMap[s.subject_code] = s.display_name;
  });
}
// Fallback to subjects_local for any codes not covered
(payload.subjects || []).forEach(function (s) { if (!subjectMap[s.code]) subjectMap[s.code] = s.display_name; });
    var slotOrder = (payload.slotOrder || []).sort(function (a, b) { return a.slot - b.slot; });
    var termRec = payload.termRec || null;
    var ratings = payload.ratings || null;
    var resume = payload.resume || '';
    var att = payload.att || { opened: 0, present: 0, absent: 0 };

    var is1st2026 = (String(term).toLowerCase() === '1st') && (Number(year) === 2026);
    var cleared = termRec && String(termRec.cleared || '').toLowerCase() === 'yes';
    var coverScores = !cleared && !is1st2026;

    var totalCA = 0, totalExam = 0, rowCount = 0;
    var bodyRows = '';
    var chartRows = [];

    slotOrder.forEach(function (slot) {
      var code = slot.subject_code;
      var row = scoreMap[code];
      var t1 = row && row.test1 != null ? Number(row.test1) : null;
      var t2 = row && row.test2 != null ? Number(row.test2) : null;
      var ex = row && row.exam  != null ? Number(row.exam)  : null;
      var total = (t1 || 0) + (t2 || 0) + (ex || 0);
      var band = row ? R.bandForTotal(total) : null;
      var grade = (row && row.grade) || (band ? band.grade : '');
      var remark = (row && row.remark) || (band ? band.remark : '');

      if (t1 != null || t2 != null || ex != null) {
        totalCA += (t1 || 0) + (t2 || 0);
        totalExam += (ex || 0);
        rowCount++;
        chartRows.push({ name: subjectMap[code] || code, total: total, grade: grade });
      }

      bodyRows += '<tr>' +
        '<td class="rc-subj">' + esc(subjectMap[code] || code) + '</td>' +
        '<td class="rc-num">' + (t1 != null ? t1 : '-') + '</td>' +
        '<td class="rc-num">' + (t2 != null ? t2 : '-') + '</td>' +
        '<td class="rc-num">' + (ex != null ? ex : '-') + '</td>' +
        '<td class="rc-num rc-total">' + (rowCount && (t1!=null||t2!=null||ex!=null) ? total : '-') + '</td>' +
        '<td class="rc-num">' + esc(grade) + '</td>' +
        '<td class="rc-remark">' + esc(remark) + '</td>' +
      '</tr>';
    });

    var aggregate = totalCA + totalExam;
    var maxAggregate = rowCount * 100;
    var pct = maxAggregate > 0 ? (aggregate / maxAggregate * 100).toFixed(2) : '0.00';

    if (coverScores && termRec && Number(termRec.balance_cf || 0) > 0) {
      bodyRows = bodyRows.replace(/<td class="rc-num">[^<]*<\/td>/g, '<td class="rc-num rc-covered">-</td>')
                         .replace(/<td class="rc-num rc-total">[^<]*<\/td>/g, '<td class="rc-num rc-covered">-</td>');
    }

    var safeChartRows = coverScores ? [] : chartRows;
    var feeBreakdown = buildFeeBreakdown(termRec);
    var feeText = R.buildFeeText(termRec);
    var promotedTo = payload.promotedTo || null;

    var banner = '';
    if (coverScores) {
      var bal = termRec ? Number(termRec.balance_cf || 0) : 0;
      banner = '<div style="background:#fff4e0;border-left:4px solid #d4a017;color:#7a5e00;padding:14px 18px;border-radius:8px;margin:0 0 14px 0;font-size:13px;line-height:1.6;"><b>Dear ' + esc(learner.name) + ',</b><br>You are <b>not cleared yet</b>. Balance: <b>N' + bal.toLocaleString() + '</b>. Please clear to see full scores.</div>';
    } else if (!cleared && is1st2026 && termRec && Number(termRec.balance_cf || 0) > 0) {
      var bal2 = termRec ? Number(termRec.balance_cf || 0) : 0;
      banner = '<div style="background:#fdecea;border-left:4px solid #c0392b;color:#922b21;padding:14px 18px;border-radius:8px;margin:0 0 14px 0;font-size:13px;line-height:1.6;"><b>Provisional Result - Fees Not Yet Cleared</b><br>Scores shown as provisional. Outstanding: <b>N' + bal2.toLocaleString() + '</b>.</div>';
    }

    if (payload.ok === false && payload.exited === true) {
      return '' +
        '<div class="results-preview">' +
          R.resultsHeaderHtml('Statement of Result', learner) +
          '<div style="background:#fdecea;border-left:6px solid #c0392b;color:#922b21;padding:24px;border-radius:8px;margin:20px 0;font-size:18px;font-weight:800;text-align:center;">' +
            'THIS LEARNER HAS EXITED' +
            '<div style="font-size:13px;font-weight:400;margin-top:8px;color:#6c2e29;">Reason: ' + esc(payload.reason || '') + '</div>' +
          '</div>' +
        '</div>';
    }

    // CRECHE — blessing-only report card
    if (payload.is_creche === true) {
      return '' +
        '<div class="results-preview">' +
          R.resultsHeaderHtml('Statement of Result', learner) +
          '<div style="padding:30px 20px;text-align:center;">' +
            '<div style="background:linear-gradient(135deg,#f0f8e8,#d4edda);border:2px solid #2da44e;border-radius:12px;padding:40px 30px;">' +
              '<div style="font-size:44px;margin-bottom:20px;">🌟</div>' +
              '<div style="font-size:18px;font-weight:600;color:#0d4d26;line-height:1.8;max-width:600px;margin:0 auto;">' +
                esc(payload.blessing || '') +
              '</div>' +
              '<div style="font-size:36px;margin-top:20px;">🙏</div>' +
            '</div>' +
          '</div>' +
        '</div>';
    }


    return '' +
      '<div class="results-preview">' +
        R.resultsHeaderHtml('Statement of Result', learner) +
        R.resultsStudentBar(learner, payload.pop || 0, term, year, att) +
        banner +
        '<div class="rc-body-grid">' +
          '<div class="rc-body-main rc-scroll">' +
            '<table class="rc-table">' +
              '<thead>' +
                '<tr>' +
                  '<th rowspan="2" class="rc-subj">SUBJECTS</th>' +
                  '<th colspan="2">CONTINUOUS ASSESSMENT</th>' +
                  '<th>EXAM</th><th>TOTAL</th>' +
                  '<th rowspan="2">GRADE</th><th rowspan="2">REMARKS</th>' +
                '</tr>' +
                '<tr><th>TEST 1</th><th>TEST 2</th><th>(50)</th><th>(100)</th></tr>' +
                '<tr class="rc-obtainable"><th class="rc-obtainable-lbl">MARKS OBTAINABLE</th><th>20</th><th>30</th><th>50</th><th>100</th><th></th><th></th></tr>' +
              '</thead>' +
              '<tbody>' + bodyRows + '</tbody>' +
              '<tfoot>' +
                '<tr class="rc-tfoot">' +
                  '<td colspan="3" class="rc-tfoot-label">TOTAL C.A</td>' +
                  '<td class="rc-num">' + (coverScores ? '-' : (totalExam || '-')) + '</td>' +
                  '<td class="rc-num rc-total">' + (coverScores ? '-' : aggregate) + '</td>' +
                  '<td colspan="2"></td>' +
                '</tr>' +
              '</tfoot>' +
            '</table>' +
          '</div>' +
          '<div class="rc-body-side">' +
            R.resultsPsychomotorBlock(ratings) +
            (term.toLowerCase() === '3rd'
              ? R.resultsFeeBreakdownBlock(payload.next_year_1st_breakdown || feeBreakdown)
              : R.resultsNextTermBillBlock(payload.next_term_bill)) +
          '</div>' +
        '</div>' +
        R.resultsStatsBlock({
          totalCA: coverScores ? '-' : totalCA,
          totalExam: coverScores ? '-' : totalExam,
          aggregate: coverScores ? '-' : aggregate,
          maxAggregate: coverScores ? '-' : maxAggregate,
          pct: coverScores ? '-' : pct,
          highestPct: payload.class_high_pct || '—', lowestPct: payload.class_low_pct || '—'
        }) +
        R.resultsCommentsBlock(learner, resume, '', ratings, promotedTo, learner.pin) +
        R.resultsBottomRow(safeChartRows, learner.pin) +
      '</div>';
  }

  function buildFeeBreakdown(termRec) {
    if (!termRec) return { prevBf: 0, tuition: 0, scholarship: 0, adjustedTuition: 0, otherMajor: 0, otherMinor: 0, books: 0, additions: 0, balanceCd: 0 };
    var num = function (v) { return Number(String(v || '').replace(/[^0-9.\-]/g, '')) || 0; };
    var tuition = num(termRec.tuition);
    var scholarship = num(termRec.scholarship);
    var otherMajor = num(termRec.other_bills_major);
    var otherMinor = num(termRec.other_bills_minor);
    var books = num(termRec.books);
    var additions = num(termRec.additions);
    var prevBf = num(termRec.balance_bf);
    var adjustedTuition = tuition - scholarship;
    var balanceCd = num(termRec.balance_cf);
    return { prevBf: prevBf, tuition: tuition, scholarship: scholarship, adjustedTuition: adjustedTuition, otherMajor: otherMajor, otherMinor: otherMinor, books: books, additions: additions, balanceCd: balanceCd };
  }

  async function buildSessionalHtml(learner, year, sessionalPayload) {
    var R = window.TISReport;
    var terms = ['1st', '2nd', '3rd'];
    var perTerm = sessionalPayload.perTerm || {};
    var scoreMapByTerm = {}, subjectMap = {}, slotOrder = [];
    terms.forEach(function (t) {
      var p = perTerm[t] || {};
      var sm = {};
      (p.scores || []).forEach(function (s) {
          var __hasScoreS = (cells && cells[0] != null && cells[0] !== '-') || (cells && cells[1] != null && cells[1] !== '-') || (cells && cells[2] != null && cells[2] !== '-');
          if (!__hasScoreS) return;
 sm[s.subject_code] = s; });
      scoreMapByTerm[t] = sm;
      if (!slotOrder.length) slotOrder = (p.slotOrder || []).sort(function (a, b) { return a.slot - b.slot; });
      // Subject display names — class-aware (from any term payload)
if (p.subject_display_names && p.subject_display_names.length > 0 && Object.keys(subjectMap).length === 0) {
  var sClassLevel = 'BASIC';
  if (learner.class_name) {
    if (/^JSS/i.test(learner.class_name)) sClassLevel = 'JSS';
    else if (/^SS/i.test(learner.class_name)) sClassLevel = 'SS';
  }
  p.subject_display_names.forEach(function (s) {
    if (s.class_level === sClassLevel) subjectMap[s.subject_code] = s.display_name;
  });
}
(p.subjects || []).forEach(function (s) { if (!subjectMap[s.code]) subjectMap[s.code] = s.display_name; });
    });

    var allCleared = true;
    terms.forEach(function (t) {
      var tr = perTerm[t] && perTerm[t].termRec;
      var c = tr && String(tr.cleared || '').toLowerCase() === 'yes';
      if (!c) allCleared = false;
    });
    var is1st2026 = (Number(year) === 2026);
    var coverScores = !allCleared && !is1st2026;

    var sumTerm = [0, 0, 0];
    var bodyRows = '';
    var chartRows = [];

    slotOrder.forEach(function (slot) {
      var code = slot.subject_code;
      var cells = [];
      var cumulative = 0;
      for (var i = 0; i < terms.length; i++) {
        var row = scoreMapByTerm[terms[i]][code];
        var total = row && row.total != null ? Number(row.total) : 0;
        cumulative += total;
        cells.push(row && row.total != null ? total : '-');
        sumTerm[i] += total;
      }
      var grade = '', remark = '';
      for (var j = terms.length - 1; j >= 0; j--) {
        var r2 = scoreMapByTerm[terms[j]][code];
        if (r2 && r2.grade) { grade = r2.grade; remark = r2.remark || ''; break; }
      }
      if (cumulative > 0) chartRows.push({ name: subjectMap[code] || code, total: cumulative, grade: grade });

      bodyRows += '<tr>' +
        '<td class="rc-subj">' + esc(subjectMap[code] || code) + '</td>' +
        '<td class="rc-num">' + cells[0] + '</td>' +
        '<td class="rc-num">' + cells[1] + '</td>' +
        '<td class="rc-num">' + cells[2] + '</td>' +
        '<td class="rc-num rc-total">' + (cumulative > 0 ? cumulative : '-') + '</td>' +
        '<td class="rc-num">' + esc(grade) + '</td>' +
        '<td class="rc-remark">' + esc(remark) + '</td>' +
      '</tr>';
    });

    if (coverScores) {
      bodyRows = bodyRows.replace(/<td class="rc-num">[^<]*<\/td>/g, '<td class="rc-num rc-covered">-</td>')
                         .replace(/<td class="rc-num rc-total">[^<]*<\/td>/g, '<td class="rc-num rc-covered">-</td>');
    }

    var sessionalTotal = sumTerm[0] + sumTerm[1] + sumTerm[2];
    var maxSessional = slotOrder.length * 300;
    var sessionalPct = maxSessional > 0 ? (sessionalTotal / maxSessional * 100).toFixed(2) : '0.00';

    var ratings = sessionalPayload.ratings || null;
    var totalAtt = sessionalPayload.totalAtt || { opened: 0, present: 0, absent: 0 };
    var feeBreakdown = buildFeeBreakdown(perTerm['3rd'] && perTerm['3rd'].termRec);
    var safeChartRows = coverScores ? [] : chartRows;

    return '' +
      '<div class="results-preview">' +
        R.resultsHeaderHtml('Sessional Cumulative Statement of Result', learner) +
        R.resultsStudentBar(learner, perTerm['1st'] ? (perTerm['1st'].pop || 0) : 0, '3rd', year, totalAtt) +
        '<div class="rc-body-grid">' +
          '<div class="rc-body-main rc-scroll">' +
            '<table class="rc-table">' +
              '<thead>' +
                '<tr><th rowspan="2" class="rc-subj">SUBJECTS</th><th>1ST TERM</th><th>2ND TERM</th><th>3RD TERM</th><th>CUMULATIVE</th><th rowspan="2">GRADE</th><th rowspan="2">REMARKS</th></tr>' +
                '<tr><th>(100)</th><th>(100)</th><th>(100)</th><th>(300)</th></tr>' +
              '</thead>' +
              '<tbody>' + bodyRows + '</tbody>' +
              '<tfoot>' +
                '<tr class="rc-tfoot">' +
                  '<td class="rc-tfoot-label">TOTAL</td>' +
                  '<td class="rc-num">' + (coverScores ? '-' : sumTerm[0]) + '</td>' +
                  '<td class="rc-num">' + (coverScores ? '-' : sumTerm[1]) + '</td>' +
                  '<td class="rc-num">' + (coverScores ? '-' : sumTerm[2]) + '</td>' +
                  '<td class="rc-num rc-total">' + (coverScores ? '-' : sessionalTotal) + '</td>' +
                  '<td colspan="2"></td>' +
                '</tr>' +
              '</tfoot>' +
            '</table>' +
          '</div>' +
          '<div class="rc-body-side">' +
            R.resultsPsychomotorBlock(ratings) +
          '</div>' +
        '</div>' +
        R.resultsStatsBlock({
          sessional: true,
          aggregate: coverScores ? '-' : sessionalTotal,
          maxAggregate: coverScores ? '-' : maxSessional,
          pct: coverScores ? '-' : sessionalPct,
          highestPct: payload.class_high_pct || '—', lowestPct: payload.class_low_pct || '—',
          sumTerm: coverScores ? ['-','-','-'] : sumTerm
        }) +
        R.resultsCommentsBlock(learner, '', '', ratings, null, learner.pin) +
        R.resultsBottomRow(safeChartRows, learner.pin) +
      '</div>';
  }

  window.TISReportBuilders = { buildTermlyHtml: buildTermlyHtml, buildSessionalHtml: buildSessionalHtml };

  // Result page logic (also used by check.html)
  var lastHtml = '';

  async function loadReport(sessional) {
    var pin = sessionStorage.getItem(PIN_KEY);
    if (!pin) { alert('You are not logged in. Open the exam page first.'); return; }
    var ySel = $('yearSel');
    var tSel = $('termSel');
    if (!ySel || !tSel) return; // on check.html these don't exist
    var term = tSel.value;
    var year = Number(ySel.value);
    var frame = $('resultFrame');
    if (frame) frame.innerHTML = '<div class="result-msg">Loading...</div>';
    try {
      var lr = await window.TIS.getLearnerByPin(pin);
      if (!lr || !lr.ok || !lr.learner) { if (frame) frame.innerHTML = '<div class="result-msg err">Could not find learner.</div>'; return; }
      var learner = lr.learner;
      var html = '';
      if (sessional) {
        var sr = await window.TIS.getSessionalPayload(learner.id, year);
        if (!sr || !sr.ok || !sr) { if (frame) frame.innerHTML = '<div class="result-msg err">Sessional not available.</div>'; return; }
        html = await buildSessionalHtml(learner, year, sr);
      } else {
        var pr = await window.TIS.getReportPayload(learner.id, term, year);
        if (!pr || !pr.ok) { if (frame) frame.innerHTML = '<div class="result-msg err">Report not available.</div>'; return; }
        html = buildTermlyHtml(learner, term, year, pr);
      }
      
      // P3-printonly-2026-12-04: no on-page card, open print window instead
      var w = window.open('', '_blank');
      if (w) {
        w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Result</title>' + window.TISReport.resultsPrintCss() + '</head><body>' + html + '</body></html>');
        w.document.close();
        setTimeout(function () { try { w.print(); } catch(e){} }, 350);
      }
      if (frame) { frame.innerHTML = ''; frame.style.display = 'none'; }
      lastHtml = html;
    } catch (e) {
      if (frame) frame.innerHTML = '<div class="result-msg err">Error: ' + esc(e.message) + '</div>';
    }
  }

  async function boot() {
    var ySel = $('yearSel');
    if (!ySel) return; // on check.html, no yearSel — do nothing
    var currentYear = new Date().getFullYear();
    [currentYear - 1, currentYear, currentYear + 1].forEach(function (y) {
      var o = document.createElement('option'); o.value = y; o.textContent = y + '/' + (y + 1); ySel.appendChild(o);
    });
    var active = await window.TIS.getActiveTerm();
    if (active && active.ok && active.data && active.data.term) {
      $('termSel').value = active.data.term.term_type || '1st';
      ySel.value = active.data.term.year || currentYear;
    } else { ySel.value = currentYear; }
    var rb = $('reloadBtn'); if (rb) rb.addEventListener('click', function () { loadReport(false); });
    var sb = $('sessionalBtn'); if (sb) sb.addEventListener('click', function () { loadReport(true); });
    var pb = $('printBtn'); if (pb) pb.addEventListener('click', function () {
      if (!lastHtml) { alert('Load a report first.'); return; }
      var w = window.open('', '_blank');
      w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Result</title>' + window.TISReport.resultsPrintCss() + '</head><body>' + lastHtml + '</body></html>');
      w.document.close();
      setTimeout(function () { w.print(); }, 350);
    });
    
    // P3-printonly: don't auto-load card. Show ready message.
    var frame = $('resultFrame');
    if (frame) { frame.innerHTML = ''; frame.style.display = 'none'; }

  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

