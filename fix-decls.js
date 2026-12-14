const fs = require('fs');
const file = 'check.js';
let c = fs.readFileSync(file, 'utf8');

// 1) Remove the duplicate `const pop` line (we want only one).
//    We keep the FIRST occurrence and remove any later ones.
const popRe = /^(\s*)const pop\s*=\s*\(popR && popR\.ok\)\s*\?\s*popR\.data\s*:\s*0;\s*$/gm;
let pops = [...c.matchAll(popRe)];
console.log('const pop matches:', pops.length);
if (pops.length > 1) {
  // Remove all but the first
  for (let i = pops.length - 1; i >= 1; i--) {
    const m = pops[i];
    c = c.slice(0, m.index) + c.slice(m.index + m[0].length);
  }
  console.log('Removed ' + (pops.length - 1) + ' duplicate const pop line(s).');
}

// 2) Ensure `ratings`, `subjects`, `scores`, `termRec`, `resume`, `nextClass` are declared
//    right after `const attRaw = ...` in buildTermly.
const attRawRe = /^(\s*)const attRaw\s*=\s*\(attR && attR\.ok\)\s*\?\s*attR\.data\s*:\s*\{\s*opened:\s*0,\s*present:\s*0,\s*absent:\s*0\s*\};\s*$/m;
const attRawMatch = c.match(attRawRe);
if (!attRawMatch) {
  console.log('ERROR: const attRaw line not found. Aborting.');
  process.exit(1);
}
const insertPos = attRawMatch.index + attRawMatch[0].length;

// What we want to add (only the missing ones — check first)
const checks = {
  ratings:   /const\s+ratings\s*=\s*\(ratingsR/,
  subjects:  /const\s+subjects\s*=\s*\(subsR/,
  scores:    /const\s+scores\s*=\s*\(scoresR/,
  termRec:   /const\s+termRec\s*=\s*\(termR/,
  resume:    /const\s+resume\s*=\s*\(resumeR/,
  nextClass: /const\s+nextClass\s*=\s*\(nextClassR/
};
let additions = '';
if (!checks.ratings.test(c))   additions += '\n    const ratings    = (ratingsR && ratingsR.ok) ? ratingsR.data : null;';
if (!checks.subjects.test(c))  additions += '\n    const subjects   = (subsR && subsR.ok) ? subsR.data : [];';
if (!checks.scores.test(c))    additions += '\n    const scores     = (scoresR && scoresR.ok) ? scoresR.data : [];';
if (!checks.termRec.test(c))   additions += '\n    const termRec    = (termR && termR.ok) ? termR.data : null;';
if (!checks.resume.test(c))    additions += '\n    const resume     = (resumeR && resumeR.ok) ? resumeR.data : null;';
if (!checks.nextClass.test(c)) additions += '\n    const nextClass  = (nextClassR && nextClassR.ok) ? nextClassR.data : null;';

if (additions) {
  c = c.slice(0, insertPos) + additions + c.slice(insertPos);
  console.log('Inserted missing declarations:' + additions.split('\n').filter(x=>x.trim()).map(x=>x.trim().split('=')[0].trim()).join(', '));
} else {
  console.log('All declarations already present.');
}

fs.writeFileSync(file, c, 'utf8');
console.log('check.js updated.');
