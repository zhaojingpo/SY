import { readFileSync } from 'node:fs';
import { parseCalendar } from '../src/tide.js';

const html = readFileSync(new URL('./cal.html', import.meta.url), 'utf8');
const days = parseCalendar(html);

console.log('days parsed:', days.length);
for (const d of days) {
  const t = d.tides.map((x) => `${x.time}${x.kind === 'high' ? '满' : '干'}${x.height}m`).join(' ');
  const g = d.ganhai ? `赶海 ${d.ganhai.start}-${d.ganhai.end} (${d.ganhai.score}分)` : '赶海 -';
  const b = d.brief;
  console.log(
    `${d.date} ${d.lunar ?? '-'} ${d.tideType ?? '-'} ${d.tideStatus ?? '-'} | ${t || '(无潮汐)'} | ${g} | ` +
      `${b.sky ?? '-'} ${b.airTemp ?? '-'}°C 浪${b.waveHeight ?? '-'}m(${b.waveClass ?? '-'}) ${b.windLevel ?? '-'}级 ${b.windDir ?? '-'}`
  );
}
