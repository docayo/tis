const fs = require('fs');
const path = 'supabase-client.js';
let txt = fs.readFileSync(path, 'utf8');
const usesCRLF = txt.indexOf('\r\n') !== -1;
const lines = txt.split(/\r?\n/);
function assertLine(idx1, needle) {
  const got = (lines[idx1-1] || '');
  if (got.indexOf(needle) === -1) throw new Error('Guard failed at ' + idx1 + ': [' + got + ']');
}
assertLine(1030, '};');
assertLine(1016, 'TIS.listLearnerPayments');

const added = [
  "",
  "  // Custom labelled fee line items per learner/term.",
  "  TIS.listCustomFees = async function (learnerId, termType, year) {",
  "    try {",
  "      const sb = await loadSdk();",
  "      const { data, error } = await sb",
  "        .from('learner_custom_fees')",
  "        .select('id, label, amount, created_at')",
  "        .eq('learner_id', learnerId)",
  "        .eq('term_type', termType)",
  "        .eq('year', year)",
  "        .order('created_at', { ascending: true })",
  "        .order('id', { ascending: true });",
  "      if (error) return fail(error.message);",
  "      return ok(data || []);",
  "    } catch (err) { return fail(err && err.message ? err.message : String(err)); }",
  "  };",
  "",
  "  TIS.addCustomFee = async function (learnerId, termType, year, label, amount) {",
  "    try {",
  "      const lbl = String(label || '').trim();",
  "      const amt = Number(String(amount).replace(/[^0-9.\\-]/g, '')) || 0;",
  "      if (!lbl) return fail('Label is required.');",
  "      if (amt <= 0) return fail('Amount must be greater than zero.');",
  "      const sb = await loadSdk();",
  "      const { data, error } = await sb",
  "        .from('learner_custom_fees')",
  "        .insert({",
  "          learner_id: learnerId,",
  "          term_type: termType,",
  "          year: year,",
  "          label: lbl.slice(0, 120),",
  "          amount: amt",
  "        })",
  "        .select()",
  "        .single();",
  "      if (error) return fail(error.message);",
  "      return ok(data);",
  "    } catch (err) { return fail(err && err.message ? err.message : String(err)); }",
  "  };",
  "",
  "  TIS.deleteCustomFee = async function (id) {",
  "    try {",
  "      const sb = await loadSdk();",
  "      const { error } = await sb.from('learner_custom_fees').delete().eq('id', id);",
  "      if (error) return fail(error.message);",
  "      return ok({ id: id });",
  "    } catch (err) { return fail(err && err.message ? err.message : String(err)); }",
  "  };"
];

lines.splice(1030, 0, ...added);
fs.writeFileSync(path, lines.join(usesCRLF ? '\r\n' : '\n'), 'utf8');
console.log('CUSTOM METHODS added. New line count:', lines.length);