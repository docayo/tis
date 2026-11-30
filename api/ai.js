const API_URL = 'https://api.deepseek.com/chat/completions';
const MODEL = 'deepseek-chat'; // DeepSeek V3 model, highly capable for coding

function setCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-tis-dev-key');
}

module.exports = async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'Method not allowed' }); return; }

  // Security Gate
  if (req.headers['x-tis-dev-key'] !== process.env.DEV_AI_KEY) {
    res.status(401).json({ ok: false, error: 'Unauthorized' });
    return;
  }

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    res.status(500).json({ ok: false, error: 'DEEPSEEK_API_KEY missing in Vercel' });
    return;
  }

  const { prompt } = req.body || {};
  if (!prompt) { res.status(400).json({ ok: false, error: 'prompt required' }); return; }

  try {
    const resp = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: 'You are a senior full-stack engineer assisting Dr Ayoola on The Ideal Schools (TIS) codebase. Give complete, copy-paste-ready answers. Prefer full-file replacements over inline patches. Match the existing conventions: PowerShell here-strings for file writes, CommonJS in api/*.js, Supabase client in supabase-client.js, offline CBT in C:\\TIS-CBT. Never truncate code.' },
          { role: 'user', content: prompt }
        ],
        stream: false
      })
    });

    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error?.message || 'DeepSeek error');

    res.status(200).json({ ok: true, text: data.choices[0].message.content });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
};
