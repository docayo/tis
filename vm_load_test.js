const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync('supabase-client.js', 'utf8');
let readyMsg = null;
const sandbox = {
  console: { log: (m) => { if (typeof m === 'string' && m.indexOf('[TIS] Supabase client ready') === 0) readyMsg = m; }, error: () => {}, warn: () => {} },
  window: {},
  document: { addEventListener: () => {}, createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {} }), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: { appendChild: () => {} }, head: { appendChild: () => {} } },
  navigator: { userAgent: 'node', language: 'en' },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  location: { href: 'http://localhost/', origin: 'http://localhost' },
  setTimeout: () => {}, clearTimeout: () => {}, setInterval: () => {}, clearInterval: () => {},
  fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
  Promise, Date, Math, JSON, Number, String, Object, Array, RegExp
};
sandbox.window.document = sandbox.document;
sandbox.window.navigator = sandbox.navigator;
sandbox.window.localStorage = sandbox.localStorage;
sandbox.window.location = sandbox.location;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
try { vm.runInContext(code, sandbox, { filename: 'supabase-client.js' }); }
catch (e) { console.log('LOAD ERROR:', e.message); process.exit(1); }
const TIS = sandbox.window.TIS || sandbox.TIS;
if (!TIS) { console.log('NO window.TIS defined'); process.exit(1); }
console.log(readyMsg || '(no ready message)');
console.log('Method count:', Object.keys(TIS).length);
for (const m of ['recordPartPayment','revokeLearnerPaymentSlot','listLearnerPayments','listCustomFees','addCustomFee','deleteCustomFee']) {
  console.log(m + ':', typeof TIS[m]);
}
