(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function setFeedback(msg, cls) {
    var el = $('rFeedback'); if (!el) return;
    el.className = 'r-feedback ' + (cls || ''); el.textContent = msg || '';
  }
  var __current = null;

  async function printReport() {
    var pin = $('rPin').value.trim().toUpperCase();
    var term = $('rTerm').value;
    var year = parseInt($('rYear').value, 10);
    var type = $('rType').value;

    if (!pin) { setFeedback('Enter the student PIN.', 'error'); return; }
    setFeedback('Loading...');
    $('rPrintBtn').disabled = true;

    try {
      var lr = await window.TIS.getLearnerByPin(pin);
      // FIX: The API returns { ok: true, learner: {...} }, NOT { data: {...} }
      if (!lr || !lr.ok || !lr.learner) { setFeedback('PIN not found.', 'error'); $('rPrintBtn').disabled = false; return; }
      var learner = lr.learner;

      $('rWelcome').classList.add('show');
      $('rWelcomeName').textContent = learner.name || '—';
      $('rWelcomeClass').textContent = learner.class_name || '—';
      $('rWelcomePin').textContent = learner.pin || '—';

      setFeedback('Preparing your result...');
      var payloadHtml = '';
      
      if (type === 'sessional') {
         var sr = await window.TIS.getSessionalPayload(learner.id, year);
         if (!sr || !sr.ok) throw new Error(sr.error || 'Failed to load sessional data');
         // FIX: Pass sr directly, not sr.data
         payloadHtml = await window.TISReportBuilders.buildSessionalHtml(learner, year, sr);
      } else {
         var pr = await window.TIS.getReportPayload(learner.id, term, year);
         if (!pr || !pr.ok) throw new Error(pr.error || 'Failed to load termly data');
         // FIX: Pass pr directly, not pr.data
         payloadHtml = window.TISReportBuilders.buildTermlyHtml(learner, term, year, pr);
      }

      var w = window.open('', '_blank');
      if (!w) { setFeedback('Allow pop-ups to print.', 'error'); $('rPrintBtn').disabled = false; return; }
      
      w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Result</title>' + window.TISReport.resultsPrintCss() + '</head><body>' + payloadHtml + '</body></html>');
      w.document.close();
      setTimeout(function () { w.print(); }, 350);

      setFeedback('Result opened for printing.', 'ok');
      $('rAgainBtn').style.display = 'block';
      __current = { learner: learner, term: term, year: year, type: type, html: payloadHtml };
    } catch (err) {
      setFeedback('Error: ' + err.message, 'error');
    } finally {
      $('rPrintBtn').disabled = false;
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('rPrintBtn').addEventListener('click', printReport);
    $('rPin').addEventListener('keypress', function (e) { if (e.key === 'Enter') printReport(); });
    $('rAgainBtn').addEventListener('click', function () {
       if (!__current) return;
       var w = window.open('', '_blank');
       w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Result</title>' + window.TISReport.resultsPrintCss() + '</head><body>' + __current.html + '</body></html>');
       w.document.close(); setTimeout(function(){ w.print(); }, 350);
    });
  });
})();