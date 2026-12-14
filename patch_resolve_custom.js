const fs = require('fs');
const path = 'app.js';
let txt = fs.readFileSync(path, 'utf8');
const usesCRLF = txt.indexOf('\r\n') !== -1;
let lines = txt.split(/\r?\n/);
function L(i){ return lines[i-1]; }
function assertLine(idx1, needle){ const g=L(idx1); if(g.indexOf(needle)===-1) throw new Error('Guard '+idx1+': ['+g+']'); }

assertLine(767, '} catch (e) {}');
assertLine(846, 'let netBills =');
assertLine(878, 'part_payments: ppList,');
assertLine(911, 'part_payments: [],');

lines.splice(911, 0, "        custom_fees: customList,");
lines.splice(878, 0, "        custom_fees: customList,");
lines[846-1] = lines[846-1].replace(
  'let netBills = t + om + on + bk + uni + sw + wc + ti + el + sl + reg + add - ded;',
  'let netBills = t + om + on + bk + uni + sw + wc + ti + el + sl + reg + add - ded + customTotal;'
);
const customBlock = [
  "",
  "    // Custom labelled fee line items (learner_custom_fees).",
  "    const customList = [];",
  "    let customTotal = 0;",
  "    try {",
  "      const cR = await window.TIS.listCustomFees(learner.id, term.term_type, year);",
  "      if (cR && cR.ok && Array.isArray(cR.data)) {",
  "        cR.data.forEach(function (cf) {",
  "          const amt = num(cf.amount);",
  "          customTotal += amt;",
  "          customList.push({ id: cf.id, label: cf.label, amount: amt });",
  "        });",
  "      }",
  "    } catch (e) {}"
];
lines.splice(767, 0, ...customBlock);

fs.writeFileSync(path, lines.join(usesCRLF ? '\r\n' : '\n'), 'utf8');
console.log('RESOLVE custom patched. New line count:', lines.length);