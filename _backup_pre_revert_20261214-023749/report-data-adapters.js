// Ensure we hit the exact same origin the page is loaded from
const API_BASE = window.location.origin;

window.TIS = {
  getLearnerByPin: async function(pin) {
    try {
      const r = await fetch(API_BASE + '/api/report/learner/' + encodeURIComponent(pin));
      const j = await r.json();
      if (!j.ok) return { ok: false, error: j.error };
      return j;  // return raw API response as-is: { ok, learner, active_term }
    } catch (e) { return { ok: false, error: e.message }; }
  },
  getReportPayload: async function(learnerId, term, year) {
    try {
      const r = await fetch(API_BASE + '/api/report/termly/' + learnerId + '?term=' + term + '&year=' + year);
      const j = await r.json();
      return j;
    } catch (e) { return { ok: false, error: e.message }; }
  },
  getSessionalPayload: async function(learnerId, year) {
    try {
      const r = await fetch(API_BASE + '/api/report/sessional/' + learnerId + '?year=' + year);
      const j = await r.json();
      return j;
    } catch (e) { return { ok: false, error: e.message }; }
  },
  getActiveTerm: async function() {
    try {
      const r = await fetch(API_BASE + '/api/term/active');
      const j = await r.json();
      return j;
    } catch (e) { return { ok: false, error: e.message }; }
  }
};