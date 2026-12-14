// Usage: bun run_submit.mjs [count] [start]   (default: 3 cases from case 1; "all" runs everything)
import { readFile, writeFile } from 'node:fs/promises';

const data = JSON.parse(await readFile(new URL('./submit_test_data.json', import.meta.url), 'utf8'));
const [countArg = '3', startArg = '1'] = process.argv.slice(2);
const start = Number(startArg) - 1;
const count = countArg === 'all' ? data.length : Number(countArg);
const url = process.env.SUBMIT_URL ?? 'http://localhost:4015/submit';
const results = [];

for (const [i, body] of data.slice(start, start + count).entries()) {
  const no = start + i + 1;
  const began = Date.now();
  let status, response;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    status = res.status;
    const text = await res.text();
    try { response = JSON.parse(text); } catch { response = text; }
  } catch (err) {
    response = String(err);
  }
  const seconds = (Date.now() - began) / 1000;
  results.push({ case: no, status, seconds, request: body, response });
  await writeFile('submit_results.json', JSON.stringify(results, null, 2));
  const summary = response?.overallScore ?? JSON.stringify(response);
  console.log(`case ${no}: status ${status ?? 'failed'}, score ${summary}, ${seconds.toFixed(1)}s`);
}
console.log('Saved to submit_results.json');