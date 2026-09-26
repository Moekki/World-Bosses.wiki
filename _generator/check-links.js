// Checks that every wiki link points to an existing page (and heading), and every image exists.
const fs = require('fs'), path = require('path');
const dir = path.resolve(__dirname, '..');
const pages = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
const slug = h => h.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\w\- ]/g, '').trim().replace(/ /g, '-');
const anchors = {};
for (const p of pages) {
  const t = fs.readFileSync(path.join(dir, p), 'utf8');
  anchors[p.replace('.md', '')] = new Set([...t.matchAll(/^#+\s+(.*)$/mg)].map(m => slug(m[1])).concat([...t.matchAll(/<a name="([^"]+)">/g)].map(m => m[1])));
}
let bad = 0;
for (const p of pages) {
  const t = fs.readFileSync(path.join(dir, p), 'utf8');
  for (const m of t.matchAll(/\]\(([^)#\s]+)(?:#([^)\s]+))?\)/g)) {
    const [, target, anchor] = m; if (/^https?:/.test(target)) continue;
    if (!anchors[target]) { console.log(`${p}: missing page ${target}`); bad++; continue; }
    if (anchor && !anchors[target].has(anchor)) { console.log(`${p}: missing heading ${target}#${anchor}`); bad++; }
  }
  for (const m of t.matchAll(/src="([^"]+)"/g)) if (!fs.existsSync(path.join(dir, m[1]))) { console.log(`${p}: missing image ${m[1]}`); bad++; }
}
console.log(bad ? `${bad} problems` : 'all links and images ok');
