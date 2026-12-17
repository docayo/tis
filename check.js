// ================================================================
// TIS EMIS â€” PUBLIC RESULTS PAGE LOGIC
// File: check.js
// Loaded by check.html on /r and /r/<PIN>.
// Print-only. No preview. Clearance gate hides scores.
// ================================================================
(function () {
    'use strict';
  var __round1 = function (v) { return Math.round(Number(v) * 10) / 10; };

  let __current = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return (s === null || s === undefined ? '' : s).toString()
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function setFeedback(msg, kind) {
    const el = $('rFeedback');
    if (!el) return;
    el.className = 'r-feedback' + (kind ? ' ' + kind : '');
    el.textContent = msg || '';
  }

  function pinFromUrl() {
    const m = window.location.pathname.match(/^\/r\/([^\/?#]+)/i);
    if (m && m[1]) return decodeURIComponent(m[1]).toUpperCase();
    return '';
  }

  function nextTermLabel(termType, year) {
    if (termType === '1st') return { term: '2nd', year: year };
    if (termType === '2nd') return { term: '3rd', year: year };
    return null;
  }

  function watermarkHtml() {
    return '<div class="rc-watermark"><img ' +
      'src="https://lh3.googleusercontent.com/d/1bVenQy0y4TYzOBrd-ocwR5x3wJZTPgBs=w200" alt=""></div>';
  }

  function clearanceNoticeHtml() {
    return '<div class="r-clearance-notice">' +
      '<b>TIS Payment Policy</b> â€” please pay your outstanding balance to view the ' +
      'scores on this result. Contact the school office: ' +
      '<b>08067071557</b> &middot; <b>08027270404</b>.' +
    '</div>';
  }

  // ----------------------------------------------------------------
  // Fee breakdown â€” the same computation as the internal Results tab.
  //   Reads the class bill from fee_schedule, the learner adjustment
  //   from fee_adjustments, and the previous term carry-forward from
  //   learner_terms. Returns the eight figures the renderer needs.
  // ----------------------------------------------------------------
  async function buildFeeBreakdown(learner, term, year) {
    try {
      const [schedR, adjR] = await Promise.all([
        window.TIS.getFeeScheduleRow(learner.class_name, term, year),
        window.TIS.getFeeAdjustment(learner.id, term, year)
      ]);

      const sched = (schedR && schedR.ok) ? schedR.data : null;
      const adj   = (adjR   && adjR.ok)   ? adjR.data   : null;

      const tuition     = Number(sched && sched.tuition           || 0);
      const otherMajor  = Number(sched && sched.other_bills_major || 0);
      const otherMinor  = Number(sched && sched.other_bills_minor || 0);
      const books       = Number(sched && sched.books             || 0);
      const scholarship = Number(adj   && adj.deductions          || 0);
      const additions   = Number(adj   && adj.additions           || 0);

      let prevBf = 0;
      try {
        let prevTerm = null;
        let prevYear = year;
        if (term === '2nd') { prevTerm = '1st'; prevYear = year; }
        else if (term === '3rd') { prevTerm = '2nd'; prevYear = year; }
        else if (term === '1st') { prevTerm = '3rd'; prevYear = year - 1; }
        if (prevTerm) {
          const pR = await window.TIS.getLearnerTermFor(learner.id, prevTerm, prevYear);
          if (pR && pR.ok && pR.data) {
            prevBf = Number(String(pR.data.balance_cf || 0).replace(/[^0-9.\-]/g, '')) || 0;
          }
        }
      } catch (e) { prevBf = 0; }

      const adjustedTuition = tuition - scholarship;
      const balanceCd = adjustedTuition + otherMajor + otherMinor + books + additions + prevBf;

      return {
        prevBf:          prevBf,
        tuition:         tuition,
        scholarship:     scholarship,
        adjustedTuition: adjustedTuition,
        otherMajor:      otherMajor,
        otherMinor:      otherMinor,
        books:           books,
        additions:       additions,
        balanceCd:       balanceCd
      };
    } catch (err) {
      return {
        prevBf: 0, tuition: 0, scholarship: 0, adjustedTuition: 0,
        otherMajor: 0, otherMinor: 0, books: 0, additions: 0, balanceCd: 0
      };
    }
  }

  function logView(entry) {
    try {
      if (typeof window.TIS.logResultsView === 'function') {
        window.TIS.logResultsView(entry).catch(function(){});
      }
    } catch (e) { /* silent */ }
  }

    async function buildNextTermBill(learner, term, year, termRec) {
  let next = null;
  if (term === "1st") next = { term: "2nd", year: year };
  else if (term === "2nd") next = { term: "3rd", year: year };
  else if (term === "3rd") next = { term: "1st", year: year + 1 };
  if (!next) return null;
  const ltR = await window.TIS.getLearnerTermRecord(learner.id, next.term, next.year);
  const lt = (ltR && ltR.ok) ? ltR.data : null;
  if (!lt) return null;
  const n = (v) => Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")) || 0;
  const items = {};
  if (n(lt.tuition)           > 0) items.tuition           = n(lt.tuition);
  if (n(lt.other_bills_major) > 0) items.other_bills_major = n(lt.other_bills_major);
  if (n(lt.other_bills_minor) > 0) items.other_bills_minor = n(lt.other_bills_minor);
  if (n(lt.books)             > 0) items.books             = n(lt.books);
  if (n(lt.uniform)           > 0) items.uniform           = n(lt.uniform);
  if (n(lt.sportswear)        > 0) items.sportswear        = n(lt.sportswear);
  if (n(lt.waist_coat)        > 0) items.waist_coat        = n(lt.waist_coat);
  if (n(lt.tie)               > 0) items.tie               = n(lt.tie);
  if (n(lt.extra_lesson)      > 0) items.extra_lesson      = n(lt.extra_lesson);
  if (n(lt.special_lesson)    > 0) items.special_lesson    = n(lt.special_lesson);
  if (n(lt.registration_fee)  > 0) items.registration_fee  = n(lt.registration_fee);
  if (n(lt.additions)         > 0) items.additions         = n(lt.additions);
  const prev_bf     = n(lt.balance_bf);
  const scholarship = n(lt.scholarship);
  const balance_cd  = n(lt.balance_cf);
  return { term: next.term, year: next.year, class_name: learner.class_name, term_label: next.term.toUpperCase() + " TERM BILL " + year + "/" + (year + 1), prev_bf, scholarship, items, balance_cd };
}


  async function buildTermly(learner, term, year) {
    const [popR, attR, scoresR, termR, resumeR, subsR, ratingsR, nextClassR] = await Promise.all([
      window.TIS.getClassPopulation(learner.class_name),
      window.TIS.getAttendanceSummaryForTerm(learner.id, term, year),
      window.TIS.getScoresForTerm(learner.id, term, year),
      window.TIS.getLearnerTermRecord(learner.id, term, year),
      window.TIS.getResumptionDate(term, year),
      window.TIS.listSubjects(),
      window.TIS.getReportRatings(learner.id, term, year),
      window.TIS.getNextClass(learner.class_name)
    ]);

    const pop        = (popR && popR.ok) ? popR.data : 0;
    const attRaw = (attR && attR.ok) ? attR.data : { opened: 0, present: 0, absent: 0 };
    const ratings    = (ratingsR && ratingsR.ok) ? ratingsR.data : null;
    const scores     = (scoresR && scoresR.ok) ? scoresR.data : [];
    const termRec    = (termR && termR.ok) ? termR.data : null;
    const subjects   = (subsR && subsR.ok) ? subsR.data : [];
    const resume     = (resumeR && resumeR.ok) ? resumeR.data : null;
    const nextClass  = (nextClassR && nextClassR.ok) ? nextClassR.data : null;
    // Attendance: Opened from terms.times_opened; Present from report_ratings.times_present_override; Absent = opened - present
    let __opened = 128;
    try {
      const { data: termInfo } = await window.TIS.supabase
        .from("terms")
        .select("times_opened")
        .eq("term_type", term)
        .eq("year", year)
        .maybeSingle();
      if (termInfo && typeof termInfo.times_opened === "number") __opened = termInfo.times_opened;
    } catch (e) {}
    const __present = (ratings && typeof ratings.times_present_override === 'number') ? ratings.times_present_override : null;
    const __absent  = (__present === null) ? '—' : Math.max(0, __opened - __present);
    const att = { opened: __opened, present: (__present === null ? '—' : __present), absent: __absent };
    

    // 3. Subject name map — base from subjects + overlay full names
    const subjectMap = {};
    subjects.forEach(function (subj) { subjectMap[subj.code] = subj.display_name; });
    try {
      const sdn = await window.TIS.getSubjectDisplayNames((learner.class_name || '').split(' ')[0].toUpperCase());
      if (sdn && sdn.ok && sdn.data) {
        sdn.data.forEach(function (d) { if (d.display_name) subjectMap[d.subject_code] = d.display_name; });
      }
    } catch (e) { console.warn('subject overlay failed', e); }

    const scoreMap = {};
    scores.forEach(function (s) { scoreMap[s.subject_code] = s; });

    const csR = await window.TIS.getClassSubjects(learner.class_name);
    const slotOrder = (csR && csR.ok ? csR.data : []).sort(function (a, b) { return a.slot - b.slot; });

    const classLearnersR = await window.TIS.getLearnersForClasses([learner.class_name]);
    const classLearnerIds = (classLearnersR && classLearnersR.ok ? classLearnersR.data : [])
      .map(function (l) { return l.id; });
    const classScoresR = await window.TIS.getScoresForLearners(classLearnerIds, term, year);
    const classScoresMap = (classScoresR && classScoresR.ok && classScoresR.data) ? classScoresR.data : {};

    const perLearner = {};
    Object.keys(classScoresMap).forEach(function (key) {
      const parts = key.split('|');
      const lid = parts[0];
      const row = classScoresMap[key];
      if (!row || row.total == null) return;
      if (!perLearner[lid]) perLearner[lid] = { sum: 0, count: 0 };
      perLearner[lid].sum   += Number(row.total);
      perLearner[lid].count += 1;
    });
    let highestPct = null, lowestPct = null;
    Object.keys(perLearner).forEach(function (lid) {
      const e = perLearner[lid];
      if (e.count === 0) return;
      const p = e.sum / e.count;
      if (highestPct === null || p > highestPct) highestPct = p;
      if (lowestPct  === null || p < lowestPct)  lowestPct  = p;
    });
    const highestPctStr = (highestPct === null) ? 'â€”' : highestPct.toFixed(2);
    const lowestPctStr  = (lowestPct  === null) ? 'â€”' : lowestPct.toFixed(2);

    const cleared = termRec && String(termRec.cleared || '').toLowerCase() === 'yes';

    let totalCA = 0, totalExam = 0, rowCount = 0;
    let bodyRows = '';
    const chartRows = [];

    slotOrder.forEach(function (slot) {
      const code = slot.subject_code;
      const row = scoreMap[code];
      const t1 = row && row.test1 != null ? Number(row.test1) : null;
      const t2 = row && row.test2 != null ? Number(row.test2) : null;
      const ex = row && row.exam  != null ? Number(row.exam)  : null;

      // Skip subjects with no score data at all (don't render blank rows)
      if (t1 === null && t2 === null && ex === null) return;
      const total = __round1((t1 || 0) + (t2 || 0) + (ex || 0));
      const grade = row && row.grade ? row.grade : (row ? window.TISReport.bandForTotal(total).grade : '');
      const remark = row && row.remark ? row.remark : (row ? window.TISReport.bandForTotal(total).remark : '');

      if (t1 != null || t2 != null || ex != null) {
        totalCA   = __round1(totalCA + (t1 || 0) + (t2 || 0));
        totalExam = __round1(totalExam + (ex || 0));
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

    const aggregate = __round1(totalCA + totalExam);
    const maxAggregate = rowCount * 100;
    const pct = maxAggregate > 0 ? (aggregate / maxAggregate * 100).toFixed(2) : '0.00';

    const coverScores = false; // FIXED

    if (coverScores) {
      bodyRows = bodyRows.replace(/<td class="rc-num">[^<]*<\/td>/g, '<td class="rc-num rc-covered">â€”</td>')
                         .replace(/<td class="rc-num rc-total">[^<]*<\/td>/g, '<td class="rc-num rc-covered">â€”</td>');
    }

    const safeChartRows = coverScores ? [] : chartRows;
    
      const nextTermBill = await buildNextTermBill(learner, term, year, termRec);

    const html = '' +
      '<div class="results-preview">' +
        watermarkHtml() +
        window.TISReport.resultsHeaderHtml('Statement of Result', learner) +
        window.TISReport.resultsStudentBar(learner, pop, term, year, att) +
        (coverScores ? clearanceNoticeHtml() : '') +
        '<div class="rc-body-grid">' +
          '<div class="rc-body-main rc-scroll">' +
            '<table class="rc-table">' +
              '<thead>' +
                '<tr>' +
                  '<th rowspan="2" class="rc-subj">SUBJECTS</th>' +
                  '<th colspan="2">CONTINUOUS ASSESSMENT</th>' +
                  '<th>EXAM</th>' +
                  '<th>TOTAL</th>' +
                  '<th rowspan="2">GRADE</th>' +
                  '<th rowspan="2">REMARKS</th>' +
                '</tr>' +
                '<tr>' +
                  '<th>TEST 1</th>' +
                  '<th>TEST 2</th>' +
                  '<th>(50)</th>' +
                  '<th>(100)</th>' +
                '</tr>' +
                '<tr class="rc-obtainable">' +
                  '<th class="rc-obtainable-lbl">MARKS OBTAINABLE</th>' +
                  '<th>20</th>' +
                  '<th>30</th>' +
                  '<th>50</th>' +
                  '<th>100</th>' +
                  '<th></th>' +
                  '<th></th>' +
                '</tr>' +
              '</thead>' +
              '<tbody>' + bodyRows + '</tbody>' +
              '<tfoot>' +
                '<tr class="rc-tfoot">' +
                  '<td colspan="3" class="rc-tfoot-label">TOTAL C.A</td>' +
                  '<td class="rc-num">' + (coverScores ? 'â€”' : (totalExam || '-')) + '</td>' +
                  '<td class="rc-num rc-total">' + (coverScores ? 'â€”' : aggregate) + '</td>' +
                  '<td colspan="2"></td>' +
                '</tr>' +
              '</tfoot>' +
            '</table>' +
          '</div>' +
          '<div class="rc-body-side">' +
            window.TISReport.resultsPsychomotorBlock(ratings) +
            
              (nextTermBill ? window.TISReport.resultsNextTermBillBlock(nextTermBill) : '') +
          '</div>' +
        '</div>' +
        window.TISReport.resultsStatsBlock({
          totalCA:      coverScores ? 'â€”' : totalCA,
          totalExam:    coverScores ? 'â€”' : totalExam,
          aggregate:    coverScores ? 'â€”' : aggregate,
          maxAggregate: coverScores ? 'â€”' : maxAggregate,
          pct:          coverScores ? 'â€”' : pct,
          highestPct:   coverScores ? 'â€”' : highestPctStr,
          lowestPct:    coverScores ? 'â€”' : lowestPctStr
        }) +
window.TISReport.resultsCommentsBlock(learner, resume, '', ratings, (term === '1st' ? { term: '2nd', year: year } : (term === '2nd' ? { term: '3rd', year: year } : nextClass)), learner.pin) +
        window.TISReport.resultsBottomRow(safeChartRows, learner.pin) +
      '</div>';

    return { ok: true, html: html, cleared: cleared };
  }

  async function buildSessional(learner, year) {
    const terms = ['1st', '2nd', '3rd'];
    const [popR, subsR, csR, resumeR, nextClassR] = await Promise.all([
      window.TIS.getClassPopulation(learner.class_name),
      window.TIS.listSubjects(),
      window.TIS.getClassSubjects(learner.class_name),
      window.TIS.getResumptionDate('3rd', year),
      window.TIS.getNextClass(learner.class_name)
    ]);

    const subjects = (subsR && subsR.ok) ? subsR.data : [];
    const slotOrder = (csR && csR.ok ? csR.data : []).sort(function (a, b) { return a.slot - b.slot; });
    const resume = (resumeR && resumeR.ok) ? resumeR.data : null;
    const nextClass = (nextClassR && nextClassR.ok) ? nextClassR.data : null;
    const promotedTo = nextClass || 'â€”';

    const subjectMap = {};
    subjects.forEach(function (s) { subjectMap[s.code] = s.display_name; });
    // Overlay full subject display names from subject_display_names (class-level)
    try {
      const { data: fullSubs } = await window.TIS.supabase
        .from('subject_display_names')
        .select('subject_code, display_name')
        .eq('class_level', (learner.class_name || '').split(' ')[0].toUpperCase());
      if (fullSubs) fullSubs.forEach(function(d){ if (d.display_name) subjectMap[d.subject_code] = d.display_name; });
    } catch (e) {}

    const termScores = {}, termAtt = {}, termRec = {}, termRating = {};
    for (const t of terms) {
      const [sR, aR, rR, rtR] = await Promise.all([
        window.TIS.getScoresForTerm(learner.id, t, year),
        window.TIS.getAttendanceSummaryForTerm(learner.id, t, year),
        window.TIS.getLearnerTermRecord(learner.id, t, year),
        window.TIS.getReportRatings(learner.id, t, year)
      ]);
      termScores[t] = (sR && sR.ok) ? sR.data : [];
      termAtt[t]    = (aR && aR.ok) ? aR.data : { opened: 0, present: 0, absent: 0 };
      termRec[t]    = (rR && rR.ok) ? rR.data : null;
      termRating[t] = (rtR && rtR.ok) ? rtR.data : null;
    }

    const totalAtt = {
      opened:  terms.reduce(function (s, t) { return s + termAtt[t].opened;  }, 0),
      present: terms.reduce(function (s, t) { return s + termAtt[t].present; }, 0),
      absent:  terms.reduce(function (s, t) { return s + termAtt[t].absent;  }, 0)
    };

    let ratings = null;
    for (let i = terms.length - 1; i >= 0; i--) {
      if (termRating[terms[i]]) { ratings = termRating[terms[i]]; break; }
    }

    let allCleared = true;
    terms.forEach(function (t) {
      const r = termRec[t];
      const c = r && String(r.cleared || '').toLowerCase() === 'yes';
      if (!c) allCleared = false;
    });

    let bodyRows = '';
    let sumTerm = [0, 0, 0];
    const chartRows = [];

    slotOrder.forEach(function (slot) {
      const code = slot.subject_code;
      const cells = [];
      let cumulative = 0;

      for (let i = 0; i < terms.length; i++) {
        const arr = termScores[terms[i]] || [];
        const row = arr.find(function (x) { return x.subject_code === code; });
        const total = __round1(row && row.total != null ? Number(row.total) : 0);
        cumulative += total;
        cells.push(row && row.total != null ? total : '-');
        sumTerm[i] += total;
      }

      let grade = '', remark = '';
      for (let i = terms.length - 1; i >= 0; i--) {
        const arr = termScores[terms[i]] || [];
        const row = arr.find(function (x) { return x.subject_code === code; });
        if (row && row.grade) { grade = row.grade; remark = row.remark || ''; break; }
      }

      if (cumulative > 0) {
        chartRows.push({
          name: subjectMap[code] || code,
          total: cumulative,
          grade: window.TISReport.bandForTotal(Math.round(cumulative / 3)).grade
        });
      }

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

    const coverScores = false; // FIXED

    if (coverScores) {
      bodyRows = bodyRows.replace(/<td class="rc-num">[^<]*<\/td>/g, '<td class="rc-num rc-covered">â€”</td>')
                         .replace(/<td class="rc-num rc-total">[^<]*<\/td>/g, '<td class="rc-num rc-covered">â€”</td>');
    }

    const sessionalTotal = __round1(sumTerm[0] + sumTerm[1] + sumTerm[2]);
    const maxSessional = slotOrder.length * 300;
    const sessionalPct = maxSessional > 0 ? (sessionalTotal / maxSessional * 100).toFixed(2) : '0.00';

    const classLearnersR = await window.TIS.getLearnersForClasses([learner.class_name]);
    const classLearnerIds = (classLearnersR && classLearnersR.ok ? classLearnersR.data : [])
      .map(function (l) { return l.id; });

    const cumulatives = [];
    for (const lid of classLearnerIds) {
      let sum = 0, count = 0;
      for (const t of terms) {
        const sR = await window.TIS.getScoresForTerm(lid, t, year);
        const arr = (sR && sR.ok) ? sR.data : [];
        arr.forEach(function (r) { if (r.total != null) { sum += Number(r.total); count++; } });
      }
      if (count > 0) cumulatives.push(sum);
    }
    let highestPct = null, lowestPct = null;
    if (cumulatives.length > 0) {
      highestPct = Math.max.apply(null, cumulatives);
      lowestPct  = Math.min.apply(null, cumulatives);
    }
    const highestPctStr = (highestPct === null) ? 'â€”' : String(highestPct);
    const lowestPctStr  = (lowestPct  === null) ? 'â€”' : String(lowestPct);

    const safeChartRows = coverScores ? [] : chartRows;
    

    const html = '' +
      '<div class="results-preview">' +
        watermarkHtml() +
        window.TISReport.resultsHeaderHtml('Sessional Cumulative Statement of Result', learner) +
        window.TISReport.resultsStudentBar(learner, pop, '3rd', year, totalAtt) +
        (coverScores ? clearanceNoticeHtml() : '') +
        '<div class="rc-body-grid">' +
          '<div class="rc-body-main rc-scroll">' +
            '<table class="rc-table">' +
              '<thead>' +
                '<tr>' +
                  '<th rowspan="2" class="rc-subj">SUBJECTS</th>' +
                  '<th>1ST TERM</th>' +
                  '<th>2ND TERM</th>' +
                  '<th>3RD TERM</th>' +
                  '<th>CUMULATIVE</th>' +
                  '<th rowspan="2">GRADE</th>' +
                  '<th rowspan="2">REMARKS</th>' +
                '</tr>' +
                '<tr>' +
                  '<th>(100)</th><th>(100)</th><th>(100)</th><th>(300)</th>' +
                '</tr>' +
                '<tr class="rc-obtainable">' +
                  '<th class="rc-obtainable-lbl">MARKS OBTAINABLE</th>' +
                  '<th>100</th>' +
                  '<th>100</th>' +
                  '<th>100</th>' +
                  '<th>300</th>' +
                  '<th></th>' +
                  '<th></th>' +
                '</tr>' +
              '</thead>' +
              '<tbody>' + bodyRows + '</tbody>' +
              '<tfoot>' +
                '<tr class="rc-tfoot">' +
                  '<td class="rc-tfoot-label">TOTAL</td>' +
                  '<td class="rc-num">' + (coverScores ? 'â€”' : sumTerm[0]) + '</td>' +
                  '<td class="rc-num">' + (coverScores ? 'â€”' : sumTerm[1]) + '</td>' +
                  '<td class="rc-num">' + (coverScores ? 'â€”' : sumTerm[2]) + '</td>' +
                  '<td class="rc-num rc-total">' + (coverScores ? 'â€”' : sessionalTotal) + '</td>' +
                  '<td colspan="2"></td>' +
                '</tr>' +
              '</tfoot>' +
            '</table>' +
          '</div>' +
          '<div class="rc-body-side">' +
            window.TISReport.resultsPsychomotorBlock(ratings) +
            
              (nextTermBill ? window.TISReport.resultsNextTermBillBlock(nextTermBill) : '') +
          '</div>' +
        '</div>' +
        window.TISReport.resultsStatsBlock({
          totalCA:      coverScores ? 'â€”' : (sumTerm[0] + sumTerm[1] + sumTerm[2]),
          totalExam:    'â€”',
          aggregate:    coverScores ? 'â€”' : sessionalTotal,
          maxAggregate: coverScores ? 'â€”' : maxSessional,
          pct:          coverScores ? 'â€”' : sessionalPct,
          highestPct:   coverScores ? 'â€”' : highestPctStr,
          lowestPct:    coverScores ? 'â€”' : lowestPctStr,
          sessional:    true,
          sumTerm:      coverScores ? ['â€”', 'â€”', 'â€”'] : sumTerm
        }) +
window.TISReport.resultsCommentsBlock(learner, resume, '', ratings, (term === '1st' ? { term: '2nd', year: year } : (term === '2nd' ? { term: '3rd', year: year } : nextClass)), learner.pin) +
        window.TISReport.resultsBottomRow(safeChartRows, learner.pin) +
      '</div>';

    return { ok: true, html: html, cleared: allCleared };
  }

  function openPrintWindow(learnerName, html) {
    const w = window.open('', '_blank');
    if (!w) { setFeedback('Allow pop-ups to print your result.', 'error'); return; }
    const body = html.replace(/<div class="results-preview">/, '<div>');
    w.document.write(
      '<html><head><base href="' + window.location.origin + '/"><title>Result â€” ' + esc(learnerName || '') + '</title>' +
      window.TISReport.resultsPrintCss() +
      '</head><body>' + body + '</body></html>'
    );
    w.document.close();
    setTimeout(function () { w.print(); }, 350);
  }

  async function printReport() {
    const pinEl  = $('rPin');
    const termEl = $('rTerm');
    const yearEl = $('rYear');
    const typeEl = $('rType');
    const welcome = $('rWelcome');
    const holder = $('rHiddenHolder');
    const printBtn = $('rPrintBtn');
    const againBtn = $('rAgainBtn');

    const pin  = pinEl  ? pinEl.value.trim().toUpperCase() : '';
    const term = termEl ? termEl.value : '1st';
    const year = yearEl ? parseInt(yearEl.value, 10) : 0;
    const type = typeEl ? typeEl.value : 'termly';

    if (!pin)  { setFeedback('Enter the student PIN.', 'error'); return; }
    if (!year) { setFeedback('Enter a year.', 'error'); return; }

    setFeedback('Loadingâ€¦');
    if (printBtn) printBtn.disabled = true;

    try {
      const lr = await window.TIS.getLearnerByPin(pin);
      if (!lr || !lr.ok || !lr.data) {
        setFeedback('PIN not found. Please check and try again.', 'error');
        logView({
          learner_id:  null,
          pin:         pin,
          term_type:   term,
          year:        year,
          report_type: type,
          outcome:     'not-found'
        });
        if (printBtn) printBtn.disabled = false;
        return;
      }
      const learner = lr.data;

      if (welcome) {
        welcome.classList.add('show');
        const n = $('rWelcomeName'); if (n) n.textContent = learner.name || 'â€”';
        const c = $('rWelcomeClass'); if (c) c.textContent = learner.class_name || 'â€”';
        const p = $('rWelcomePin');  if (p) p.textContent = learner.pin || 'â€”';
      }

      setFeedback('Preparing your resultâ€¦');
      let payload;
      if (type === 'sessional') payload = await buildSessional(learner, year);
      else                      payload = await buildTermly(learner, term, year);

      if (!payload || !payload.ok) {
        setFeedback((payload && payload.error) || 'Could not build the result.', 'error');
        logView({
          learner_id:  learner.id,
          pin:         learner.pin,
          term_type:   term,
          year:        year,
          report_type: type,
          outcome:     'build-failed'
        });
        if (printBtn) printBtn.disabled = false;
        return;
      }

      __current = { learner: learner, term: term, year: year, type: type, html: payload.html, cleared: payload.cleared };

      logView({
        learner_id:  learner.id,
        pin:         learner.pin,
        term_type:   term,
        year:        year,
        report_type: type,
        outcome:     payload.cleared ? 'ok' : 'not-cleared'
      });

      if (holder) holder.innerHTML = payload.html;
      openPrintWindow(learner.name, payload.html);

      if (payload.cleared) setFeedback('Result opened for printing.', 'ok');
      else                 setFeedback('Result opened. Scores are hidden until payment is cleared.', 'ok');

      if (againBtn) againBtn.style.display = 'block';
    } catch (err) {
      setFeedback('Unexpected error: ' + (err && err.message ? err.message : err), 'error');
    } finally {
      if (printBtn) printBtn.disabled = false;
    }
  }

  function printAgain() {
    if (!__current) { setFeedback('Load a result first.', 'error'); return; }
    openPrintWindow(__current.learner && __current.learner.name, __current.html);
  }

  document.addEventListener('DOMContentLoaded', function () {
    (async function () {
      try {
        const at = await window.TIS.getActiveTerm();
        if (at && at.ok && at.data) {
          const t = $('rTerm'); if (t) t.value = '1st';
          const y = $('rYear'); if (y) y.value = String(at.data.year || new Date().getFullYear());
        }
      } catch (e) { /* silent */ }
    })();

    const urlPin = pinFromUrl();
    if (urlPin) {
      const pinEl = $('rPin');
      if (pinEl) pinEl.value = urlPin;
      setTimeout(printReport, 500);
    }

    const printBtn = $('rPrintBtn');
    if (printBtn) printBtn.addEventListener('click', printReport);

    const againBtn = $('rAgainBtn');
    if (againBtn) againBtn.addEventListener('click', printAgain);

    const pinIn = $('rPin');
    if (pinIn) pinIn.addEventListener('keypress', function (e) {
      if (e.key === 'Enter') printReport();
    });

    // --- PIN input controller: TIS locked, digit slots, validation toasts ---
    (function initPinController() {
      const input   = $('rPin');
      const slotsEl = $('pinSlots');
      if (!input) return;

      // On load: prefill TIS0 (per spec — TIS locked, 0 editable)
      if (!input.value || !/^TIS/i.test(input.value)) input.value = 'TIS0';

      function renderSlots() {
        if (!slotsEl) return;
        const v = (input.value || '').toUpperCase();
        // 7 slots total — show first 4 as fixed/already-typed, remaining 3 as empty underlines
        let html = '';
        for (let i = 0; i < 7; i++) {
          const ch = v[i] || '';
          const cls = 'pin-slot' + (ch ? ' pin-slot-filled' : ' pin-slot-empty');
          html += '<span class="' + cls + '">' + (ch || '&nbsp;') + '</span>';
        }
        slotsEl.innerHTML = html;
      }

      function validate() {
        const v = (input.value || '').toUpperCase();
        if (!v.startsWith('TIS')) {
          input.value = 'TIS' + v.replace(/^[^TIS]*/, '');
        }
        const after = v.slice(3); // chars after TIS
        if (after.length && !/^[0-9]*$/.test(after)) {
          setFeedback('wrong student PIN, PIN should be TIS0___', 'error');
          return false;
        }
        if (v.length > 7) {
          setFeedback('Number too long', 'error');
          input.value = v.slice(0, 7);
          return false;
        }
        if (v.length < 7) {
          setFeedback('Number too short', 'error');
          return false;
        }
        setFeedback('');
        return true;
      }

      input.addEventListener('input', function () {
        // Force uppercase, keep the TIS prefix (cannot be removed)
        let v = (input.value || '').toUpperCase();
        if (!v.startsWith('TIS')) v = 'TIS' + v;
        input.value = v;
        renderSlots();
        validate();
      });

      input.addEventListener('keydown', function (e) {
        const v = input.value || '';
        const pos = input.selectionStart;
        // Block deletion/mutation that would touch the locked TIS prefix
        if ((e.key === 'Backspace' || e.key === 'Delete') && pos <= 3) {
          e.preventDefault();
        }
        // Block non-digits typed after position 3 (allow digits, backspace, arrows, tabs, enter)
        if (e.key.length === 1 && pos >= 3 && !/[0-9]/.test(e.key)) {
          e.preventDefault();
          setFeedback('wrong student PIN, PIN should be TIS0___', 'error');
        }
      });

      // Move caret to end on focus if the value is default
      input.addEventListener('focus', function () {
        setTimeout(function () { input.setSelectionRange(input.value.length, input.value.length); }, 0);
      });

      renderSlots();
    })();  });
})();
























