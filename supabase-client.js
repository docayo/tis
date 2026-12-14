// ================================================================
// BEFORE YOU TOUCH THIS FILE:
//   Read HANDOVER.md (repo root) or /handover (live URL).
//   Every method here is exposed on window.TIS.
//   Return shape: { ok: true, data } or { ok: false, error }.
//   Never throw. Never return raw Supabase responses.
// ================================================================
// TIS EMIS ΓÇö SUPABASE CLIENT
// File: supabase-client.js
// ================================================================
// Contents:
//   [SDK]      loadSdk, ok, fail, toAuthEmail
//   [AUTH]     signIn, signOut, getCurrentProfile, changePassword
//   [LEARNERS] listLearners, searchLearners, get/create/update,
//              setLearnerContactPriority
//   [LEARNER_TERMS] getLearnerTerms, getLearnerTermForActive,
//                   getLearnerTermFor, recordPartPayment
//   [ATTENDANCE_LEARNER] getAttendanceRegister, saveAttendanceMarks,
//                        shiftHoliday, markWeekForLearners
//   [STAFF]    listStaff, getStaff, createStaff, updateStaff, deleteStaff
//   [STAFF_ATTENDANCE] listStaffAttendanceToday, upsertStaffAttendance,
//                      listStaffAttendanceRange, listStaffMovementsToday,
//                      createStaffMovement, updateStaffMovement
//   [QR]       getActiveQRToken, generateQRToken, getQRTokenByValue
//   [TERMS]    listTerms, getTerms, getActiveTerm, setActiveTerm
//   [PROMOTION] getPromotionStatus, termPromote, yearPromote,
//               getLearnersForClasses, promoteLearners
//   [CLASSES]  listClasses, createClass, updateClass, deleteClass, getNextClass
//   [CALENDAR] getCalendar, listCalendar
//   [USERS]    getPermissionMatrix, setUserAuthorities, getAllUsers,
//              getUserById, updateUser, deactivateUser, reactivateUser,
//              createUser, adminResetPassword, roleDefaults
// ================================================================

(function () {

  'use strict';

  // ----------------------------------------------------------------
  // Public namespace. Declared FIRST so later assignments in this IIFE
  // (e.g. TIS.feeRecalculateFromSchedule) are safe under strict mode.
  // ----------------------------------------------------------------
  const TIS = {};

  // ----------------------------------------------------------------
  // ensureLearnerTerm-2026-11-24: auto-create a learner_terms row when
  // a payment or part-payment is attempted for a learner with no active
  // term record. Backfills from fee_schedule so bill/balance match the
  // class the learner is enrolled in. Returns the created row (or null).
  // ----------------------------------------------------------------





















    async function ensureLearnerTerm(learnerId, termType, year) {
    try {
      const sb = await loadSdk();

      // Double-check it does not exist (race-safe enough for UI usage)
      const { data: existing } = await sb
        .from('learner_terms')
        .select('*')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (existing) return existing;

      // Fetch learner + fee schedule
      const { data: learner } = await sb
        .from('learners')
        .select('id, class_name, name, pin')
        .eq('id', learnerId)
        .maybeSingle();
      if (!learner) return null;

      const { data: sched } = await sb
        .from('fee_schedule')
        .select('*')
        .eq('class_name', learner.class_name)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();

      const num = function (v) { return Number(v || 0); };
      const is1st = (termType === '1st');
      const bill = is1st && sched
        ? num(sched.tuition) + num(sched.other_bills_major) + num(sched.other_bills_minor)
          + num(sched.books) + num(sched.uniform) + num(sched.sportswear)
          + num(sched.waist_coat) + num(sched.tie) + num(sched.extra_lesson)
          + num(sched.special_lesson) + num(sched.registration_fee)
        : num(sched && sched.tuition);
      const label = ({ '1st': '1ST', '2nd': '2ND', '3rd': '3RD' })[termType] + ' TERM ' + year + '/' + (year + 1);

      const row = {
        learner_id: learnerId,
        term_type: termType,
        year: year,
        term_label: label,
        class_name: learner.class_name,
        bill: bill,
        other_bill: 0,
        other_bills_minor: is1st && sched ? num(sched.other_bills_minor) : 0,
        books: is1st && sched ? num(sched.books) : 0,
        uniform: is1st && sched ? num(sched.uniform) : 0,
        sportswear: is1st && sched ? num(sched.sportswear) : 0,
        waist_coat: is1st && sched ? num(sched.waist_coat) : 0,
        tie: is1st && sched ? num(sched.tie) : 0,
        extra_lesson: is1st && sched ? num(sched.extra_lesson) : 0,
        special_lesson: is1st && sched ? num(sched.special_lesson) : 0,
        registration_fee: is1st && sched ? num(sched.registration_fee) : 0,
        balance_bf: 0,
        balance_cf: bill,
        total_part_payment: 0,
        cleared: '',
        clearance: '',
        optional_items_enabled: '',
        extra: 0,
        updated_at: new Date().toISOString()
      };
      const { data: inserted, error: insErr } = await sb
        .from('learner_terms')
        .insert(row)
        .select()
        .maybeSingle();
      if (insErr) { console.error('[ensureLearnerTerm] insert error:', insErr.message); return null; }
      return inserted || null;
    } catch (err) {
      console.error('[ensureLearnerTerm]', err.message || err);
      return null;
    }
  }

  // ----------------------------------------------------------------
  // feeRecalculateFromSchedule-2026-11-24: after promotion, re-derive
  // the bill/tuition/other_* columns from fee_schedule for the learner's
  // CURRENT class. Preserves: scholarship, founders_scholarship, additions,
  // part payments, balance_bf. Only writes if the calculated bill differs
  // from the current bill, to avoid pointless writes on stream-only changes.
  // Returns { updated: true/false, old_bill, new_bill }.
  // ----------------------------------------------------------------
  TIS.feeRecalculateFromSchedule = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data: term, error: tErr } = await sb
        .from('learner_terms')
        .select('*')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (tErr) return fail(tErr.message);
      if (!term) return ok({ updated: false, reason: 'no_term_row' });

      const cls = term.class_name;
      if (!cls) return ok({ updated: false, reason: 'no_class_name_on_term' });

      const { data: sched, error: sErr } = await sb
        .from('fee_schedule')
        .select('*')
        .eq('class_name', cls)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (sErr) return fail(sErr.message);
      if (!sched) return ok({ updated: false, reason: 'no_fee_schedule_for_class' });

      const num = function (v) { return Number(v || 0); };
      const is1st = (termType === '1st');
      const tuition      = num(sched.tuition);
      const obm          = is1st ? num(sched.other_bills_major) : 0;
      const obn          = is1st ? num(sched.other_bills_minor) : 0;
      const books        = is1st ? num(sched.books) : 0;
      const uniform      = is1st ? num(sched.uniform) : 0;
      const sportswear   = is1st ? num(sched.sportswear) : 0;
      const waist_coat   = is1st ? num(sched.waist_coat) : 0;
      const tie          = is1st ? num(sched.tie) : 0;
      const extra_lesson = is1st ? num(sched.extra_lesson) : 0;
      const special_lesson = is1st ? num(sched.special_lesson) : 0;
      const registration = is1st ? num(sched.registration_fee) : 0;

      // Preserve per-learner state
      const sch  = num(term.scholarship);
      const fsch = num(term.founders_scholarship);
      const add  = num(term.additions);
      const bf   = num(term.balance_bf);
      const paid = num(term.total_part_payment);

      const bill = (is1st
        ? tuition + obm + obn + books + uniform + sportswear + waist_coat + tie + extra_lesson + special_lesson + registration
        : tuition)
        + add - sch - fsch;
      const cf = bf + bill - paid;

      const oldBill = num(term.bill);
      if (Math.abs(bill - oldBill) < 0.01) {
        return ok({ updated: false, reason: 'unchanged', old_bill: oldBill, new_bill: bill });
      }

      const patch = {
        tuition: tuition,
        other_bills_major: obm,
        other_bills_minor: obn,
        books: books,
        uniform: uniform,
        sportswear: sportswear,
        waist_coat: waist_coat,
        tie: tie,
        extra_lesson: extra_lesson,
        special_lesson: special_lesson,
        registration_fee: registration,
        bill: bill,
        balance_cf: cf,
        updated_at: new Date().toISOString()
      };
      const { error: upErr } = await sb.from('learner_terms').update(patch)
        .eq('learner_id', learnerId).eq('term_type', termType).eq('year', year);
      if (upErr) return fail(upErr.message);

      return ok({ updated: true, old_bill: oldBill, new_bill: bill });






    } catch (err) { return fail(err); }
      };

      // ================================================================
      // [PERF] In-memory caches. Invalidate on writes.
  // ================================================================


  let __activeTermCache = null;
  let __activeTermCacheTime = 0;
  const __ACTIVE_TERM_TTL = 30000;  // 30 seconds
  const __schedCache = {};

  const SUPABASE_URL      = 'https://ndsroviwrfjbgaucajri.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_vEa5YAU8ac7pyhCiejkMtw_PMiLDuhI';
  const SDK_URL           = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js';
  const OPERATOR_EMAIL_SUFFIX = '@tis.local';

    const PERMISSION_MODULES = [
    { key: 'learners',         label: 'Learners',            defaultReadAll: false },
    { key: 'staff',            label: 'Staff',               defaultReadAll: false },
    { key: 'attendance',       label: 'Student Attendance',  defaultReadAll: true  },
    { key: 'staff_attendance', label: 'Staff Attendance',    defaultReadAll: true  },
    { key: 'broadsheet',       label: 'Broad Sheet',         defaultReadAll: false },
    { key: 'reports',          label: 'Reports',             defaultReadAll: false },
    { key: 'results',          label: 'Results',             defaultReadAll: true  },
    { key: 'calendar',         label: 'Calendar',            defaultReadAll: false },
    { key: 'classes',          label: 'Classes',             defaultReadAll: false },
    { key: 'terms',            label: 'Terms & Promotion',   defaultReadAll: false },
    { key: 'users',            label: 'Users & Permissions', defaultReadAll: false },
    { key: 'idcards',          label: 'ID Cards',            defaultReadAll: true  },
    { key: 'cbt',              label: 'CBT',                 defaultReadAll: true  }
  ];
  const PERMISSION_ACTIONS = ['read', 'write', 'print'];

  let sbPromise = null;

  function loadSdk() {
    if (sbPromise) return sbPromise;
    sbPromise = new Promise(function (resolve, reject) {
      if (window.supabase && window.supabase.createClient) {
        try {
          resolve(window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
            global: {
              fetch: function (url, opts) {
                const ctrl = new AbortController();
                const timer = setTimeout(function () { ctrl.abort(); }, 12000);
                const merged = Object.assign({}, opts || {}, { signal: ctrl.signal });
                return fetch(url, merged).finally(function () { clearTimeout(timer); });
              }
            }
          }));
        } catch (e) { reject(e); }
        return;
      }
      const s = document.createElement('script');
      s.src = SDK_URL;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.onload = function () {
        if (!window.supabase || !window.supabase.createClient) {
          reject(new Error('Supabase SDK loaded but createClient is not available.'));
          return;
        }
        try {
          resolve(window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
            global: {
              fetch: function (url, opts) {
                const ctrl = new AbortController();
                const timer = setTimeout(function () { ctrl.abort(); }, 12000);
                const merged = Object.assign({}, opts || {}, { signal: ctrl.signal });
                return fetch(url, merged).finally(function () { clearTimeout(timer); });
              }
            }
          }));
        } catch (e) { reject(e); }
      };
      s.onerror = function () {
        reject(new Error('Could not load the Supabase SDK. Check your internet connection.'));
      };
      document.head.appendChild(s);
      setTimeout(function () {
        if (!window.supabase || !window.supabase.createClient) {
          reject(new Error('Supabase SDK timed out. Please reload the page.'));
        }
      }, 15000);
    });
    return sbPromise;
  }

  function ok(data)    { return { ok: true,  data: data }; }
  function fail(error) {
    const msg = (error && error.message) ? error.message
              : (typeof error === 'string') ? error
              : 'Unknown error';
    return { ok: false, error: msg };
  }
    function toAuthEmail(operatorId) {
    const id = String(operatorId || '').trim().toLowerCase();
    return id + OPERATOR_EMAIL_SUFFIX;
  }

  // ================================================================
  // [AUTH]
  // ================================================================
  TIS.signIn = async function (operatorId, password) {
    try {
      const sb = await loadSdk();
      const email = toAuthEmail(operatorId);
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) return fail(error.message || 'Sign in failed');

      const { data: profile, error: profErr } = await sb
        .from('users')
        .select('id, operator_id, name, role, position, avatar_url, is_active, must_change_password, authorities')
        .eq('id', data.user.id)
        .single();
      if (profErr) return fail('Signed in but profile not found: ' + profErr.message);
      if (profile.is_active === false) {
        await sb.auth.signOut();
        return fail('That account is currently inactive.');
      }
      try {
        await sb.from('users').update({ last_login: new Date().toISOString() }).eq('id', data.user.id);
      } catch (_) {}
      return ok({ user: data.user, profile });
    } catch (err) { return fail(err); }
  };

  TIS.signOut = async function () {
    try {
      const sb = await loadSdk();
      const { error } = await sb.auth.signOut();
      if (error) return fail(error.message);
      return ok({});
    } catch (err) { return fail(err); }
  };

  TIS.getCurrentProfile = async function () {
    try {
      const sb = await loadSdk();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return fail('Not signed in');
      const { data, error } = await sb
        .from('users')
        .select('id, operator_id, name, role, position, avatar_url, is_active, must_change_password, authorities')
        .eq('id', user.id)
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.changePassword = async function (newPassword) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.auth.updateUser({ password: newPassword });
      if (error) return fail(error.message);
      const { data: { user } } = await sb.auth.getUser();
      if (user) {
        await sb.from('users').update({
          must_change_password: false,
          password_last_changed: new Date().toISOString()
        }).eq('id', user.id);
      }
      return ok({});
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [LEARNERS]
  // ================================================================
  TIS.listLearners = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learners')
        .select('*')
        .order('name', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.searchLearners = async function (term) {
    try {
      const q = String(term || '').trim();
      if (!q) return ok([]);
      const sb = await loadSdk();
      const pattern = '%' + q + '%';
      const { data, error } = await sb
        .from('learners').select('*')
        .or('pin.ilike.' + pattern +
            ',name.ilike.' + pattern +
            ',father_phone.ilike.' + pattern +
            ',mother_phone.ilike.' + pattern +
            ',guardian_phone.ilike.' + pattern +
            ',account_number.ilike.' + pattern)
        .order('name', { ascending: true }).limit(100);
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.getLearner = async function (id) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('learners').select('*').eq('id', id).maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.getLearnerByPin = async function (pin) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('learners').select('*').eq('pin', pin).maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.createLearner = async function (row) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('learners').insert(row).select().single();
      if (error) return fail(error.message);

      // AutoCreateTerm-2026-11-24: new learners get their class fee row immediately.
      // Without this, learners show Γéª0 bill until first payment attempt.
      let __termRow = null;
      let __termErr = null;
      try {
        const active = await TIS.getActiveTerm();
        if (active && active.ok && active.data) {
          __termRow = await ensureLearnerTerm(data.id, active.data.term_type, active.data.year);
          if (!__termRow) __termErr = 'Term row could not be created.';
        }
      } catch (e) {
        __termErr = e.message;
        console.error('[createLearner auto-term]', e.message);
      }

      return ok(Object.assign({}, data, {
        _auto_term_created: !!__termRow,
        _auto_term_error: __termErr
      }));
    } catch (err) { return fail(err); }
  };

  TIS.updateLearner = async function (id, patch) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learners')
        .update(Object.assign({}, patch, { updated_at: new Date().toISOString() }))
        .eq('id', id)
        .select();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

    TIS.setLearnerContactPriority = async function (learnerId, order) {
    try {
      const sb = await loadSdk();
      const patch = {
        contact_priority_1: order.p1 || null,
        contact_priority_2: order.p2 || null,
        contact_priority_3: order.p3 || null,
        updated_at: new Date().toISOString()
      };
      const { error } = await sb.from('learners').update(patch).eq('id', learnerId);
      if (error) return fail(error.message);
      return ok({ id: learnerId });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [LEARNERS] findLearnerDuplicate
  //   Case-insensitive name match + exact date_of_birth match.
  //   Returns { row: <learner> } when a match is found,
  //   or { row: null } when the learner is safe to add.
  //   Used by the Add Learner flow to warn + allow override.
  // ================================================================
  TIS.findLearnerDuplicate = async function (name, dateOfBirth) {
    try {
      const n = String(name || '').trim();
      const d = String(dateOfBirth || '').trim();
      if (!n || !d) return ok({ row: null });

      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learners')
        .select('id, pin, name, class_name, date_of_birth, gender, photo_url')
        .ilike('name', n)
        .eq('date_of_birth', d)
        .limit(1);

      if (error) return fail(error.message);
      const row = (data && data.length) ? data[0] : null;
      return ok({ row: row });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [LEARNER SCAN] ΓÇö records a learner present for a single day.
  //   First scan of the day ΓåÆ '\'   (morning)
  //   Second scan same day  ΓåÆ '\ /' (both)
  //   If already '\ /', returns { noop: true }.
  //   Returns { mark, action } where action is
  //     'morning' | 'afternoon' | 'already-both'.
  // ================================================================
  TIS.recordLearnerScan = async function (learnerId, termType, year, markedBy) {
    try {
      const sb = await loadSdk();
      const today = new Date().toISOString().slice(0, 10);

      const existingR = await sb
        .from('attendance_learner')
        .select('mark')
        .eq('learner_id', learnerId)
        .eq('attendance_date', today)
        .maybeSingle();
      if (existingR.error) return fail(existingR.error.message);

      const current = existingR.data ? String(existingR.data.mark || '') : '';

      let nextMark = '\\';
      let action   = 'morning';

      if (current === '\\')        { nextMark = '\\ /'; action = 'afternoon'; }
      else if (current === '\\ /') { nextMark = '\\ /'; action = 'already-both'; }
      else if (current === '/')    { nextMark = '\\ /'; action = 'afternoon'; }
      else if (current === 'O O' || current === '') { nextMark = '\\'; action = 'morning'; }

      if (action === 'already-both') {
        return ok({ mark: nextMark, action: action, noop: true });
      }

      const upsertR = await sb
        .from('attendance_learner')
        .upsert({
          learner_id:      learnerId,
          term_type:       termType,
          year:            year,
          attendance_date: today,
          mark:            nextMark,
          marked_by:       markedBy || 'ID-card scan',
          marked_at:       new Date().toISOString()
        }, { onConflict: 'learner_id,attendance_date' });
      if (upsertR.error) return fail(upsertR.error.message);

      return ok({ mark: nextMark, action: action });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [VISITS] ΓÇö visitor card scans.
  //   First scan of the day for a card_code ΓåÆ INSERT with time_in.
  //   Second scan same day for the same card_code ΓåÆ UPDATE time_out.
  //   Returns { action: 'check-in' | 'check-out', row }.
  // ================================================================
  TIS.recordVisitorScan = async function (payload) {
    try {
      const sb = await loadSdk();
      const today = new Date().toISOString().slice(0, 10);
      const cardCode = String(payload.card_code || '').trim();

      const openR = await sb
        .from('visits')
        .select('*')
        .eq('card_code', cardCode)
        .eq('visit_date', today)
        .is('time_out', null)
        .order('time_in', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (openR.error) return fail(openR.error.message);

      const now = new Date();
      const timeStr = String(now.getHours()).padStart(2, '0') + ':' +
                      String(now.getMinutes()).padStart(2, '0');

      if (openR.data && openR.data.id) {
        const updR = await sb
          .from('visits')
          .update({
            time_out:   timeStr,
            status:     'Out',
            updated_at: new Date().toISOString()
          })
          .eq('id', openR.data.id)
          .select()
          .single();
        if (updR.error) return fail(updR.error.message);
        return ok({ action: 'check-out', row: updR.data });
      }

      const insR = await sb
        .from('visits')
        .insert({
          card_code:    cardCode,
          visitor_name: payload.visitor_name || '',
          purpose:      payload.purpose || '',
          agency:       payload.agency || null,
          agency_other: payload.agency_other || null,
          time_in:      timeStr,
          visit_date:   today,
          status:       'In',
          recorded_by:  payload.recorded_by || 'ID-card scan',
          notes:        payload.notes || null
        })
        .select()
        .single();
      if (insR.error) return fail(insR.error.message);
      return ok({ action: 'check-in', row: insR.data });
    } catch (err) { return fail(err); }
  };
  // ================================================================
      // [SCAN EVENTS] ΓÇö audit log of every scan.
  //   Best-effort write; a failure here must never block the scan.
  // ================================================================
  TIS.logScanEvent = async function (event) {
    try {
      const sb = await loadSdk();
      const payload = {
        code:       String(event.code || ''),
        code_type:  String(event.code_type || ''),
        actor_id:   event.actor_id != null ? String(event.actor_id) : null,
        actor_name: String(event.actor_name || ''),
        action:     String(event.action || ''),
        success:    event.success !== false,
        detail:     event.detail ? String(event.detail) : null,
        scanned_by: String(event.scanned_by || 'ID-card scan'),
        scan_date:  new Date().toISOString().slice(0, 10),
        scanned_at: new Date().toISOString()
      };
      const r = await sb.from('scan_events').insert(payload);
      if (r.error) return ok({ skipped: true, reason: r.error.message });
      return ok({ logged: true });
    } catch (err) { return ok({ skipped: true, reason: String(err) }); }
  };

  // ================================================================
  // [RESULTS_VIEWS] ΓÇö audit log of every public results-page lookup.
  //   Best-effort. Never throws. Never blocks the page.
  // ================================================================
  TIS.logResultsView = async function (entry) {
    try {
      const sb = await loadSdk();

      let ip_masked = null;
      try {
        const r = await fetch('https://api.ipify.org?format=json');
        const j = await r.json();
        const ip = String((j && j.ip) || '');
        const parts = ip.split('.');
        if (parts.length === 4) ip_masked = parts[0] + '.' + parts[1] + '.x.x';
        else ip_masked = ip ? ip.slice(0, 6) + '...' : null;
      } catch (e) { ip_masked = null; }

      const payload = {
        learner_id:  (entry && entry.learner_id != null) ? entry.learner_id : null,
        pin:         String((entry && entry.pin) || '').toUpperCase().slice(0, 32),
        term_type:   (entry && entry.term_type) || null,
        year:        (entry && entry.year) ? parseInt(entry.year, 10) : null,
        report_type: (entry && entry.report_type) || null,
        outcome:     (entry && entry.outcome) || 'ok',
        ip_masked:   ip_masked,
        user_agent:  String((navigator && navigator.userAgent) || '').slice(0, 400)
      };

      const r = await sb.from('results_views').insert(payload);
      if (r.error) return ok({ skipped: true, reason: r.error.message });
      return ok({ logged: true });
    } catch (err) {
      return ok({ skipped: true, reason: String(err) });
    }
  };

  // ================================================================
  // [FEE_SCHEDULE] ΓÇö class-wide bill per class ├ù term ├ù year.
  //   listFeeSchedule(year?, term?)      ΓÇö filter, or all if omitted
  //   getFeeScheduleRow(cls, term, year) ΓÇö one row
  //   upsertFeeSchedule(row)             ΓÇö insert or update one row
  //   deleteFeeSchedule(id)              ΓÇö remove one row
  // ================================================================
  TIS.listFeeSchedule = async function (year, termType) {
    try {
      const sb = await loadSdk();
      let q = sb.from('fee_schedule')
        .select('*')
        .order('year', { ascending: false })
        .order('term_type', { ascending: true })
        .order('class_name', { ascending: true });
      if (year)     q = q.eq('year', year);
      if (termType) q = q.eq('term_type', termType);
      const { data, error } = await q;
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.getFeeScheduleRow = async function (className, termType, year) {
    const key = String(className || '') + '|' + String(termType || '') + '|' + String(year || '');
    if (__schedCache[key] !== undefined) {
      return ok(__schedCache[key]);
    }
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('fee_schedule')
        .select('*')
        .eq('class_name', className)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (error) return fail(error.message);
      const row = data || null;
      __schedCache[key] = row;
      return ok(row);
    } catch (err) { return fail(err); }
  };

  TIS.upsertFeeSchedule = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = {
        class_name:        String(row.class_name || '').trim(),
        term_type:         String(row.term_type || '').trim(),
        year:              parseInt(row.year, 10),
        tuition:           Number(row.tuition || 0),
        other_bills_major: Number(row.other_bills_major || 0),
        other_bills_minor: Number(row.other_bills_minor || 0),
        books:             Number(row.books || 0),
        registration_fee:  Number(row.registration_fee  || 0),
        uniform:           Number(row.uniform           || 0),
        sportswear:        Number(row.sportswear        || 0),
        waist_coat:        Number(row.waist_coat        || 0),
        tie:               Number(row.tie               || 0),
        extra_lesson:      Number(row.extra_lesson      || 0),
        special_lesson:    Number(row.special_lesson    || 0),
        notes:             row.notes ? String(row.notes).slice(0, 500) : null,
        updated_at:        new Date().toISOString()
      };
      if (!payload.class_name || !payload.term_type || !payload.year) {
        return fail('class_name, term_type and year are required');
      }
      const { data, error } = await sb
        .from('fee_schedule')
        .upsert(payload, { onConflict: 'class_name,term_type,year' })
        .select()
        .single();
      if (error) return fail(error.message);
      delete __schedCache[String(payload.class_name) + '|' + String(payload.term_type) + '|' + String(payload.year)];
      return ok(data);
    } catch (err) { return fail(err); }
  };
  // ================================================================
  // [FEE_EXTRAS] ΓÇö the seven optional items on a class bill.
  // Reads the class's row from fee_schedule and returns just the
  // extras slice, ordered the way the office prints them.
  // Used by the prospect sheet and the report card fee block.
  // ================================================================
  // ================================================================
  // [FEE_EXTRAS] ΓÇö the seven optional items on a class bill.
  // Reads the class's row from fee_schedule and returns just the
  // extras slice, ordered the way the office prints them.
  // Used by the prospect sheet and the report card fee block.
  //
  // Column-to-key mapping is one-to-one, in print order:
  //   registration_fee ΓåÆ Registration Fee
  //   uniform          ΓåÆ Uniform
  //   sportswear       ΓåÆ Sportswear
  //   waist_coat       ΓåÆ Waist Coat
  //   tie              ΓåÆ Tie
  //   extra_lesson     ΓåÆ Extra Lesson (3:00 ΓÇô 4:30)
  //   special_lesson   ΓåÆ Special Lesson (4:30 ΓÇô 5:30)
  // ================================================================
  TIS.getFeeExtrasForClass = async function (className, termType, year) {
    try {
      const r = await TIS.getFeeScheduleRow(className, termType, year);
      if (!r.ok) return r;
      const row = r.data || {};
      const extras = [
        { item_key: 'registration_fee', item_label: 'Registration Fee',              default_amount: Number(row.registration_fee || 0), sort_order: 10, default_on: true },
        { item_key: 'uniform',          item_label: 'Uniform',                        default_amount: Number(row.uniform          || 0), sort_order: 20, default_on: true },
        { item_key: 'sportswear',       item_label: 'Sportswear',                     default_amount: Number(row.sportswear       || 0), sort_order: 30, default_on: true },
        { item_key: 'waist_coat',       item_label: 'Waist Coat',                     default_amount: Number(row.waist_coat       || 0), sort_order: 40, default_on: true },
        { item_key: 'tie',              item_label: 'Tie',                            default_amount: Number(row.tie              || 0), sort_order: 50, default_on: true },
        { item_key: 'extra_lesson',     item_label: 'Extra Lesson (3:00 ΓÇô 4:30)',     default_amount: Number(row.extra_lesson     || 0), sort_order: 60, default_on: true },
        { item_key: 'special_lesson',   item_label: 'Special Lesson (4:30 ΓÇô 5:30)',   default_amount: Number(row.special_lesson   || 0), sort_order: 70, default_on: true }
      ];
      return ok(extras);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [PROSPECT FEE PREVIEW] ΓÇö the class bill + extras for one
  // proposed class, term, year. Feeds the Add-Prospect preview
  // modal and the 80mm prospect sheet.
  //
  // The extras here come from the SAME fee_schedule row that the
  // Class Bill UI writes. One source of truth. No second table.
  // ================================================================
  TIS.getProspectiveFeePreview = async function (className, termType, year) {
    try {
      const sb = await loadSdk();
      const out = {
        class_name: className, term_type: termType, year: year,
        schedule_found: false,
        class_bill: { tuition: 0, other_bills_major: 0, other_bills_minor: 0, books: 0, total: 0 },
        extras: [], extras_total: 0, grand_total: 0
      };

      if (className && termType && year) {
        const sr = await sb.from('fee_schedule').select('*')
          .eq('class_name', className).eq('term_type', termType).eq('year', year)
          .maybeSingle();
        if (!sr.error && sr.data) {
          out.schedule_found = true;
          const t  = Number(sr.data.tuition           || 0);
          const om = Number(sr.data.other_bills_major || 0);
          const on = Number(sr.data.other_bills_minor || 0);
          const bk = Number(sr.data.books             || 0);
          out.class_bill = {
            tuition: t, other_bills_major: om, other_bills_minor: on, books: bk,
            total: t + om + on + bk
          };

          out.extras = [
            { item_key: 'registration_fee', item_label: 'Registration Fee',              default_amount: Number(sr.data.registration_fee || 0), sort_order: 10, default_on: true },
            { item_key: 'uniform',          item_label: 'Uniform',                        default_amount: Number(sr.data.uniform          || 0), sort_order: 20, default_on: true },
            { item_key: 'sportswear',       item_label: 'Sportswear',                     default_amount: Number(sr.data.sportswear       || 0), sort_order: 30, default_on: true },
            { item_key: 'waist_coat',       item_label: 'Waist Coat',                     default_amount: Number(sr.data.waist_coat       || 0), sort_order: 40, default_on: true },
            { item_key: 'tie',              item_label: 'Tie',                            default_amount: Number(sr.data.tie              || 0), sort_order: 50, default_on: true },
            { item_key: 'extra_lesson',     item_label: 'Extra Lesson (3:00 ΓÇô 4:30)',     default_amount: Number(sr.data.extra_lesson     || 0), sort_order: 60, default_on: true },
            { item_key: 'special_lesson',   item_label: 'Special Lesson (4:30 ΓÇô 5:30)',   default_amount: Number(sr.data.special_lesson   || 0), sort_order: 70, default_on: true }
          ];
          out.extras_total = out.extras.reduce(function (s, e) { return s + e.default_amount; }, 0);
        }
      }

      out.grand_total = out.class_bill.total + out.extras_total;
      return ok(out);
    } catch (err) { return fail(err); }
  };
  TIS.deleteFeeSchedule = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('fee_schedule').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [FEE_ADJUSTMENTS] ΓÇö per-learner additions and deductions.
  //   listFeeAdjustments(year?, term?)  ΓÇö filter, or all if omitted
  //   getFeeAdjustment(learnerId,term,year) ΓÇö one row
  //   listFeeAdjustmentsForLearners(ids, term, year) ΓÇö many rows
  //   upsertFeeAdjustment(row)          ΓÇö insert or update one row
  //   deleteFeeAdjustment(id)           ΓÇö remove one row
  // ================================================================
  TIS.listFeeAdjustments = async function (year, termType) {
    try {
      const sb = await loadSdk();
      let q = sb.from('fee_adjustments')
        .select('*')
        .order('year', { ascending: false })
        .order('term_type', { ascending: true });
      if (year)     q = q.eq('year', year);
      if (termType) q = q.eq('term_type', termType);
      const { data, error } = await q;
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.getFeeAdjustment = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('fee_adjustments')
        .select('*')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.listFeeAdjustmentsForLearners = async function (learnerIds, termType, year) {
    try {
      if (!learnerIds || learnerIds.length === 0) return ok([]);
      const sb = await loadSdk();
      const map = [];
      const CHUNK = 200;
      for (let i = 0; i < learnerIds.length; i += CHUNK) {
        const slice = learnerIds.slice(i, i + CHUNK);
        const { data, error } = await sb
          .from('fee_adjustments')
          .select('*')
          .eq('term_type', termType)
          .eq('year', year)
          .in('learner_id', slice);
        if (error) return fail(error.message);
        (data || []).forEach(function (r) { map.push(r); });
      }
      return ok(map);
    } catch (err) { return fail(err); }
  };

  TIS.upsertFeeAdjustment = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = {
        learner_id: parseInt(row.learner_id, 10),
        term_type:  String(row.term_type || '').trim(),
        year:       parseInt(row.year, 10),
        additions:  Number(row.additions || 0),
        deductions: Number(row.deductions || 0),
        reason:     row.reason ? String(row.reason).slice(0, 200) : null,
        notes:      row.notes  ? String(row.notes).slice(0, 500) : null,
        updated_at: new Date().toISOString()
      };
      if (!payload.learner_id || !payload.term_type || !payload.year) {
        return fail('learner_id, term_type and year are required');
      }
      const { data, error } = await sb
        .from('fee_adjustments')
        .upsert(payload, { onConflict: 'learner_id,term_type,year' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteFeeAdjustment = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('fee_adjustments').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err); }
  };
    // ================================================================
  // [FEE_LEARNER_OVERRIDES] ΓÇö per-learner removed lines.
  //   A row means "this line is removed for this learner in this
  //   term". Absence means "still charged at class-bill value".
  // ================================================================
  TIS.listLearnerOverrides = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('fee_learner_item_overrides')
        .select('item_key, note, created_at, updated_at')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  // List all part-payments for a learner/term, oldest first.
  TIS.listLearnerPayments = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_part_payments')
        .select('id, amount, paid_on, note, created_at')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .order('paid_on', { ascending: true })
        .order('id', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };

  // Custom labelled fee line items per learner/term.
  TIS.listCustomFees = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_custom_fees')
        .select('id, label, amount, created_at')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };

  TIS.addCustomFee = async function (learnerId, termType, year, label, amount) {
    try {
      const lbl = String(label || '').trim();
      const amt = Number(String(amount).replace(/[^0-9.\-]/g, '')) || 0;
      if (!lbl) return fail('Label is required.');
      if (amt <= 0) return fail('Amount must be greater than zero.');
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_custom_fees')
        .insert({
          learner_id: learnerId,
          term_type: termType,
          year: year,
          label: lbl.slice(0, 120),
          amount: amt
        })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };

  // ---- learner_additions (mirror of offline recalcTerm ledger) ----
  TIS.listLearnerAdditions = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_additions')
        .select('id, label, amount, created_at')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };

  TIS.addLearnerAddition = async function (learnerId, termType, year, label, amount) {
    try {
      const lbl = String(label || '').trim();
      const amt = Number(String(amount).replace(/[^0-9.\-]/g, '')) || 0;
      if (!lbl) return fail('Label is required.');
      if (amt <= 0) return fail('Amount must be greater than zero.');
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_additions')
        .insert({
          learner_id: learnerId,
          term_type: termType,
          year: year,
          label: lbl.slice(0, 120),
          amount: amt
        })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };

  TIS.deleteLearnerAddition = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('learner_additions').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };

  TIS.deleteCustomFee = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('learner_custom_fees').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };

  TIS.setLearnerItemOff = async function (learnerId, termType, year, itemKey, note) {
    try {
      const sb = await loadSdk();
      const payload = {
        learner_id: parseInt(learnerId, 10),
        term_type:  String(termType || '').trim(),
        year:       parseInt(year, 10),
        item_key:   String(itemKey || '').trim(),
        note:       note ? String(note).slice(0, 200) : null,
        updated_at: new Date().toISOString()
      };
      if (!payload.learner_id || !payload.term_type || !payload.year || !payload.item_key) {
        return fail('learner_id, term_type, year, item_key are required');
      }
      const { data, error } = await sb
        .from('fee_learner_item_overrides')
        .upsert(payload, { onConflict: 'learner_id,term_type,year,item_key' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteLearnerOverride = async function (learnerId, termType, year, itemKey) {
    try {
      const sb = await loadSdk();
      const { error } = await sb
        .from('fee_learner_item_overrides')
        .delete()
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .eq('item_key', itemKey);
      if (error) return fail(error.message);
      return ok({ deleted: true });
    } catch (err) { return fail(err); }
  };
    // Direct write to a learner_terms row. Used by the fee recompute
  // path after X / Restore.
  TIS.updateLearnerTermSnapshot = async function (learnerId, termType, year, patch) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('learner_terms')
        .update(patch)
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (error) return fail(error.message);
      return ok({ updated: true });
    } catch (err) { return fail(err); }
  }

  // Added 2026-11-02 ΓÇö statutory item X / restore support
  TIS.upsertFeeLearnerItemOverride = async function (row) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('fee_learner_item_overrides')
        .insert(row)
        .select()
        .maybeSingle();
      if (error) {
        // Duplicate (unique constraint violation) ΓÇö treat as success, row already exists
        if (error.code === '23505' || /duplicate|already exists/i.test(error.message || '')) {
          return ok({ already_exists: true });
        }
        return fail(error.message);
      }
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteFeeLearnerItemOverride = async function (learnerId, termType, year, itemKey) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('fee_learner_item_overrides')
        .delete()
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .eq('item_key', itemKey);
      if (error) return fail(error.message);
      return ok({ deleted: true });
    } catch (err) { return fail(err); }
  };
;

  // Upsert - INSERT if row missing, UPDATE if present.
  // Used by feeSaveBF (allows setting B/F on a learner without an existing row)
  // and prepareTermData (creates new-term rows during term advance).
  TIS.upsertLearnerTerm = async function (learnerId, termType, year, patch) {
    try {
      const sb = await loadSdk();
      const checkR = await sb.from('learner_terms')
        .select('learner_id')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (checkR.error) return fail(checkR.error.message);
      if (checkR.data) {
        const { error } = await sb.from('learner_terms')
          .update(patch || {})
          .eq('learner_id', learnerId)
          .eq('term_type', termType)
          .eq('year', year);
        if (error) return fail(error.message);
        return ok({ data: { updated: true }, mode: 'update' });
      }

      // INSERT path - supply all NOT NULL columns:
      // term_label (e.g. "2ND TERM 2026/2027"), class_name.
      let className = (patch && patch.class_name) || null;
      if (!className) {
        const lr = await sb.from('learners').select('class_name').eq('id', learnerId).maybeSingle();
        if (lr.error) return fail(lr.error.message);
        className = lr.data && lr.data.class_name;
        if (!className) return fail('learner has no class_name - cannot create term row');
      }

      const ordMap = { '1st': '1ST', '2nd': '2ND', '3rd': '3RD' };
      const ord = ordMap[String(termType).toLowerCase()] || (String(termType).toUpperCase() + '');
      const termLabel = (patch && patch.term_label) || (ord + ' TERM ' + year + '/' + (year + 1));

      const defaults = {
        learner_id: learnerId,
        term_type: termType,
        year: year,
        term_label: termLabel,
        class_name: className,
        balance_bf: '0',
        bill: '0',
        other_bill: '0',
        total_part_payment: '0',
        balance_cf: '0',
        tuition: '0',
        scholarship: '0',
        other_bills_major: '0',
        other_bills_minor: '0',
        books: '0',
        uniform: '0',
        sportswear: '0',
        waist_coat: '0',
        tie: '0',
        extra_lesson: '0',
        special_lesson: '0',
        additions: '0',
        registration_fee: '0',
        optional_items_enabled: '',
        founders_scholarship: 0,
        cleared: '',
        clearance: ''
      };

      const row = Object.assign(defaults, patch || {}, {
        updated_at: new Date().toISOString()
      });

      const { data, error } = await sb.from('learner_terms').insert(row).select();
      if (error) return fail(error.message);
      return ok({ data: (data && data[0]) || null, mode: 'insert' });
    } catch (err) { return fail(err); }
  };
  // ---- SYSTEM STATUS METHODS (added 2026-10-25) ----
  TIS.getRowCount = async function (tableName) {
    try {
      const sb = await loadSdk();
      const { count, error } = await sb.from(tableName).select('*', { count: 'exact', head: true });
      if (error) return fail(error.message);
      return ok({ count: count || 0 });
    } catch (err) { return fail(err); }
  };

  TIS.getNegativeBalances = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('learner_terms').select('learner_id, term_type, year, balance_cf');
      if (error) return fail(error.message);
      const neg = (data || []).filter(r => Number(String(r.balance_cf || '').replace(/[^0-9.\-]/g,'')) < 0);
      return ok({ count: neg.length, sample: neg.slice(0, 3) });
    } catch (err) { return fail(err); }
  };

  TIS.getMissingFeeSchedules = async function (termType, year) {
    try {
      const sb = await loadSdk();
      const { data: classes, error: ce } = await sb.from('classes').select('name');
      if (ce) return fail(ce.message);
      const { data: schedules, error: se } = await sb.from('fee_schedule').select('class_name').eq('term_type', termType).eq('year', year);
      if (se) return fail(se.message);
      const schedSet = {};
      (schedules || []).forEach(s => { schedSet[s.class_name] = true; });
      const missing = (classes || []).filter(c => !schedSet[c.name]).map(c => c.name);
      return ok({ count: missing.length, sample: missing.slice(0, 5) });
    } catch (err) { return fail(err); }
  };

  TIS.getDuplicatePins = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('learners').select('pin, id, name');
      if (error) return fail(error.message);
      const pinMap = {};
      (data || []).forEach(l => {
        if (!l.pin) return;
        if (!pinMap[l.pin]) pinMap[l.pin] = [];
        pinMap[l.pin].push(l);
      });
      const dupes = Object.keys(pinMap).filter(p => pinMap[p].length > 1).map(p => ({ pin: p, count: pinMap[p].length }));
      return ok({ count: dupes.length, sample: dupes.slice(0, 3) });
    } catch (err) { return fail(err); }
  };

  TIS.getOrphanLearnerTerms = async function () {
    try {
      const sb = await loadSdk();
      const { data: learners } = await sb.from('learners').select('id');
      const { data: terms, error } = await sb.from('learner_terms').select('learner_id');
      if (error) return fail(error.message);
      const idSet = {};
      (learners || []).forEach(l => { idSet[l.id] = true; });
      const orphans = (terms || []).filter(t => !idSet[t.learner_id]);
      return ok({ count: orphans.length, sample: orphans.slice(0, 3) });
    } catch (err) { return fail(err); }
  };
  TIS.revokeLearnerPaymentSlot = async function (learnerId, termType, year, slotNumber) {
    try {
      const sb = await loadSdk();
      const paymentId = parseInt(slotNumber, 10);
      if (!paymentId) return fail('Payment id is required');

      // 1. Delete the row from learner_part_payments
      const { error: delErr } = await sb
        .from('learner_part_payments')
        .delete()
        .eq('id', paymentId)
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (delErr) return fail(delErr.message);

      // 2. Ensure a term row exists
      let row = await (async () => {
        const r = await sb.from('learner_terms').select('*')
          .eq('learner_id', learnerId).eq('term_type', termType).eq('year', year)
          .maybeSingle();
        return r.data;
      })();
      if (!row) {
        row = await ensureLearnerTerm(learnerId, termType, year);
        if (!row) return fail('Could not auto-create fee record for this learner.');
      }

      const num = function (v) { return Number(String(v || '').replace(/[^0-9.\-]/g, '')) || 0; };

      // 3. Re-sum remaining payments
      const { data: pays, error: sumErr } = await sb
        .from('learner_part_payments')
        .select('amount')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (sumErr) return fail(sumErr.message);
      let newTotal = 0;
      (pays || []).forEach(function (p) { newTotal += num(p.amount); });

      // 4. Recompute balance_cf from the frozen snapshot (bill stays frozen)
      const frozenBill = num(row.bill) || (
        num(row.tuition) + num(row.other_bills_major) + num(row.other_bills_minor) + num(row.books)
        + num(row.uniform) + num(row.sportswear) + num(row.waist_coat) + num(row.tie)
        + num(row.extra_lesson) + num(row.special_lesson)
        + num(row.additions) - num(row.scholarship)
      );
      const newBalance = num(row.balance_bf) + frozenBill - newTotal;

      const patch = {
        total_part_payment: String(newTotal),
        balance_cf: String(newBalance),
        updated_at: new Date().toISOString()
      };

      if (newBalance <= 0 && newTotal > 0) {
        patch.cleared   = 'Yes';
        patch.clearance = row.clearance || new Date().toISOString().slice(0, 10);
      } else {
        patch.cleared   = null;
        patch.clearance = null;
      }

      const { error: updErr } = await sb.from('learner_terms')
        .update(patch)
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (updErr) return fail(updErr.message);

      return ok({ revoked: true, newTotal: newTotal, balance_cf: String(newBalance) });
    } catch (err) { return fail(err && err.message ? err.message : String(err)); }
  };
    // ================================================================
  // [FEE_ADVANCE] ΓÇö copy one term's class bills and per-learner
  // adjustments into another term. Used when a new term becomes
  // active and the office confirms the advance.
  //
  //   options = {
  //     fromTerm, fromYear,
  //     toTerm, toYear,
  //     include:         { tuition:true, uniform:false, ... },  // false ΓåÆ column omitted
  //     copyAdjustments: true | false,
  //     actor:           'Operator name'
  //   }
  //
  // Never overwrites existing rows in the target term. Reports
  // what it skipped.
  // ================================================================
  TIS.advanceTermFees = async function (options) {
    try {
      const opt = options || {};
      const fromTerm = String(opt.fromTerm || '').trim();
      const fromYear = parseInt(opt.fromYear, 10);
      const toTerm   = String(opt.toTerm   || '').trim();
      const toYear   = parseInt(opt.toYear, 10);
      const include  = opt.include || {};
      const copyAdj  = opt.copyAdjustments !== false;

      if (!fromTerm || !fromYear || !toTerm || !toYear) {
        return fail('fromTerm, fromYear, toTerm, toYear are required.');
      }
      if (fromTerm === toTerm && fromYear === toYear) {
        return fail('Source and target term are the same.');
      }

      const sb = await loadSdk();

      // The eleven columns that can be copied.
      const ALL_FIELDS = [
        'tuition','other_bills_major','other_bills_minor','books',
        'uniform','sportswear','waist_coat','tie',
        'extra_lesson','special_lesson'
      ];

      const copySchedule = opt.copySchedule !== false;
      let classesCopied = 0;
      const skipped = [];
      let srcRows = [];

      if (copySchedule) {
        // ---- 1. Read source class bills ----
        const srcR = await sb.from('fee_schedule').select('*')
          .eq('term_type', fromTerm).eq('year', fromYear);
        if (srcR.error) return fail(srcR.error.message);
        srcRows = srcR.data || [];

        // ---- 2. Read existing target rows (skip list) ----
        const tgtR = await sb.from('fee_schedule').select('class_name')
          .eq('term_type', toTerm).eq('year', toYear);
        if (tgtR.error) return fail(tgtR.error.message);
        const targetHas = {};
        (tgtR.data || []).forEach(function (r) { targetHas[r.class_name] = true; });

        // ---- 3. Build insert list ----
        const toInsert = [];
        srcRows.forEach(function (r) {
          if (targetHas[r.class_name]) { skipped.push(r.class_name); return; }
          const row = {
            class_name: r.class_name,
            term_type:  toTerm,
            year:       toYear
          };
          ALL_FIELDS.forEach(function (f) {
            if (include[f] === false) return;
            const v = r[f];
            if (v === null || v === undefined) return;
            row[f] = Number(v);
          });
          toInsert.push(row);
        });

        if (toInsert.length > 0) {
          const insR = await sb.from('fee_schedule').insert(toInsert).select();
          if (insR.error) return fail(insR.error.message);
          classesCopied = (insR.data || []).length;
        }
      } else {
        // Year-advance path: admin prepares new year's fee_schedule separately.
        const tgtCheck = await sb.from('fee_schedule').select('class_name')
          .eq('term_type', toTerm).eq('year', toYear);
        if (!tgtCheck.error && (tgtCheck.data || []).length === 0) {
          console.warn('[advanceTermFees] copySchedule=false, target ' + toTerm + ' ' + toYear + ' has 0 fee_schedule rows. Learners will show 0 tuition until admin sets up fees.');
        }
      }

      // ---- 4. Adjustments (optional) ----
      let adjustmentsCopied = 0;
      const adjustmentsSkipped = [];
      if (copyAdj) {
        const srcAdjR = await sb.from('fee_adjustments').select('*')
          .eq('term_type', fromTerm).eq('year', fromYear);
        if (srcAdjR.error) return fail(srcAdjR.error.message);
        const srcAdj = srcAdjR.data || [];

        const tgtAdjR = await sb.from('fee_adjustments').select('learner_id')
          .eq('term_type', toTerm).eq('year', toYear);
        if (tgtAdjR.error) return fail(tgtAdjR.error.message);
        const tgtHas = {};
        (tgtAdjR.data || []).forEach(function (r) { tgtHas[r.learner_id] = true; });

        const adjIns = [];
        srcAdj.forEach(function (a) {
          if (tgtHas[a.learner_id]) { adjustmentsSkipped.push(a.learner_id); return; }
          const adjInsertRow = {
            learner_id: a.learner_id,
            term_type:  toTerm,
            year:       toYear,
            additions:  Number(a.additions  || 0),
            deductions: Number(a.deductions || 0),
            reason:     a.reason  || null
          };
          adjIns.push(adjInsertRow);
        });

        if (adjIns.length > 0) {
          const aIns = await sb.from('fee_adjustments').insert(adjIns).select();
          if (aIns.error) return fail(aIns.error.message);
          adjustmentsCopied = (aIns.data || []).length;
        }
      }

      // ---- 5. Audit ----
      try {
        await TIS.logAudit({
          actor_name:  opt.actor || 'Operator',
          action:      'fees.advance',
          entity_type: 'fee_schedule',
          entity_id:   fromTerm + ' ' + fromYear + ' ΓåÆ ' + toTerm + ' ' + toYear,
          entity_name: 'Fee advance',
          before:      { fromTerm: fromTerm, fromYear: fromYear, classes: srcRows.length },
          after:       {
            toTerm: toTerm, toYear: toYear,
            classesCopied: classesCopied, classesSkipped: skipped.length,
            adjustmentsCopied: adjustmentsCopied,
            adjustmentsSkipped: adjustmentsSkipped.length
          },
          notes: 'Advance ' + fromTerm + ' ' + fromYear + ' ΓåÆ ' + toTerm + ' ' + toYear
        });
      } catch (e) { /* audit failure must not block */ }

      for (const k in __schedCache) delete __schedCache[k];
      return ok({
        classesCopied:      classesCopied,
        classesSkipped:     skipped,
        adjustmentsCopied:  adjustmentsCopied,
        adjustmentsSkipped: adjustmentsSkipped
      });
    } catch (err) { return fail(err); }
  };
  // ================================================================
  // [AUDIT LOG] ΓÇö record every operator write, with before/after
  //   snapshots so changes can be reviewed and (if safe) reversed.
  //   Best-effort: never blocks the underlying operation.
  // ================================================================
  TIS.logAudit = async function (entry) {
    try {
      const sb = await loadSdk();

      let actor_id = entry.actor_id || null;
      let actor_name = entry.actor_name || '';
      let actor_role = entry.actor_role || '';

      if (!actor_id) {
        try {
          const { data } = await sb.auth.getUser();
          if (data && data.user) actor_id = data.user.id;
        } catch (_) {}
      }

      let term_type = entry.term_type || null;
      let year      = entry.year || null;
      if (!term_type || !year) {
        try {
          const t = await TIS.getActiveTerm();
          if (t && t.ok && t.data) {
            term_type = term_type || t.data.term_type;
            year      = year      || t.data.year;
          }
        } catch (_) {}
      }

      const payload = {
        actor_id:    actor_id,
        actor_name:  String(actor_name || ''),
        actor_role:  String(actor_role || ''),
        action:      String(entry.action || '').trim(),
        entity_type: String(entry.entity_type || '').trim(),
        entity_id:   entry.entity_id != null ? String(entry.entity_id) : null,
        entity_name: String(entry.entity_name || '').slice(0, 200),
        before:      entry.before || null,
        after:       entry.after  || null,
        notes:       entry.notes ? String(entry.notes).slice(0, 500) : null,
        term_type:   term_type,
        year:        year
      };

      if (!payload.action || !payload.entity_type) {
        return ok({ skipped: true, reason: 'action and entity_type required' });
      }

      const r = await sb.from('audit_log').insert(payload).select().single();
      if (r.error) return ok({ skipped: true, reason: r.error.message });
      return ok({ logged: true, id: r.data.id });
    } catch (err) {
      return ok({ skipped: true, reason: String(err) });
    }
  };
  // ================================================================
  // [LEARNER_TERMS]
  // ================================================================
  TIS.getLearnerTerms = async function (learnerId) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_terms').select('*')
        .eq('learner_id', learnerId)
        .order('year', { ascending: false });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.getLearnerTermForActive = async function (learnerId) {
    try {
      const active = await TIS.getActiveTerm();
      if (!active.ok || !active.data) return fail('No active term set.');
      const t = active.data;
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_terms').select('*')
        .eq('learner_id', learnerId)
        .eq('term_type', t.term_type)
        .eq('year', t.year)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok({ row: data || null, term: t });
    } catch (err) { return fail(err); }
  };

  TIS.getLearnerTermFor = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_terms').select('*')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };
  // Returns { [learnerId]: totalAttendanceCount } for the given learner IDs,
  // summed across every term in the SAME academic year that comes BEFORE
  // the given exclude term. Used to compute "Brought Forward" for the
  // Learner Attendance register.
  //
  //   term_type ordering:  1st ΓåÆ 2nd ΓåÆ 3rd
  //   mark values:         'O O' = 0  |  '\' = 1  |  '/' = 1  |  '\ /' = 2
  //
  // Params:
  //   learnerIds        ΓÇö array of learner UUIDs (or numeric ids) present in
  //                       the register you are viewing.
  //   academicYearStart ΓÇö the integer year of the CURRENT term
  //                       (e.g. 2026 for 1ST TERM 2026/2027).
  //   excludeTermType   ΓÇö '1st' | '2nd' | '3rd' ΓÇö the current term. Terms
  //                       before this one (within the same year) are summed.
  TIS.getAttendanceTotalsInAcademicYear = async function (learnerIds, academicYearStart, excludeTermType) {
    try {
      if (!learnerIds || learnerIds.length === 0) return ok({});
      const sb = await loadSdk();

      // Determine which term_types count as "before" the current term.
      const ORDER = { '1st': 1, '2nd': 2, '3rd': 3 };
      const curRank = ORDER[excludeTermType] || 0;
      const priorTermTypes = Object.keys(ORDER).filter(function (t) {
        return ORDER[t] < curRank;
      });
      if (priorTermTypes.length === 0) return ok({});   // 1st term ΓåÆ no B/F

      // Fetch attendance rows for this academic year's prior terms.
      const { data, error } = await sb
        .from('attendance_learner')
        .select('learner_id, mark')
        .eq('year', academicYearStart)
        .in('term_type', priorTermTypes)
        .in('learner_id', learnerIds);
      if (error) return fail(error.message);

      const totals = {};
      (data || []).forEach(function (row) {
        const id = row.learner_id;
        if (totals[id] === undefined) totals[id] = 0;
        const m = row.mark;
        if (m === '\\')        totals[id] += 1;
        else if (m === '/')    totals[id] += 1;
        else if (m === '\\ /') totals[id] += 2;
        // 'O O' ΓåÆ 0
      });
      return ok(totals);
    } catch (err) { return fail(err); }
  };
  // ================================================================
  // Records a part payment against a learner's term row.
  //
  //   netBillsForSnapshot ΓÇö optional. The true net class bill for the
  //     term, computed live from the fee picture. On the FIRST payment
  //     for this term, this value is stored in the learner_terms row
  //     so that every later read (locked snapshot) sees the correct
  //     bill and C/F. If omitted, the function falls back to whatever
  //     is already stored, or zero.
  // ================================================================
  TIS.recordPartPayment = async function (learnerId, termType, year, amount, dateISO, mode, netBillsForSnapshot) {
    try {
      const sb = await loadSdk();
      const payAmount = Number(String(amount).replace(/[^0-9.\-]/g, '')) || 0;
      if (payAmount <= 0) return fail('Amount must be greater than zero.');
      const payDate = dateISO || new Date().toISOString().slice(0, 10);

      // ---- 0. Ensure a term row exists ----
      let row = await (async () => {
        const r = await sb.from('learner_terms').select('*')
          .eq('learner_id', learnerId).eq('term_type', termType).eq('year', year)
          .maybeSingle();
        return r.data;
      })();
      if (!row) {
        row = await ensureLearnerTerm(learnerId, termType, year);
        if (!row) return fail('Could not auto-create fee record for this learner.');
      }

      const num = function (v) { return Number(String(v || '').replace(/[^0-9.\-]/g, '')) || 0; };

      // ---- 1. INSERT the payment row ----
      const { data: inserted, error: insErr } = await sb
        .from('learner_part_payments')
        .insert({
          learner_id: learnerId,
          term_type: termType,
          year: year,
          amount: payAmount,
          paid_on: payDate,
          note: mode || null
        })
        .select()
        .single();
      if (insErr) return fail(insErr.message);
      const paymentId = inserted ? inserted.id : null;

      // ---- 2. Re-sum all payments for this term ----
      const { data: pays, error: sumErr } = await sb
        .from('learner_part_payments')
        .select('amount')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (sumErr) return fail(sumErr.message);
      let newTotal = 0;
      (pays || []).forEach(function (p) { newTotal += num(p.amount); });

      const patch = { total_part_payment: String(newTotal) };

      // ------------------------------------------------------------------
      // First payment: freeze the picture.
      // ------------------------------------------------------------------
      const wasUnlocked = (num(row.total_part_payment) === 0);

      if (wasUnlocked) {
        const fromCaller = num(netBillsForSnapshot);
        let frozenBill = 0;

        if (fromCaller > 0) {
          frozenBill = fromCaller;
        } else {
          // Caller did not pass a bill ΓÇö rebuild from the live class bill
          // and adjustments, minus per-learner overrides.
          try {
            const learnerR = await TIS.getLearner(learnerId);
            const learner = (learnerR && learnerR.ok) ? learnerR.data : null;
            const cls = learner ? learner.class_name : null;

            const sR = cls ? await TIS.getFeeScheduleRow(cls, termType, year) : null;
            const sched = (sR && sR.ok) ? sR.data : null;

            const aR = await TIS.getFeeAdjustment(learnerId, termType, year);
            const adj = (aR && aR.ok) ? aR.data : null;

            const oR = await TIS.listLearnerOverrides(learnerId, termType, year);
            const overrides = (oR && oR.ok) ? (oR.data || []) : [];
            const offSet = {};
            overrides.forEach(function (o) { offSet[o.item_key] = true; });

            const pick = function (key) {
              if (offSet[key]) return 0;
              if (sched && sched[key] !== undefined && sched[key] !== null && sched[key] !== '') {
                return num(sched[key]);
              }
              return 0;
            };

            const t   = pick('tuition');
            const om  = pick('other_bills_major');
            const on  = pick('other_bills_minor');
            const bk  = pick('books');
            const uni = pick('uniform');
            const sw  = pick('sportswear');
            const wc  = pick('waist_coat');
            const ti  = pick('tie');
            const el  = pick('extra_lesson');
            const sl  = pick('special_lesson');
            const add = adj ? num(adj.additions)  : 0;
            const ded = adj ? num(adj.deductions) : 0;

            frozenBill = t + om + on + bk + uni + sw + wc + ti + el + sl + add - ded;
            patch.tuition           = String(t);
            patch.other_bills_major = String(om);
            patch.other_bills_minor = String(on);
            patch.books             = String(bk);
            patch.uniform           = String(uni);
            patch.sportswear        = String(sw);
            patch.waist_coat        = String(wc);
            patch.tie               = String(ti);
            patch.extra_lesson      = String(el);
            patch.special_lesson    = String(sl);
            patch.additions         = String(add);
            patch.scholarship       = String(ded);
          } catch (e) {
            frozenBill = num(row.bill);
          }
        }

        patch.bill       = String(frozenBill);
        patch.other_bill = '0';

        const newBalance = num(row.balance_bf) + frozenBill - newTotal;
        patch.balance_cf = String(newBalance);

        if (newBalance <= 0) {
          patch.cleared   = 'Yes';
          patch.clearance = payDate;
        }
      } else {
        // ------------------------------------------------------------------
        // Later payments: the snapshot is frozen. Only recompute the C/F.
        // ------------------------------------------------------------------
        let frozenBill = num(row.bill);
        if (frozenBill === 0) {
          frozenBill =
            num(row.tuition) + num(row.other_bills_major) + num(row.other_bills_minor) + num(row.books)
            + num(row.uniform) + num(row.sportswear) + num(row.waist_coat) + num(row.tie)
            + num(row.extra_lesson) + num(row.special_lesson)
            + num(row.additions) - num(row.scholarship);
        }
        const newBalance = num(row.balance_bf) + frozenBill - newTotal;
        patch.balance_cf = String(newBalance);

        if (newBalance <= 0) {
          patch.cleared   = 'Yes';
          patch.clearance = payDate;
        }
      }

      patch.updated_at = new Date().toISOString();

      const { error: updErr } = await sb.from('learner_terms')
        .update(patch)
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (updErr) return fail(updErr.message);

      return ok({ id: paymentId, total: newTotal, balance_cf: patch.balance_cf });
    } catch (err) {
      return fail(err && err.message ? err.message : String(err));
    }
  };

  // ================================================================
  // [ATTENDANCE_LEARNER]
  // ================================================================
  TIS.getAttendanceRegister = async function (className, termType, year, includeInactive) {
    try {
      const sb = await loadSdk();

      // ---- 1. Learners in this class, active only ----
      const learnerQ = await sb
        .from('learners')
        .select('id, pin, name, gender, date_of_birth, photo_url, class_name, date_of_withdrawal, class_at_withdrawal, exit_reason')
        .eq('class_name', className)
        .order('name', { ascending: true });
      if (learnerQ.error) return fail(learnerQ.error.message);
           const __allLearners = learnerQ.data || [];
      const learners = includeInactive ? __allLearners : __allLearners.filter(function (l) {
        const w = (l.date_of_withdrawal  || '').toString().trim();
        const k = (l.class_at_withdrawal || '').toString().trim();
        const r = (l.exit_reason         || '').toString().trim();
        return !((w && w !== 'N/A') || (k && k !== 'N/A') || (r && r !== 'N/A'));
      });
      // ---- 2. The term row (for start/end dates and label) ----
      const termQ = await sb
        .from('terms')
        .select('*')
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (termQ.error) return fail(termQ.error.message);
      const term = termQ.data;

      // ---- 3. Attendance rows for THIS term/year, scoped to these learners ----
      // Fetching by learner_id list (rather than every row for the term)
      // avoids Supabase's 1000-row default cap and guarantees the map is
      // built only from rows we will actually render.
      const learnerIds = learners.map(function (l) { return l.id; });
      let attRows = [];
      if (learnerIds.length > 0) {
        const CHUNK = 500;
        for (let i = 0; i < learnerIds.length; i += CHUNK) {
          const slice = learnerIds.slice(i, i + CHUNK);
          const attQ = await sb
            .from('attendance_learner')
            .select('learner_id, attendance_date, mark, term_type, year')
            .eq('term_type', termType)
            .eq('year', year)
            .in('learner_id', slice);
          if (attQ.error) return fail(attQ.error.message);
          (attQ.data || []).forEach(function (r) { attRows.push(r); });
        }
      }

      // ---- 4. Holiday map (unchanged) ----
      const holQ = await sb
        .from('academic_calendar')
        .select('event_date, event_type, is_holiday, holiday_name, description')
        .eq('term_type', termType)
        .eq('academic_year', term ? (term.year + '/' + (term.year + 1)) : '')
        .order('event_date', { ascending: true });
      const holidayMap = {};
      if (!holQ.error && holQ.data) {
        holQ.data.forEach(function (h) {
          if (h.is_holiday || h.event_type === 'Holiday') {
            holidayMap[h.event_date] = h.holiday_name || h.description || 'Holiday';
          }
        });
      }

      // ---- 5. Build the per-date map ----
      const marksByDate = {};
      attRows.forEach(function (r) {
        const date = String(r.attendance_date || '').trim();
        const lid  = String(r.learner_id);
        if (!date || !lid) return;
        if (!marksByDate[date]) marksByDate[date] = {};
        marksByDate[date][lid] = r.mark;
      });

      // ---- 6. Local date helper ΓÇö no UTC shift ----
      function localISO(d) {
        return d.getFullYear() + '-' +
               String(d.getMonth() + 1).padStart(2, '0') + '-' +
               String(d.getDate()).padStart(2, '0');
      }

      const today    = localISO(new Date());
      const startISO = term ? term.start_date : null;
      const endISO   = term ? term.end_date   : null;

      // ---- 7. Build the weeks structure ----
      const weeks = [];
      if (startISO && endISO) {
        const sP = String(startISO).split('-');
        let cursor = new Date(Number(sP[0]), Number(sP[1]) - 1, Number(sP[2]));
        const dow = cursor.getDay();
        const offsetToMonday = (dow === 0 ? -6 : 1 - dow);
        cursor.setDate(cursor.getDate() + offsetToMonday);

        const eP = String(endISO).split('-');
        const end = new Date(Number(eP[0]), Number(eP[1]) - 1, Number(eP[2]));

        let weekNumber = 1;
        while (cursor <= end && weekNumber <= 20) {
          const days = [];
          for (let d = 0; d < 5; d++) {
            const day = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + d);
            const iso = localISO(day);
            const dayName = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][day.getDay()];
            const isHoliday = !!holidayMap[iso];
            const marksForLearner = marksByDate[iso] || {};
            const isFuture = iso > today;
            days.push({
              date: iso,
              dayName: dayName,
              isHoliday: isHoliday,
              holidayName: holidayMap[iso] || '',
              isFuture: isFuture,
              marksByLearner: marksForLearner
            });
          }
          weeks.push({ weekNumber: weekNumber, weekEnding: days[4].date, days: days });
          cursor.setDate(cursor.getDate() + 7);
          weekNumber++;
        }
      }

      learners.forEach(function (l) {
        l.age = computeAge_(l.date_of_birth);
      });

      return ok({
        className: className,
        termType: termType,
        year: year,
        termLabel: term ? term.label : '',
        termStart: startISO,
        termEnd: endISO,
        learners: learners,
        weeks: weeks,
        attendance_rows: attRows
      });
    } catch (err) { return fail(err); }
  };
  function computeAge_(dobStr) {
    if (!dobStr) return '';
    const s = String(dobStr).trim();
    let d = null;
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    else d = new Date(s);
    if (!d || isNaN(d.getTime())) return '';
    const today = new Date();
    let age = today.getFullYear() - d.getFullYear();
    const mm = today.getMonth() - d.getMonth();
    if (mm < 0 || (mm === 0 && today.getDate() < d.getDate())) age--;
    return age;
  }

  TIS.saveAttendanceMarks = async function (termType, year, marks, markedBy) {
    try {
      if (!marks || marks.length === 0) return ok({ applied: 0, deleted: 0 });
      const sb = await loadSdk();

      const toUpsert = [];
      const toDelete = [];
      marks.forEach(function (m) {
        if (!m.mark) toDelete.push(m);
        else toUpsert.push(m);
      });

      let applied = 0, deleted = 0;
      const CHUNK = 200;

      for (let i = 0; i < toDelete.length; i += CHUNK) {
        const slice = toDelete.slice(i, i + CHUNK);
        for (const d of slice) {
          await sb.from('attendance_learner')
            .delete()
            .eq('learner_id', d.learnerId)
            .eq('attendance_date', d.date);
        }
        deleted += slice.length;
      }

      for (let i = 0; i < toUpsert.length; i += CHUNK) {
        const slice = toUpsert.slice(i, i + CHUNK);
        const rows = slice.map(function (m) {
          return {
            learner_id:      m.learnerId,
            term_type:       termType,
            year:            year,
            attendance_date: m.date,
            mark:            m.mark,
            marked_by:       markedBy || '',
            marked_at:       new Date().toISOString()
          };
        });
        const r = await sb.from('attendance_learner')
          .upsert(rows, { onConflict: 'learner_id,attendance_date' });
        if (r.error) return fail(r.error.message);
        applied += rows.length;
      }
      return ok({ applied: applied, deleted: deleted });
    } catch (err) { return fail(err); }
  };

  TIS.shiftHoliday = async function (oldDate, newDate, holidayName) {
    try {
      const sb = await loadSdk();
      const { data: existing } = await sb
        .from('academic_calendar')
        .select('id')
        .eq('event_date', oldDate)
        .eq('is_holiday', true)
        .maybeSingle();
      if (existing && existing.id) {
        const { error } = await sb.from('academic_calendar')
          .update({ event_date: newDate, description: 'MOVED from ' + oldDate })
          .eq('id', existing.id);
        if (error) return fail(error.message);
      } else {
        const { error } = await sb.from('academic_calendar').insert({
          event_date: newDate,
          event_type: 'Holiday',
          is_holiday: true,
          holiday_name: holidayName || 'Holiday',
          description: 'MOVED from ' + oldDate
        });
        if (error) return fail(error.message);
      }
      return ok({ oldDate: oldDate, newDate: newDate });
    } catch (err) { return fail(err); }
  };
  TIS.moveHoliday = async function (fromDate, toDate, holidayName) {
    try {
      const sb = await loadSdk();

      // 1. Look up the holiday row currently on `fromDate`.
      const { data: existing, error: lookErr } = await sb
        .from('academic_calendar')
        .select('*')
        .eq('event_date', fromDate)
        .maybeSingle();
      if (lookErr) return fail(lookErr.message);

      // 2. If we found one, move it (delete the old, insert the new).
      //    This is simpler and safer than trying to update in place,
      //    because the table may have a unique constraint on event_date.
      if (existing) {
        const { error: delErr } = await sb
          .from('academic_calendar')
          .delete()
          .eq('id', existing.id);
        if (delErr) return fail(delErr.message);
      }

      // 3. Insert the moved holiday on the new date.
      const { data: inserted, error: insErr } = await sb
        .from('academic_calendar')
        .insert({
          event_date:    toDate,
          event_type:    'Holiday',
          is_holiday:    true,
          holiday_name:  holidayName || (existing && existing.holiday_name) || 'Holiday',
          description:   'MOVED from ' + fromDate,
          term_type:     existing ? existing.term_type : null,
          academic_year: existing ? existing.academic_year : null
        })
        .select()
        .single();
      if (insErr) return fail(insErr.message);

      return ok({ from: fromDate, to: toDate, holiday: inserted });
    } catch (err) { return fail(err); }
  };
  TIS.markWeekForLearners = async function (termType, year, learnerIds, dates, mark, markedBy) {
    const marks = [];
    learnerIds.forEach(function (id) {
      dates.forEach(function (d) { marks.push({ learnerId: id, date: d, mark: mark }); });
    });
    return TIS.saveAttendanceMarks(termType, year, marks, markedBy);
  };
  
  // ================================================================
  // [STAFF]
  // ================================================================
  TIS.listStaff = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff')
        .select('*')
        .order('full_name', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.getStaff = async function (id) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.createStaff = async function (row) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff')
        .insert(row)
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.updateStaff = async function (id, patch) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff')
        .update(Object.assign({}, patch, { updated_at: new Date().toISOString() }))
        .eq('id', id)
        .select();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteStaff = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('staff').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({});
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [STORAGE] ΓÇö public bucket "TISAssets"
  //   Folder layout:
  //     TISAssets/                          shared brand assets
  //     TISAssets/learners/<PIN>.png        one file per learner
  //     TISAssets/staff/<STAFFID>.png       one file per staff
  //   upsert:true means a re-upload replaces the existing file,
  //   so photo changes never leave orphans behind.
  // ================================================================
  TIS.uploadAsset = async function (folder, filename, file) {
    try {
      if (!file) return fail('No file provided.');
      const safeFolder   = String(folder   || '').trim().replace(/^\/+|\/+$/g, '');
      const safeFilename = String(filename || '').trim().replace(/^\/+|\/+$/g, '');
      if (!safeFolder || !safeFilename) return fail('Folder and filename are required.');
      const path = safeFolder + '/' + safeFilename;

      const sb = await loadSdk();
      const contentType = file.type || 'image/png';
      const { error: upErr } = await sb.storage
        .from('TISAssets')
        .upload(path, file, { upsert: true, contentType: contentType });
      if (upErr) return fail(upErr.message);

      const { data } = sb.storage.from('TISAssets').getPublicUrl(path);
      if (!data || !data.publicUrl) return fail('Upload succeeded but no public URL was returned.');
      return ok({ url: data.publicUrl, path: path });
    } catch (err) { return fail(err); }
  };

  TIS.deleteAsset = async function (folder, filename) {
    try {
      const safeFolder   = String(folder   || '').trim().replace(/^\/+|\/+$/g, '');
      const safeFilename = String(filename || '').trim().replace(/^\/+|\/+$/g, '');
      if (!safeFolder || !safeFilename) return fail('Folder and filename are required.');
      const path = safeFolder + '/' + safeFilename;

      const sb = await loadSdk();
      const { error } = await sb.storage.from('TISAssets').remove([path]);
      if (error) return fail(error.message);
      return ok({ path: path });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [STAFF_ATTENDANCE]
  // ================================================================
  TIS.listStaffAttendanceToday = async function (dateISO) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('attendance_staff')
        .select('*')
        .eq('attendance_date', dateISO);
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.upsertStaffAttendance = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = Object.assign({}, row, { updated_at: new Date().toISOString() });
      const { data, error } = await sb
        .from('attendance_staff')
        .upsert(payload, { onConflict: 'staff_id,attendance_date' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.listStaffAttendanceRange = async function (fromISO, toISO) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('attendance_staff')
        .select('*')
        .gte('attendance_date', fromISO)
        .lte('attendance_date', toISO)
        .order('attendance_date', { ascending: false });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.listStaffMovementsToday = async function (dateISO) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff_movements')
        .select('*')
        .eq('movement_date', dateISO)
        .order('time_out', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.createStaffMovement = async function (row) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff_movements')
        .insert(row)
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.updateStaffMovement = async function (id, patch) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff_movements')
        .update(Object.assign({}, patch, { updated_at: new Date().toISOString() }))
        .eq('id', id)
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [STAFF_ATTENDANCE_DAILY] ΓÇö new module for the redesigned
  // Staff Attendance tab. One method per action.
  // ================================================================

  TIS.listStaffAttendanceForDay = async function (dateISO) {
    try {
      const sb = await loadSdk();

      const [staffR, attR] = await Promise.all([
        sb.from('staff')
          .select('id, staff_id, full_name, surname, first_name, middle_name, department, resume_time, late_cutoff, status')
          .order('full_name', { ascending: true }),
        sb.from('attendance_staff')
          .select('*')
          .eq('attendance_date', dateISO)
      ]);

      if (staffR.error) return fail(staffR.error.message);
      if (attR.error)   return fail(attR.error.message);

      const attMap = {};
      (attR.data || []).forEach(function (r) { attMap[r.staff_id] = r; });

      const active = (staffR.data || []).filter(function (s) {
        return (s.status || 'Active') === 'Active';
      });

      const rows = active.map(function (s) {
        const a = attMap[s.id] || {};
        const fullName = s.full_name
          || [s.surname, s.first_name, s.middle_name].filter(Boolean).join(' ');
        return {
          staff_id:    s.id,
          staff_no:    s.staff_id || '',
          name:        fullName,
          department:  s.department || '',
          resume_time: s.resume_time || '',
          late_cutoff: s.late_cutoff || '',
          clock_in:    a.clock_in  || null,
          clock_out:   a.clock_out || null,
          status:      a.status    || null,
          note:        a.note      || null,
          row_id:      a.id        || null
        };
      });

      return ok({ date: dateISO, staff: rows });
    } catch (err) { return fail(err); }
  };

  TIS.listStaffAttendanceForMonth = async function (year, month) {
    try {
      const sb = await loadSdk();

      const firstISO = year + '-' + String(month).padStart(2, '0') + '-01';
      const lastDate = new Date(year, month, 0);
      const lastISO  = year + '-' + String(month).padStart(2, '0') + '-' + String(lastDate.getDate()).padStart(2, '0');

      const [staffR, attR] = await Promise.all([
        sb.from('staff')
          .select('id, staff_id, full_name, surname, first_name, middle_name, department, resume_time, late_cutoff, status')
          .order('full_name', { ascending: true }),
        sb.from('attendance_staff')
          .select('*')
          .gte('attendance_date', firstISO)
          .lte('attendance_date', lastISO)
      ]);

      if (staffR.error) return fail(staffR.error.message);
      if (attR.error)   return fail(attR.error.message);

      const activeStaff = (staffR.data || []).filter(function (s) {
        return (s.status || 'Active') === 'Active';
      });

      const byDate = {};
      (attR.data || []).forEach(function (r) {
        if (!byDate[r.attendance_date]) byDate[r.attendance_date] = [];
        byDate[r.attendance_date].push(r);
      });

      const todayISO_ = new Date().toISOString().slice(0, 10);
      const days = [];
      for (let d = 1; d <= lastDate.getDate(); d++) {
        const iso = year + '-' + String(month).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        const atts = byDate[iso] || [];
        const attMap = {};
        atts.forEach(function (a) { attMap[a.staff_id] = a; });

        const rows = activeStaff.map(function (s) {
          const a = attMap[s.id] || {};
          const fullName = s.full_name
            || [s.surname, s.first_name, s.middle_name].filter(Boolean).join(' ');
          return {
            staff_id:    s.id,
            staff_no:    s.staff_id || '',
            name:        fullName,
            department:  s.department || '',
            resume_time: s.resume_time || '',
            late_cutoff: s.late_cutoff || '',
            clock_in:    a.clock_in  || null,
            clock_out:   a.clock_out || null,
            status:      a.status    || null,
            note:        a.note      || null,
            row_id:      a.id        || null
          };
        });

        rows.sort(function (a, b) {
          const ai = a.clock_in || '99:99';
          const bi = b.clock_in || '99:99';
          if (ai !== bi) return ai < bi ? -1 : 1;
          return (a.name || '').localeCompare(b.name || '');
        });

        days.push({
          date:        iso,
          arrived:     iso <= todayISO_,
          hasAnyMarks: atts.length > 0,
          staff:       rows
        });
      }

      return ok({ year: year, month: month, days: days });
    } catch (err) { return fail(err); }
  };

  TIS.listStaffMovementsForMonth = async function (year, month) {
    try {
      const sb = await loadSdk();

      const firstISO = year + '-' + String(month).padStart(2, '0') + '-01';
      const lastDate = new Date(year, month, 0);
      const lastISO  = year + '-' + String(month).padStart(2, '0') + '-' + String(lastDate.getDate()).padStart(2, '0');

      const [staffR, mvR] = await Promise.all([
        sb.from('staff').select('id, staff_id, full_name, surname, first_name, middle_name, department'),
        sb.from('staff_movements').select('*')
          .gte('movement_date', firstISO)
          .lte('movement_date', lastISO)
      ]);

      if (staffR.error) return fail(staffR.error.message);
      if (mvR.error)    return fail(mvR.error.message);

      const staffMap = {};
      (staffR.data || []).forEach(function (s) {
        const fullName = s.full_name
          || [s.surname, s.first_name, s.middle_name].filter(Boolean).join(' ');
        staffMap[s.id] = {
          staff_id: s.id,
          staff_no: s.staff_id || '',
          name:     fullName,
          department: s.department || ''
        };
      });

      const byDate = {};
      (mvR.data || []).forEach(function (m) {
        if (!byDate[m.movement_date]) byDate[m.movement_date] = [];
        byDate[m.movement_date].push(m);
      });

      const days = [];
      for (let d = 1; d <= lastDate.getDate(); d++) {
        const iso = year + '-' + String(month).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        const movements = (byDate[iso] || []).map(function (m) {
          const s = staffMap[m.staff_id] || {};
          return {
            id:          m.id,
            staff_id:    m.staff_id,
            staff_no:    s.staff_no || '',
            name:        s.name || '',
            department:  s.department || '',
            time_out:    m.time_out || null,
            time_in:     m.time_in  || null,
            reason:      m.reason      || null,
            destination: m.destination || null,
            purpose:     m.purpose     || null
          };
        }).sort(function (a, b) {
          const at = a.time_out || '99:99';
          const bt = b.time_out || '99:99';
          if (at !== bt) return at < bt ? -1 : 1;
          return (a.name || '').localeCompare(b.name || '');
        });

        days.push({ date: iso, movements: movements });
      }

      return ok({ year: year, month: month, days: days });
    } catch (err) { return fail(err); }
  };

  TIS.upsertStaffAttendance = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = Object.assign({}, row, { updated_at: new Date().toISOString() });
      const { data, error } = await sb
        .from('attendance_staff')
        .upsert(payload, { onConflict: 'staff_id,attendance_date' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.closeStaffMovement = async function (id, timeIn) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff_movements')
        .update({ time_in: timeIn, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.createStaffMovement = async function (row) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff_movements')
        .insert(row)
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.archiveStaffMonth = async function (year, month) {
    try {
      const sb = await loadSdk();
      const firstISO = year + '-' + String(month).padStart(2, '0') + '-01';
      const lastDate = new Date(year, month, 0);
      const lastISO  = year + '-' + String(month).padStart(2, '0') + '-' + String(lastDate.getDate()).padStart(2, '0');

      const staffR = await sb.from('staff').select('id, staff_id, full_name, surname, first_name, middle_name');
      if (staffR.error) return fail(staffR.error.message);
      const staffMap = {};
      (staffR.data || []).forEach(function (s) {
        const fullName = s.full_name
          || [s.surname, s.first_name, s.middle_name].filter(Boolean).join(' ');
        staffMap[s.id] = { staff_no: s.staff_id || '', staff_name: fullName };
      });

      const attR = await sb.from('attendance_staff').select('*')
        .gte('attendance_date', firstISO)
        .lte('attendance_date', lastISO);
      if (attR.error) return fail(attR.error.message);

      const attRows = (attR.data || []).map(function (a) {
        const s = staffMap[a.staff_id] || {};
        return {
          staff_id:        a.staff_id,
          staff_no:        s.staff_no,
          staff_name:      s.staff_name,
          attendance_date: a.attendance_date,
          clock_in:        a.clock_in,
          clock_out:       a.clock_out,
          status:          a.status,
          remark:          a.note,
          archive_year:    year,
          archive_month:   month
        };
      });
      if (attRows.length > 0) {
        const insA = await sb.from('staff_attendance_archive').insert(attRows);
        if (insA.error) return fail(insA.error.message);
      }

      const mvR = await sb.from('staff_movements').select('*')
        .gte('movement_date', firstISO)
        .lte('movement_date', lastISO);
      if (mvR.error) return fail(mvR.error.message);

      const mvRows = (mvR.data || []).map(function (m) {
        const s = staffMap[m.staff_id] || {};
        return {
          staff_id:      m.staff_id,
          staff_no:      s.staff_no,
          staff_name:    s.staff_name,
          movement_date: m.movement_date,
          time_out:      m.time_out,
          time_in:       m.time_in,
          reason:        m.reason,
          destination:   m.destination,
          purpose:       m.purpose,
          archive_year:  year,
          archive_month: month
        };
      });
      if (mvRows.length > 0) {
        const insM = await sb.from('staff_movements_archive').insert(mvRows);
        if (insM.error) return fail(insM.error.message);
      }

      const stampA = await sb.from('attendance_staff')
        .update({ month_archived: true })
        .gte('attendance_date', firstISO)
        .lte('attendance_date', lastISO);
      if (stampA.error) return fail(stampA.error.message);

      const stampM = await sb.from('staff_movements')
        .update({ month_archived: true })
        .gte('movement_date', firstISO)
        .lte('movement_date', lastISO);
      if (stampM.error) return fail(stampM.error.message);

      return ok({
        year: year, month: month,
        attendance_rows: attRows.length,
        movement_rows:   mvRows.length
      });
    } catch (err) { return fail(err); }
  };

  TIS.listArchivedStaffMonths = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('staff_attendance_archive')
        .select('archive_year, archive_month');
      if (error) return fail(error.message);

      const buckets = {};
      (data || []).forEach(function (r) {
        const key = r.archive_year + '-' + String(r.archive_month).padStart(2, '0');
        if (!buckets[key]) buckets[key] = { year: r.archive_year, month: r.archive_month, attendance_count: 0 };
        buckets[key].attendance_count++;
      });
      const list = Object.values(buckets).sort(function (a, b) {
        if (a.year !== b.year) return b.year - a.year;
        return b.month - a.month;
      });
      return ok(list);
    } catch (err) { return fail(err); }
  };

  TIS.getArchivedStaffMonth = async function (year, month) {
    try {
      const sb = await loadSdk();
      const [attR, mvR] = await Promise.all([
        sb.from('staff_attendance_archive').select('*')
          .eq('archive_year', year).eq('archive_month', month)
          .order('attendance_date', { ascending: true }),
        sb.from('staff_movements_archive').select('*')
          .eq('archive_year', year).eq('archive_month', month)
          .order('movement_date', { ascending: true })
      ]);
      if (attR.error) return fail(attR.error.message);
      if (mvR.error)  return fail(mvR.error.message);
      return ok({
        year: year,
        month: month,
        attendance: attR.data || [],
        movements:  mvR.data || []
      });
    } catch (err) { return fail(err); }
  };
  // ================================================================
  // [QR] ΓÇö snake_case columns
  // ================================================================
  TIS.getActiveQRToken = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('qr_tokens')
        .select('*')
        .eq('is_active', true)
        .order('generated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.generateQRToken = async function (operatorName) {
    try {
      const sb = await loadSdk();

      const deact = await sb
        .from('qr_tokens')
        .update({ is_active: false })
        .eq('is_active', true);
      if (deact.error) return fail(deact.error.message);

      const token = 'QR' + Date.now() + Math.random().toString(36).substring(2, 12).toUpperCase();
      const now = new Date().toISOString();
      const expires = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();

      const insert = await sb
        .from('qr_tokens')
        .insert({
          token:           token,
          generated_by:    operatorName || 'Portal',
          generated_at:    now,
          expires_at:      expires,
          is_active:       true,
          regenerated_by:  operatorName || 'Portal',
          regenerated_at:  now
        })
        .select()
        .single();
      if (insert.error) return fail(insert.error.message);

      return ok(insert.data);
    } catch (err) { return fail(err); }
  };

  TIS.getQRTokenByValue = async function (token) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('qr_tokens')
        .select('*')
        .eq('token', token)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [TERMS]
  // ================================================================
  TIS.listTerms = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('terms')
        .select('*')
        .order('year', { ascending: false });
      if (error) return fail(error.message);
      const rows = data || [];
      rows.sort(function (a, b) {
        if (a.year !== b.year) return b.year - a.year;
        const order = { '3rd': 3, '2nd': 2, '1st': 1 };
        return (order[b.term_type] || 0) - (order[a.term_type] || 0);
      });
      return ok(rows);
    } catch (err) { return fail(err); }
  };
  TIS.getTerms = TIS.listTerms;

  TIS.getActiveTerm = async function (forceRefresh) {
    const now = Date.now();
    if (!forceRefresh && __activeTermCache && (now - __activeTermCacheTime) < __ACTIVE_TERM_TTL) {
      return ok(__activeTermCache);
    }
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('terms')
        .select('*')
        .eq('is_active', true)
        .limit(1);
      if (error) return fail(error.message);
      __activeTermCache = (data && data[0]) || null;
      __activeTermCacheTime = now;
      return ok(__activeTermCache);
    } catch (err) { return fail(err); }
  };

  TIS.setActiveTerm = async function (termId) {
    __activeTermCache = null; __activeTermCacheTime = 0;
    try {
      const sb = await loadSdk();
      const { error: clrErr } = await sb.from('terms').update({ is_active: false }).neq('id', -1);
      if (clrErr) return fail(clrErr.message);
      const { error: setErr } = await sb.from('terms').update({ is_active: true }).eq('id', termId);
      if (setErr) return fail(setErr.message);
      return ok({ id: termId });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [PROMOTION]
  // ================================================================
  TIS.getPromotionStatus = async function () {
    try {
      const active = await TIS.getActiveTerm();
      if (!active.ok || !active.data) return ok({ needsTermPromotion: false });
      const t = active.data;

      let nextType, nextYear;
      if (t.term_type === '1st') { nextType = '2nd'; nextYear = t.year; }
      else if (t.term_type === '2nd') { nextType = '3rd'; nextYear = t.year; }
      else { nextType = '1st'; nextYear = Number(t.year) + 1; }

      const today = new Date().toISOString().slice(0, 10);
      const endDate = t.end_date || '';
      if (!endDate || today <= endDate) {
        return ok({
          needsTermPromotion: false,
          activeTerm: t,
          nextTerm: { term_type: nextType, year: nextYear }
        });
      }

      const sb = await loadSdk();
      const learnersR = await sb.from('learners').select('id, date_of_withdrawal');
      if (learnersR.error) return fail(learnersR.error.message);
          const activeLearnerIds = (learnersR.data || [])
        .filter(function (l) {
          const w = (l.date_of_withdrawal  || '').toString().trim();
          const k = (l.class_at_withdrawal || '').toString().trim();
          const r = (l.exit_reason         || '').toString().trim();
          return !((w && w !== 'N/A') || (k && k !== 'N/A') || (r && r !== 'N/A'));
        })
        .map(function (l) { return l.id; });

      if (activeLearnerIds.length === 0) {
        return ok({ needsTermPromotion: false, activeTerm: t });
      }

      const termsR = await sb
        .from('learner_terms')
        .select('learner_id')
        .eq('term_type', nextType)
        .eq('year', nextYear)
        .in('learner_id', activeLearnerIds);
      if (termsR.error) return fail(termsR.error.message);

      const haveIds = {};
      (termsR.data || []).forEach(function (r) { haveIds[r.learner_id] = true; });
      const pending = activeLearnerIds.filter(function (id) { return !haveIds[id]; });

      return ok({
        needsTermPromotion: pending.length > 0,
        activeTerm: t,
        nextTerm: { term_type: nextType, year: nextYear },
        pendingLearners: pending.length,
        totalActive: activeLearnerIds.length
      });
    } catch (err) { return fail(err); }
  };

  TIS.termPromote = async function (fromTermType, fromYear, toTermType, toYear, learnerIds) {
    try {
      if (!learnerIds || learnerIds.length === 0) return ok({ created: 0 });
      const sb = await loadSdk();

      // Fetch source-term snapshots (carry-forward balances)
      const fromR = await sb
        .from('learner_terms')
        .select('learner_id, balance_cf, class_name')
        .eq('term_type', fromTermType)
        .eq('year', fromYear)
        .in('learner_id', learnerIds);
      if (fromR.error) return fail(fromR.error.message);
      const fromMap = {};
      (fromR.data || []).forEach(function (r) { fromMap[r.learner_id] = r; });

      // Fetch current learner class_names (in case year-promotion already changed them)
      const learnerR = await sb
        .from('learners')
        .select('id, class_name')
        .in('id', learnerIds);
      if (learnerR.error) return fail(learnerR.error.message);
      const learnerMap = {};
      (learnerR.data || []).forEach(function (l) { learnerMap[l.id] = l; });

      // Which target-term rows already exist?
      const existingR = await sb
        .from('learner_terms')
        .select('learner_id')
        .eq('term_type', toTermType)
        .eq('year', toYear)
        .in('learner_id', learnerIds);
      if (existingR.error) return fail(existingR.error.message);
      const existsSet = {};
      (existingR.data || []).forEach(function (r) { existsSet[r.learner_id] = true; });

      // Load all fee_schedule rows for the target term/year (one query, then map)
      const schedR = await sb
        .from('fee_schedule')
        .select('*')
        .eq('term_type', toTermType)
        .eq('year', toYear);
      if (schedR.error) return fail(schedR.error.message);
      const schedByClass = {};
      (schedR.data || []).forEach(function (s) { schedByClass[s.class_name] = s; });

      const num = function (v) { return Number(v || 0); };
      const is1st = (toTermType === '1st');
      const labelMap = { '1st': '1ST', '2nd': '2ND', '3rd': '3RD' };
      const termLabel = (labelMap[toTermType] || String(toTermType).toUpperCase()) + ' TERM ' + toYear + '/' + (toYear + 1);

      const rowsToInsert = [];
      learnerIds.forEach(function (id) {
        if (existsSet[id]) return;
        const from = fromMap[id];
        const lr   = learnerMap[id];
        const cls  = (lr && lr.class_name) || (from && from.class_name) || null;
        const sched = cls ? schedByClass[cls] : null;

        // Populate bill from fee schedule for target term.
        // 1st term ΓåÆ full bill; 2nd/3rd term ΓåÆ tuition only (matches offline __createInitialTermRow).
        const tuition       = num(sched && sched.tuition);
        const obm           = is1st ? num(sched && sched.other_bills_major) : 0;
        const obn           = is1st ? num(sched && sched.other_bills_minor) : 0;
        const books         = is1st ? num(sched && sched.books) : 0;
        const uniform       = is1st ? num(sched && sched.uniform) : 0;
        const sportswear    = is1st ? num(sched && sched.sportswear) : 0;
        const waist_coat    = is1st ? num(sched && sched.waist_coat) : 0;
        const tie           = is1st ? num(sched && sched.tie) : 0;
        const extra_lesson  = is1st ? num(sched && sched.extra_lesson) : 0;
        const special_lesson= is1st ? num(sched && sched.special_lesson) : 0;
        const registration  = is1st ? num(sched && sched.registration_fee) : 0;
        const bill = is1st
          ? tuition + obm + obn + books + uniform + sportswear + waist_coat + tie + extra_lesson + special_lesson + registration
          : tuition;

        const bf = Number(from && from.balance_cf) || 0;
        const cf = bf + bill;

        rowsToInsert.push({
          learner_id: id,
          term_type: toTermType,
          year: toYear,
          term_label: termLabel,
          class_name: cls,
          bill: bill,
          other_bill: 0,
          tuition: tuition,
          scholarship: 0,
          founders_scholarship: 0,
          additions: 0,
          other_bills_major: obm,
          other_bills_minor: obn,
          books: books,
          uniform: uniform,
          sportswear: sportswear,
          waist_coat: waist_coat,
          tie: tie,
          extra_lesson: extra_lesson,
          special_lesson: special_lesson,
          registration_fee: registration,
          balance_bf: bf,
          balance_cf: cf,
          total_part_payment: 0,
          optional_items_enabled: '',
          cleared: '',
          clearance: '',
          extra: 0,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        });
      });

      if (rowsToInsert.length === 0) return ok({ created: 0 });

      const CHUNK = 100;
      let created = 0;
      for (let i = 0; i < rowsToInsert.length; i += CHUNK) {
        const slice = rowsToInsert.slice(i, i + CHUNK);
        const ins = await sb.from('learner_terms').insert(slice);
        if (ins.error) return fail(ins.error.message);
        created += slice.length;
      }
      return ok({ created: created });
    } catch (err) { return fail(err); }
  };

  TIS.yearPromote = async function (promotions) {
    if (!promotions || promotions.length === 0) return ok({ applied: 0 });
    return TIS.promoteLearners(promotions);
  };

  TIS.getLearnersForClasses = async function (classNames) {
    try {
      const sb = await loadSdk();
      let q = sb.from('learners').select('*').order('name', { ascending: true });
      if (classNames && classNames.length > 0) {
        q = q.in('class_name', classNames);
      }
      const { data, error } = await q;
      if (error) return fail(error.message);
           const filtered = (data || []).filter(function (l) {
        const w = (l.date_of_withdrawal  || '').toString().trim();
        const k = (l.class_at_withdrawal || '').toString().trim();
        const r = (l.exit_reason         || '').toString().trim();
        return !((w && w !== 'N/A') || (k && k !== 'N/A') || (r && r !== 'N/A'));
      });
      return ok(filtered);
    } catch (err) { return fail(err); }
  };

  TIS.promoteLearners = async function (promotions) {
    try {
      if (!promotions || promotions.length === 0) return ok({ applied: 0 });
      const sb = await loadSdk();
      const CHUNK = 50;
      let applied = 0;
      let termRowsUpdated = 0;
      let feesRecalculated = 0;

      const active = await TIS.getActiveTerm();
      const activeTerm = (active && active.ok && active.data) ? active.data : null;

      for (let i = 0; i < promotions.length; i += CHUNK) {
        const slice = promotions.slice(i, i + CHUNK);

        // 1. Update learner.class_name
        await Promise.all(slice.map(function (p) {
          return sb.from('learners')
            .update({ class_name: p.newClassName, updated_at: new Date().toISOString() })
            .eq('id', p.learnerId);
        }));

        // 2. Update current-term learner_terms.class_name so downstream lookups match
        if (activeTerm) {
          await Promise.all(slice.map(function (p) {
            return sb.from('learner_terms')
              .update({ class_name: p.newClassName, updated_at: new Date().toISOString() })
              .eq('learner_id', p.learnerId)
              .eq('term_type', activeTerm.term_type)
              .eq('year', activeTerm.year);
          }));
          termRowsUpdated += slice.length;
        }

        applied += slice.length;
      }

      // 3. Recalculate fees from the new class's fee_schedule (only if bill changed)
      if (activeTerm) {
        for (const p of promotions) {
          const r = await TIS.feeRecalculateFromSchedule(p.learnerId, activeTerm.term_type, activeTerm.year);
          if (r && r.ok && r.data && r.data.updated) feesRecalculated++;
        }
      }

      return ok({ applied: applied, term_rows_updated: termRowsUpdated, fees_recalculated: feesRecalculated });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [CLASSES]
  // ================================================================
  TIS.listClasses = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('classes')
        .select('*')
        .eq('is_active', true)
        .order('name', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.createClass = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = {
        name:       row.name || row.className,
        level:      row.level || null,
        stream:     row.stream || null,
        next_class: row.next_class || row.nextClass || null,
        is_active:  true,
        notes:      row.notes || null
      };
      const { data, error } = await sb.from('classes').insert(payload).select().single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.updateClass = async function (id, patch) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('classes').update(patch).eq('id', id).select();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteClass = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('classes').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({});
    } catch (err) { return fail(err); }
  };

  TIS.getNextClass = async function (currentClassName) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('classes')
        .select('next_class')
        .eq('name', currentClassName)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data ? data.next_class : null);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [CLASS_SUBJECTS] ΓÇö read and write the slot map per class
  //   Slot numbers 1..18 (extendable). A slot can be empty (unused)
  //   or bound to one subject_code.
  // ================================================================
  TIS.getClassSubjects = async function (className) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('class_subjects')
        .select('slot, subject_code')
        .eq('class_name', className)
        .order('slot', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.setClassSubjects = async function (className, mappings) {
    try {
      const sb = await loadSdk();

      // 1. Delete all current mappings for this class.
      const del = await sb
        .from('class_subjects')
        .delete()
        .eq('class_name', className);
      if (del.error) return fail(del.error.message);

      // 2. Insert the new set (skipping any empty slots).
      const rows = (mappings || [])
        .filter(function (m) { return m && m.slot && m.subject_code; })
        .map(function (m) {
          return {
            class_name:   className,
            slot:         Number(m.slot),
            subject_code: String(m.subject_code).toUpperCase()
          };
        });

      if (rows.length === 0) return ok({ class_name: className, count: 0 });

      const ins = await sb.from('class_subjects').insert(rows);
      if (ins.error) return fail(ins.error.message);

      return ok({ class_name: className, count: rows.length });
    } catch (err) { return fail(err); }
  };
  TIS.listSubjects = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('subjects')
        .select('code, display_name, is_active')
        .eq('is_active', true)
        .order('display_name', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [SCORES] ΓÇö read and write the CBT scores table
  // ================================================================
   TIS.getScoresForLearners = async function (learnerIds, termType, year) {
    try {
      if (!learnerIds || learnerIds.length === 0) return ok({});
      const sb = await loadSdk();
      const map = {};
      const CHUNK = 200;
      for (let i = 0; i < learnerIds.length; i += CHUNK) {
        const slice = learnerIds.slice(i, i + CHUNK);
        const { data, error } = await sb
          .from('scores')
          .select('learner_id, subject_code, test1, test2, exam, total, grade, remark')
          .eq('term_type', termType)
          .eq('year', year)
          .in('learner_id', slice);
        if (error) return fail(error.message);
        (data || []).forEach(function (row) {
          map[row.learner_id + '|' + row.subject_code] = row;
        });
      }
      return ok(map);
    } catch (err) { return fail(err); }
  };

  TIS.upsertScore = async function (row) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('scores')
        .upsert(row, { onConflict: 'learner_id,subject_code,term_type,year' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.listClassAliases = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('class_aliases')
        .select('upload_code, canonical_name');
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [RESULTS HELPERS]
  // ================================================================
  TIS.getClassPopulation = async function (className) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learners')
        .select('id, date_of_withdrawal')
        .eq('class_name', className);
      if (error) return fail(error.message);
      const active = (data || []).filter(function (l) {
        const w = (l.date_of_withdrawal || '').toString().trim();
        return !(w && w !== '' && w !== 'N/A');
      });
      return ok(active.length);
    } catch (err) { return fail(err); }
  };

  TIS.getAttendanceSummaryForTerm = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('attendance_learner')
        .select('mark')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (error) return fail(error.message);

      let present = 0;
      (data || []).forEach(function (r) {
        const m = r.mark;
        if (m === '\\') present += 1;
        else if (m === '/') present += 1;
        else if (m === '\\ /') present += 2;
      });

      // "Times opened" ΓÇö count school days in the term from the calendar.
      let opened = 0;
      try {
        const termQ = await sb
          .from('terms')
          .select('start_date, end_date')
          .eq('term_type', termType)
          .eq('year', year)
          .maybeSingle();
        if (!termQ.error && termQ.data && termQ.data.start_date && termQ.data.end_date) {
          const start = new Date(termQ.data.start_date + 'T00:00:00');
          const end   = new Date(termQ.data.end_date   + 'T00:00:00');
          // Count weekdays between start and end, excluding holidays.
          const holQ = await sb
            .from('academic_calendar')
            .select('event_date, is_holiday, event_type')
            .eq('term_type', termType)
            .gte('event_date', termQ.data.start_date)
            .lte('event_date', termQ.data.end_date);
          const holSet = {};
          (holQ && holQ.data ? holQ.data : []).forEach(function (h) {
            if (h.is_holiday || h.event_type === 'Holiday') holSet[h.event_date] = true;
          });
          let cur = new Date(start.getTime());
          while (cur <= end) {
            const dow = cur.getDay();
            if (dow >= 1 && dow <= 5) {
              const iso = cur.toISOString().slice(0, 10);
              if (!holSet[iso]) opened += 2;   // M + A slots per day
            }
            cur.setDate(cur.getDate() + 1);
          }
        }
      } catch (e) { /* non-fatal */ }

      const absent = Math.max(0, opened - present);
      return ok({ opened: opened, present: present, absent: absent });
    } catch (err) { return fail(err); }
  };

     TIS.getResumptionDate = async function (termType, year) {
    try {
      const sb = await loadSdk();
      const y = Number(year);

      // Which calendar row carries the NEXT term's resumption?
      //   1st term of year N ΓåÆ look for RESUMPTION (SECOND TERM) in year N / N+1
      //   2nd term of year N ΓåÆ look for RESUMPTION (THIRD TERM)  in year N / N+1
      //   3rd term of year N ΓåÆ look for RESUMPTION (FIRST TERM)  in year N+1 / N+2
      //
      // The academic_year column is stored as "YYYY/YYYY" (e.g. "2026/2027").
      // No dates are hard-coded ΓÇö the search key is the calendar tag itself,
      // so a future calendar upload with the same tags will be found.
      let key, academicYear;
      if (termType === '1st') {
        key = '%RESUMPTION (SECOND TERM)%';
        academicYear = y + '/' + (y + 1);
      } else if (termType === '2nd') {
        key = '%RESUMPTION (THIRD TERM)%';
        academicYear = y + '/' + (y + 1);
      } else {
        key = '%RESUMPTION (FIRST TERM)%';
        academicYear = (y + 1) + '/' + (y + 2);
      }

      const r = await sb
        .from('academic_calendar')
        .select('event_date, description, academic_year')
        .ilike('description', key)
        .eq('academic_year', academicYear)
        .order('event_date', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (r.error) return fail(r.error.message);
      if (!r.data || !r.data.event_date) return ok(null);
      return ok(r.data.event_date);
    } catch (err) { return fail(err); }
  };
  TIS.getScoresForTerm = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('scores')
        .select('subject_code, test1, test2, exam, total, grade, remark')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year);
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };
  TIS.getLearnerTermRecord = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('learner_terms')
        .select('*')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [REPORT_RATINGS] ΓÇö psychomotor + comments per learner ├ù term
  // ================================================================
  TIS.getReportRatings = async function (learnerId, termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('report_ratings')
        .select('*')
        .eq('learner_id', learnerId)
        .eq('term_type', termType)
        .eq('year', year)
        .maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.upsertReportRating = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = Object.assign({}, row, { updated_at: new Date().toISOString() });
      const { data, error } = await sb
        .from('report_ratings')
        .upsert(payload, { onConflict: 'learner_id,term_type,year' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [COMMENT_BANK] ΓÇö read and pick
  // ================================================================
  TIS.getCommentBank = async function (field, band) {
    try {
      const sb = await loadSdk();
      let q = sb
        .from('comment_bank')
        .select('id, field, band, category, text')
        .eq('is_active', true);
      if (field) q = q.eq('field', field);
      if (band)  q = q.eq('band', band);
      const { data, error } = await q;
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.listCommentBank = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('comment_bank')
        .select('id, field, band, category, text, is_active, created_at')
        .order('field', { ascending: true })
        .order('band', { ascending: true })
        .order('category', { ascending: true })
        .order('id', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.createCommentBank = async function (row) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('comment_bank')
        .insert({
          field:    String(row.field || '').trim(),
          band:     String(row.band  || '').trim(),
          category: String(row.category || 'general').trim(),
          text:     String(row.text || '').trim(),
          is_active: row.is_active !== false
        })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.updateCommentBank = async function (id, patch) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('comment_bank')
        .update(patch)
        .eq('id', id)
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteCommentBank = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('comment_bank').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err); }
  };

  // ================================================================
  // [RATINGS] ΓÇö helper that maps a score band to a descriptive band
  //   Used by both auto-assign and the renderer.
  // ================================================================
  TIS.bandForAverage = function (average) {
    if (average >= 80) return 'excellent';
    if (average >= 70) return 'very_good';
    if (average >= 60) return 'good';
    if (average >= 50) return 'average';
    if (average >= 40) return 'fair';
    return 'poor';
  };
  // ================================================================
  // [CALENDAR]
  // ================================================================
  TIS.getCalendar = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('academic_calendar')
        .select('*')
        .order('event_date', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };
  TIS.listCalendar = TIS.getCalendar;

  // ================================================================
  // [USERS]
  // ================================================================
  TIS.getPermissionMatrix = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('users')
        .select('id, operator_id, name, role, position, avatar_url, is_active, must_change_password, authorities, deleted')
        .order('operator_id', { ascending: true });
      if (error) return fail(error.message);

      const users = (data || [])
        .filter(u => u.deleted !== true)
        .map(function (u) {
          const auth = (u.authorities && Object.keys(u.authorities).length > 0)
            ? u.authorities : roleDefaults(u.role);
          return {
            id: u.operator_id || u.id,
            uuid: u.id,
            name: u.name,
            role: u.role,
            position: u.position,
            image: u.avatar_url,
            isActive: u.is_active !== false,
            mustChangePassword: u.must_change_password === true,
            authorities: auth
          };
        });

      return ok({ modules: PERMISSION_MODULES, actions: PERMISSION_ACTIONS, users: users });
    } catch (err) { return fail(err); }
  };

   TIS.setUserAuthorities = async function (id, authorities) {
    try {
      const sb = await loadSdk();

      // Step 1 ΓÇö look up the real UUID from the operator_id.
      const lookup = await sb
        .from('users')
        .select('id')
        .eq('operator_id', id)
        .maybeSingle();
      if (lookup.error) return fail(lookup.error.message);
      if (!lookup.data || !lookup.data.id) {
        return fail('No user found with operator_id "' + id + '"');
      }

      // Step 2 ΓÇö update by UUID only. This avoids Postgres trying to
      // cast a value like "03" to the uuid column, which is what threw
      // the "invalid input syntax for type uuid" error.
      const uuid = lookup.data.id;
      const { error } = await sb.from('users')
        .update({ authorities: authorities, updated_at: new Date().toISOString() })
        .eq('id', uuid);
      if (error) return fail(error.message);
      return ok({ id: id, uuid: uuid });
    } catch (err) { return fail(err); }
  };

  TIS.getAllUsers = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('users')
        .select('id, operator_id, name, role, position, avatar_url, is_active, must_change_password, authorities')
        .order('operator_id', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.getUserById = async function (id) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('users').select('*')
        .or('operator_id.eq.' + id + ',id.eq.' + id).maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.updateUser = async function (id, patch) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('users')
        .update(Object.assign({}, patch, { updated_at: new Date().toISOString() }))
        .or('operator_id.eq.' + id + ',id.eq.' + id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err); }
  };

  TIS.deactivateUser = async function (id) { return TIS.updateUser(id, { is_active: false }); };
  TIS.reactivateUser = async function (id) { return TIS.updateUser(id, { is_active: true }); };

  TIS.createUser = async function (data) {
    try {
      const sb = await loadSdk();
      const row = {
        operator_id: data.id || data.operator_id,
        name: data.name,
        role: data.role || 'teacher',
        position: data.position || '',
        avatar_url: data.image || '',
        is_active: true,
        must_change_password: true,
        authorities: data.authorities || roleDefaults(data.role || 'teacher')
      };
      const { data: inserted, error } = await sb.from('users').insert(row).select().single();
      if (error) return fail(error.message);
      try {
        const email = toAuthEmail(row.operator_id);
        const { error: authErr } = await sb.auth.signUp({ email: email, password: data.password || '1234' });
        if (authErr) {
          await sb.from('users').delete().eq('operator_id', row.operator_id);
          return fail('Auth account creation failed: ' + authErr.message);
        }
      } catch (authErr) {
        await sb.from('users').delete().eq('operator_id', row.operator_id);
        return fail('Auth exception: ' + (authErr.message || String(authErr)));
      }
      return ok(inserted);
    } catch (err) { return fail(err); }
  };

  TIS.adminResetPassword = async function (operatorId, newPassword, adminName) {
    return fail('Password reset requires an Edge Function. Admin "' + (adminName || '') +
                '" tried to reset ' + operatorId + '.');
  };

   function roleDefaults(role) {
        const superAdmin = {
      learners: { read: true, write: true, print: true },
      staff: { read: true, write: true, print: true },
      attendance: { read: true, write: true, print: true },
      staff_attendance: { read: true, write: true, print: true },
      broadsheet: { read: true, write: true, print: true },
      reports: { read: true, write: true, print: true },
      results: { read: true, write: true, print: true },
      calendar: { read: true, write: true, print: true },
      classes: { read: true, write: true, print: true },
      terms: { read: true, write: true, print: true },
      users: { read: true, write: true, print: true },
      idcards: { read: true, write: true, print: true }
    };
    const admin = {
      learners: { read: true, write: true, print: true },
      staff: { read: true, write: true, print: true },
      attendance: { read: true, write: true, print: true },
      staff_attendance: { read: true, write: true, print: true },
      broadsheet: { read: true, write: true, print: true },
      reports: { read: true, write: true, print: true },
      results: { read: true, write: true, print: true },
      calendar: { read: true, write: true, print: true },
      classes: { read: true, write: false, print: true },
      terms: { read: true, write: true, print: true },
      users: { read: true, write: false, print: true },
      idcards: { read: true, write: true, print: true }
    };
    const teacher = {
      learners: { read: true, write: false, print: false },
      staff: { read: false, write: false, print: false },
      attendance: { read: true, write: true, print: false },
      staff_attendance: { read: true, write: false, print: false },
      broadsheet: { read: true, write: true, print: false },
      reports: { read: true, write: false, print: false },
      results: { read: true, write: false, print: false },
      calendar: { read: true, write: false, print: false },
      classes: { read: true, write: false, print: false },
      terms: { read: true, write: false, print: false },
      users: { read: false, write: false, print: false },
      idcards: { read: true, write: false, print: false }
    };
    const operator = {
      learners: { read: true, write: false, print: true },
      staff: { read: true, write: false, print: false },
      attendance: { read: true, write: true, print: true },
      staff_attendance: { read: true, write: true, print: true },
      broadsheet: { read: true, write: false, print: true },
      reports: { read: true, write: false, print: true },
      results: { read: true, write: false, print: true },
      calendar: { read: true, write: false, print: false },
      classes: { read: true, write: false, print: false },
      terms: { read: true, write: false, print: false },
      users: { read: false, write: false, print: false },
      idcards: { read: true, write: false, print: false }
    };
    const profile = role === 'super_admin' ? superAdmin
                  : role === 'admin' ? admin
                  : role === 'teacher' ? teacher : operator;
    const auth = {};
    PERMISSION_MODULES.forEach(function (m) {
      const p = profile[m.key] || {};
      auth['read_' + m.key]  = !!p.read;
      auth['write_' + m.key] = !!p.write;
      auth['print_' + m.key] = !!p.print;
    });
    return auth;
  }
   TIS.roleDefaults = roleDefaults;

  // ================================================================
  // [PROSPECTIVE_LEARNERS]
  // Prospective learners + fee extras defaults.
  // ================================================================
  TIS.listProspectiveLearners = async function (statusFilter) {
    try {
      const sb = await loadSdk();
      let q = sb.from('prospective_learners').select('*');
      if (statusFilter) q = q.eq('status', statusFilter);
      const { data, error } = await q.order('created_at', { ascending: false });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.getProspectiveLearner = async function (id) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('prospective_learners')
        .select('*').eq('id', id).maybeSingle();
      if (error) return fail(error.message);
      return ok(data || null);
    } catch (err) { return fail(err); }
  };

  TIS.createProspectiveLearner = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = Object.assign({}, row || {});
      payload.status = payload.status || 'new';
      payload.created_at = new Date().toISOString();
      payload.updated_at = new Date().toISOString();
      const { data, error } = await sb.from('prospective_learners')
        .insert(payload).select().single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.updateProspectiveLearner = async function (id, patch) {
    try {
      const sb = await loadSdk();
      const payload = Object.assign({}, patch || {});
      payload.updated_at = new Date().toISOString();
      const { data, error } = await sb.from('prospective_learners')
        .update(payload).eq('id', id).select().single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteProspectiveLearner = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('prospective_learners').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err); }
  };

  TIS.enrollProspectiveLearner = async function (id) {
    try {
      const sb = await loadSdk();
      const now = new Date().toISOString();
      const { data, error } = await sb.from('prospective_learners')
        .update({ status: 'enrolled', enrolled_at: now, updated_at: now })
        .eq('id', id).select().single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.declineProspectiveLearner = async function (id) {
    try {
      const sb = await loadSdk();
      const now = new Date().toISOString();
      const { data, error } = await sb.from('prospective_learners')
        .update({ status: 'declined', declined_at: now, updated_at: now })
        .eq('id', id).select().single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.admitProspectiveLearner = async function (id) {
    try {
      const pr = await TIS.getProspectiveLearner(id);
      if (!pr.ok || !pr.data) return fail('Prospect not found.');
      const p = pr.data;
      if (p.status === 'admitted' && p.admitted_learner_id) {
        return fail('Already admitted (learner id ' + p.admitted_learner_id + ').');
      }

      const cr = await TIS.createLearner({
        name:           p.full_name || '',
        class_name:     p.proposed_class || '',
        gender:         p.gender || '',
        date_of_birth:  p.date_of_birth || '',
        parents_name:   p.parents_name || '',
        father_phone:   p.father_phone || '',
        mother_phone:   p.mother_phone || '',
        guardian_phone: p.guardian_phone || '',
        address:        p.address || ''
      });
      if (!cr.ok) return fail('Learner create failed: ' + (cr.error || 'unknown'));

      const learner = Array.isArray(cr.data) ? cr.data[0] : cr.data;
      const learnerId = learner && learner.id ? learner.id : null;

      const termCreated = learner && learner._auto_term_created;
      const termError   = learner && learner._auto_term_error;

      const sb = await loadSdk();
      const now = new Date().toISOString();
      const ur = await sb.from('prospective_learners')
        .update({ status: 'admitted', admitted_at: now, admitted_learner_id: learnerId, updated_at: now })
        .eq('id', id).select().single();
      if (ur.error) return fail('Learner created but prospect update failed: ' + ur.error.message);

      return ok({ prospect: ur.data, learner: learner, term_created: termCreated, term_error: termError });
    } catch (err) { return fail(err); }
  };

  TIS.listFeeExtrasDefaults = async function (onlyActive) {
    try {
      const sb = await loadSdk();
      let q = sb.from('fee_extras_defaults').select('*');
      if (onlyActive) q = q.eq('is_active', true);
      const { data, error } = await q.order('sort_order', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.upsertFeeExtraDefault = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = Object.assign({}, row || {});
      payload.updated_at = new Date().toISOString();
      const { data, error } = await sb.from('fee_extras_defaults')
        .upsert(payload, { onConflict: 'item_key' }).select().single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

 
  // ================================================================
  // [COLLECTIBLES]
  // Item list + per-learner tick log. Textbook subs come from
  // class_subjects. Notebook subs are entered per learner.
  // ================================================================
  TIS.listCollectibleItems = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('collectible_items')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.listCollectibleTicksForLearner = async function (learnerId) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb
        .from('collectible_ticks')
        .select('*')
        .eq('learner_id', learnerId);
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.setCollectibleTick = async function (learnerId, itemKey, subKey, collected, note) {
    try {
      const sb = await loadSdk();
      const payload = {
        learner_id:   learnerId,
        item_key:     itemKey,
        sub_key:      subKey || '',
        collected:    !!collected,
        collected_at: collected ? new Date().toISOString() : null,
        note:         note || null,
        updated_at:   new Date().toISOString()
      };
      const { data, error } = await sb
        .from('collectible_ticks')
        .upsert(payload, { onConflict: 'learner_id,item_key,sub_key' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };
    TIS.upsertCollectibleItem = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = {
        item_key:   String(row.item_key || '').trim().toLowerCase().replace(/\s+/g, '_'),
        item_label: String(row.item_label || '').trim(),
        sort_order: Number(row.sort_order || 100),
        is_active:  row.is_active !== false,
        updated_at: new Date().toISOString()
      };
      if (!payload.item_key || !payload.item_label) {
        return fail('item_key and item_label are required');
      }
      const { data, error } = await sb
        .from('collectible_items')
        .upsert(payload, { onConflict: 'item_key' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };
    // ================================================================
  // [CBT] ΓÇö Question bank and timetable (admin, portal side).
  //   The exam runs on the LAN server. These methods only manage
  //   the content before exam day.
  // ================================================================
  TIS.listCbtQuestions = async function (filter) {
    try {
      const sb = await loadSdk();
      let q = sb.from('cbt_questions').select('*');
      if (filter) {
        if (filter.class_level)  q = q.eq('class_level', filter.class_level);
        if (filter.subject_code) q = q.eq('subject_code', filter.subject_code);
        if (filter.paper)        q = q.eq('paper', filter.paper);
        if (filter.term_type)    q = q.eq('term_type', filter.term_type);
        if (filter.year)         q = q.eq('year', filter.year);
      }
      const { data, error } = await q.order('class_level').order('subject_code').order('paper').order('serial_no');
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.upsertCbtQuestions = async function (rows) {
    try {
      if (!rows || rows.length === 0) return ok({ created: 0, updated: 0 });
      const sb = await loadSdk();

      // Fetch existing to know which rows already exist so we can
      // report created vs updated to the uploader.
      const classes   = Array.from(new Set(rows.map(function (r) { return r.class_level; })));
      const subjects  = Array.from(new Set(rows.map(function (r) { return r.subject_code; })));
      const papers    = Array.from(new Set(rows.map(function (r) { return r.paper; })));
      const terms     = Array.from(new Set(rows.map(function (r) { return r.term_type; })));
      const years     = Array.from(new Set(rows.map(function (r) { return r.year; })));

      const existingR = await sb.from('cbt_questions')
        .select('class_level,subject_code,paper,term_type,year,serial_no')
        .in('class_level',  classes)
        .in('subject_code', subjects)
        .in('paper',        papers)
        .in('term_type',    terms)
        .in('year',         years);
      if (existingR.error) return fail(existingR.error.message);

      const existingKeys = {};
      (existingR.data || []).forEach(function (r) {
        existingKeys[r.class_level + '|' + r.subject_code + '|' + r.paper + '|' + r.serial_no] = true;
      });

      let created = 0, updated = 0;

      const nowIso = new Date().toISOString();
      const payload = rows.map(function (r) {
        const k = r.class_level + '|' + r.subject_code + '|' + r.paper + '|' + r.serial_no;
        if (existingKeys[k]) updated++; else created++;
        return Object.assign({}, r, {
          content_hash: r.content_hash || (r.question_text || '').slice(0, 120),
          created_by:   r.created_by || 'Portal',
          updated_at:   nowIso
        });
      });

      const CHUNK = 200;
      for (let i = 0; i < payload.length; i += CHUNK) {
        const slice = payload.slice(i, i + CHUNK);
        const r = await sb.from('cbt_questions')
          .upsert(slice, { onConflict: 'subject_code,class_level,serial_no,paper' });
        if (r.error) return fail(r.error.message);
      }

      return ok({ created: created, updated: updated });
    } catch (err) { return fail(err); }
  };

  TIS.listCbtTimetable = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('cbt_timetable').select('*')
        .order('opens_at', { ascending: true });
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.upsertCbtTimetable = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = {
        class_level:      String(row.class_level  || '').trim(),
        subject_code:     String(row.subject_code || '').trim(),
        paper:            String(row.paper        || '').trim(),
        term_type:        String(row.term_type    || '').trim(),
        year:             parseInt(row.year, 10),
        opens_at:         row.opens_at,
        duration_minutes: parseInt(row.duration_minutes, 10),
        created_by:       row.created_by || 'Portal',
        updated_at:       new Date().toISOString()
      };
      if (!payload.class_level || !payload.subject_code || !payload.paper || !payload.term_type ||
          !payload.year || !payload.opens_at || !payload.duration_minutes) {
        return fail('All timetable fields are required.');
      }
      const { data, error } = await sb.from('cbt_timetable')
        .upsert(payload, { onConflict: 'class_level,subject_code,paper,term_type,year' })
        .select()
        .single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };

  TIS.deleteCbtTimetable = async function (id) {
    try {
      const sb = await loadSdk();
      const { error } = await sb.from('cbt_timetable').delete().eq('id', id);
      if (error) return fail(error.message);
      return ok({ id: id });
    } catch (err) { return fail(err); }
  };

  TIS.listCbtUploads = async function () {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('cbt_question_uploads').select('*')
        .order('uploaded_at', { ascending: false })
        .limit(200);
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (err) { return fail(err); }
  };

  TIS.logCbtUpload = async function (row) {
    try {
      const sb = await loadSdk();
      const payload = {
        filename:       String(row.filename || ''),
        subject_code:   String(row.subject_code || ''),
        class_level:    String(row.class_level || ''),
        paper:          String(row.paper || ''),
        term_type:      String(row.term_type || ''),
        year:           parseInt(row.year, 10) || null,
        row_count:      parseInt(row.row_count || 0, 10),
        created_count:  parseInt(row.created_count || 0, 10),
        replaced_count: parseInt(row.replaced_count || 0, 10),
        skipped_count:  parseInt(row.skipped_count || 0, 10),
        uploaded_by:    String(row.uploaded_by || 'Operator')
      };
      const { data, error } = await sb.from('cbt_question_uploads').insert(payload).select().single();
      if (error) return fail(error.message);
      return ok(data);
    } catch (err) { return fail(err); }
  };
  // ================================================================
  // Expose + boot
  // ================================================================
  loadSdk().catch(function (e) {
    console.warn('[TIS] Supabase SDK preload failed:', e.message);
  });

  // AFA bulk helper — added 2026-12-13
  TIS.listLearnerTerms = async function (termType, year) {
    try {
      const sb = await loadSdk();
      const { data, error } = await sb.from('learner_terms')
        .select('*')
        .eq('term_type', termType)
        .eq('year', year);
      if (error) return fail(error.message);
      return ok(data || []);
    } catch (e) { return fail(e.message); }
  };

      // ================================================================
  // [REPORT_PAYLOAD] — called by online check.js / result.js to
  // build the termly and sessional report cards. Mirrors offline
  // report card data shape exactly.
  // ================================================================
  TIS.getReportPayload = async function (learnerId, termType, year) {
    try {
      var payload = {
        ok: true,
        scores: [],
        subject_display_names: [],
        subjects: [],
        slotOrder: [],
        termRec: null,
        ratings: null,
        resume: '',
        att: { opened: 0, present: 0, absent: 0 },
        pop: 0,
        class_high_pct: null,
        class_low_pct: null,
        exited: false,
        reason: '',
        is_creche: false,
        promotedTo: '',
        next_term_bill: 0,
        next_year_1st_breakdown: null,
        blessing: ''
      };

      // 1. Learner row (for class_name, exit state)
      var lrR = await TIS.getLearner(learnerId);
      var learner = (lrR && lrR.ok && lrR.data) ? lrR.data : null;
      if (learner) {
        payload.exited = !!(
          (learner.date_of_withdrawal && String(learner.date_of_withdrawal).trim() && String(learner.date_of_withdrawal).trim() !== 'N/A') ||
          (learner.class_at_withdrawal && String(learner.class_at_withdrawal).trim() && String(learner.class_at_withdrawal).trim() !== 'N/A') ||
          (learner.exit_reason && String(learner.exit_reason).trim() && String(learner.exit_reason).trim() !== 'N/A')
        );
        payload.reason = learner.exit_reason || '';
        payload.promotedTo = learner.class_name || '';
        payload.is_creche = /creche/i.test(String(learner.class_name || ''));
      }

      // 2. Term record (fees, cleared, etc.)
      var trR = await TIS.getLearnerTermRecord(learnerId, termType, year);
      payload.termRec = (trR && trR.ok && trR.data) ? trR.data : null;

      // 3. Scores
      var sr = await TIS.getScoresForTerm(learnerId, termType, year);
      if (sr && sr.ok && Array.isArray(sr.data)) payload.scores = sr.data;

      // 4. Psychomotor + comments
      var rr = await TIS.getReportRatings(learnerId, termType, year);
      if (rr && rr.ok) payload.ratings = rr.data || null;

      // 5. Attendance
      var ar = await TIS.getAttendanceSummaryForTerm(learnerId, termType, year);
      if (ar && ar.ok && ar.data) {
        payload.att = {
          opened:  Number(ar.data.opened  || 0),
          present: Number(ar.data.present || 0),
          absent:  Number(ar.data.absent  || 0)
        };
      }

      // 6. Resumption date
      var resR = await TIS.getResumptionDate(termType, year);
      if (resR && resR.ok && resR.data) payload.resume = resR.data || '';

      // 7. Subjects
      var subR = await TIS.listSubjects();
      if (subR && subR.ok && Array.isArray(subR.data)) payload.subjects = subR.data;

      // 8. Subject display names
      try {
        var sb = await loadSdk();
        var sdn = await sb.from('subject_display_names').select('subject_code, class_level, display_name');
        if (sdn && !sdn.error && Array.isArray(sdn.data)) payload.subject_display_names = sdn.data;
      } catch (e) { /* optional */ }

      // 9. Slot order (class subjects)
      if (learner && learner.class_name) {
        var csR = await TIS.getClassSubjects(learner.class_name);
        if (csR && csR.ok && Array.isArray(csR.data)) payload.slotOrder = csR.data;
      }

      // 10. Population
      if (learner && learner.class_name) {
        var popR = await TIS.getClassPopulation(learner.class_name);
        if (popR && popR.ok && popR.data) payload.pop = Number(popR.data.population || 0);
      }

      // 11. Next-term bill (from fee_schedule)
      if (learner && learner.class_name) {
        var ncR = await TIS.getNextClass(learner.class_name);
        var nextClass = (ncR && ncR.ok) ? ncR.data : null;
        var nextTerm = termType === '1st' ? '2nd' : (termType === '2nd' ? '3rd' : '1st');
        var nextYear = termType === '3rd' ? year + 1 : year;
        if (nextClass) {
          var fsR = await TIS.getFeeScheduleRow(nextClass, nextTerm, nextYear);
          if (fsR && fsR.ok && fsR.data) {
            var row = fsR.data;
            var bill = 0;
            ['tuition','other_bills_major','other_bills_minor','books','uniform',
             'sportswear','waist_coat','tie','extra_lesson','special_lesson','registration_fee']
              .forEach(function (k) { bill += Number(row[k] || 0); });
            payload.next_term_bill = bill;
          }
        }
      }

      return ok(payload);
    } catch (err) {
      return fail(err && err.message ? err.message : String(err));
    }
  };

  TIS.getSessionalPayload = async function (learnerId, year) {
    try {
      var terms = ['1st', '2nd', '3rd'];
      var perTerm = {};
      for (var i = 0; i < terms.length; i++) {
        var t = terms[i];
        var r = await TIS.getReportPayload(learnerId, t, year);
        if (r && r.ok) perTerm[t] = r.data;
      }
      return ok({ ok: true, year: year, perTerm: perTerm });
    } catch (err) {
      return fail(err && err.message ? err.message : String(err));
    }
  };
window.TIS = window.TIS || {};
  Object.assign(window.TIS, TIS);
  console.log('[TIS] Supabase client ready with', Object.keys(TIS).length, 'methods.');

})();
// ================================================================
// END OF supabase-client.js
// ================================================================
