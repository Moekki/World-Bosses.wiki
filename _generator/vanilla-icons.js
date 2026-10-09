// Renders the inventory icons of vanilla items straight from the Minecraft client jar (and of mod blocks from the mod's
// resource folders, which are searched first): flat items are their item
// texture, blocks are drawn as the isometric 3D icon the inventory shows (block models with elements, face UVs and
// side shading). Used by build.js; needs no npm packages (own zip reader and PNG codec on top of zlib).
const fs = require('fs'), path = require('path'), zlib = require('zlib'), os = require('os');

// ---------------- jar
function findClientJar(mcVersion) {
  if (process.env.MC_CLIENT_JAR) return process.env.MC_CLIENT_JAR;
  const loom = path.join(os.homedir(), '.gradle', 'caches', 'fabric-loom');
  const candidates = [path.join(loom, mcVersion, 'minecraft-client.jar'), path.join(loom, mcVersion, 'minecraft-merged.jar')];
  return candidates.find(f => fs.existsSync(f)) || null;
}

function openZip(file) {
  const buf = fs.readFileSync(file);
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    entries.set(buf.toString('utf8', p + 46, p + 46 + nameLen), { method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return name => {
    const e = entries.get(name); if (!e) return null;
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const data = buf.subarray(start, start + e.size);
    return e.method === 0 ? data : zlib.inflateRawSync(data);
  };
}

// ---------------- png
function decodePng(buf) {
  let p = 8, w, h, depth, type, palette, trns, idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; if (d[12]) throw new Error('interlaced png'); }
    else if (kind === 'PLTE') palette = d;
    else if (kind === 'tRNS') trns = d;
    else if (kind === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const bpp = Math.max(1, channels * depth / 8), stride = Math.ceil(w * channels * depth / 8);
  const rows = Buffer.alloc(stride * h);
  for (let y = 0, q = 0; y < h; y++) {
    const f = raw[q++], row = rows.subarray(y * stride, (y + 1) * stride), prev = y ? rows.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0, b = prev ? prev[x] : 0, c = prev && x >= bpp ? prev[x - bpp] : 0;
      let v = raw[q++];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[x] = v & 255;
    }
  }
  const out = new Uint8Array(w * h * 4);
  const sample = (row, i) => depth === 8 ? row[i] : (row[(i * depth) >> 3] >> (8 - depth - ((i * depth) & 7))) & ((1 << depth) - 1);
  for (let y = 0; y < h; y++) {
    const row = rows.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (type === 6) out.set(row.subarray(x * 4, x * 4 + 4), o);
      else if (type === 2) { out.set(row.subarray(x * 3, x * 3 + 3), o); out[o + 3] = trns && row[x * 3] === trns[1] && row[x * 3 + 1] === trns[3] && row[x * 3 + 2] === trns[5] ? 0 : 255; }
      else if (type === 4) { out[o] = out[o + 1] = out[o + 2] = row[x * 2]; out[o + 3] = row[x * 2 + 1]; }
      else if (type === 0) { const i = sample(row, x), g = i * 255 / ((1 << depth) - 1); out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = trns && i === trns.readUInt16BE(0) ? 0 : 255; }
      else { const i = sample(row, x); out.set(palette.subarray(i * 3, i * 3 + 3), o); out[o + 3] = trns && i < trns.length ? trns[i] : 255; }
    }
  }
  return { w, h, data: out };
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = b => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function encodePng({ w, h, data }) {
  const chunk = (kind, d) => { const out = Buffer.alloc(12 + d.length); out.writeUInt32BE(d.length, 0); out.write(kind, 4, 'ascii'); d.copy(out, 8); out.writeUInt32BE(crc32(out.subarray(4, 8 + d.length)), 8 + d.length); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------- vector math
const rad = d => d * Math.PI / 180;
const rotX = (v, a) => [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)];
const rotY = (v, a) => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];
const rotZ = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]];
const ROT = { x: rotX, y: rotY, z: rotZ };
const add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]), mul = (a, s) => a.map(x => x * s);

// ---------------- renderer
const SIZE = 64; // output pixels; the inventory slot is 16 GUI pixels
const SHADE = { up: 1, down: 0.5, north: 0.8, south: 0.8, east: 0.6, west: 0.6 };

function createRenderer(jarFile, resourceDirs = []) {
  const jar = openZip(jarFile);
  const zip = name => { for (const d of resourceDirs) { const f = path.join(d, name); if (fs.existsSync(f)) return fs.readFileSync(f); } return jar(name); };
  const json = name => { const b = zip(name); return b ? JSON.parse(b.toString('utf8')) : null; };
  const lang = json('assets/minecraft/lang/en_us.json') || {};
  const texCache = new Map();
  const texture = ref => {
    const [ns, p] = ref.includes(':') ? ref.split(':') : ['minecraft', ref];
    const key = `assets/${ns}/textures/${p}.png`;
    if (!texCache.has(key)) {
      const b = zip(key); let t = b ? decodePng(b) : null;
      if (t && t.h > t.w && zip(key + '.mcmeta')) t = { w: t.w, h: t.w, data: t.data.subarray(0, t.w * t.w * 4) }; // first animation frame
      texCache.set(key, t);
    }
    return texCache.get(key);
  };
  const model = ref => {
    const [ns, p] = ref.includes(':') ? ref.split(':') : ['minecraft', ref];
    const m = json(`assets/${ns}/models/${p}.json`); if (!m) return null;
    const parent = m.parent ? model(m.parent) : null;
    if (m.parent === 'builtin/generated' || (parent && parent.generated)) m.generated = true;
    return { generated: !!m.generated, elements: m.elements || parent?.elements, textures: { ...(parent?.textures || {}), ...(m.textures || {}) },
      display: { ...(parent?.display || {}), ...(m.display || {}) } };
  };
  const resolveTex = (textures, ref) => {
    let r = ref && !ref.startsWith('#') && textures[ref] ? '#' + ref : ref, n = 0; // "texture": "all" also names a variable
    while (r && r.startsWith('#') && n++ < 10) r = textures[r.slice(1)];
    return r;
  };

  // the inventory model of an item: first plain model of its item definition, or a special renderer
  function itemModel(def) {
    if (!def) return null;
    if (def.type === 'minecraft:model') return { model: def.model };
    if (def.type === 'minecraft:special') return { special: def.model, base: def.base };
    const gui = def.cases?.find(c => [].concat(c.when).includes('gui'));
    if (gui) return itemModel(gui.model);
    for (const k of ['on_false', 'fallback']) if (def[k]) return itemModel(def[k]);
    if (def.entries?.length) return itemModel(def.entries[0].model);
    if (def.cases?.length) return itemModel(def.cases[0].model);
    return null;
  }

  function flat(textures) {
    const img = { w: SIZE, h: SIZE, data: new Uint8Array(SIZE * SIZE * 4) };
    for (let i = 0; textures[`layer${i}`]; i++) {
      const t = texture(textures[`layer${i}`]); if (!t) continue;
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const s = ((Math.floor(y * t.h / SIZE) * t.w) + Math.floor(x * t.w / SIZE)) * 4, o = (y * SIZE + x) * 4, a = t.data[s + 3] / 255;
        for (let c = 0; c < 3; c++) img.data[o + c] = t.data[s + c] * a + img.data[o + c] * (1 - a);
        img.data[o + 3] = Math.max(img.data[o + 3], t.data[s + 3]);
      }
    }
    return img;
  }

  // faces: { dir, origin, U, V (model units 0..16), tex, uv [u1,v1,u2,v2] in 0..16 or texture pixels (px: true), rotation }
  function elementFaces(el, textures) {
    const [x1, y1, z1] = el.from, [x2, y2, z2] = el.to, dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
    const geo = {
      north: [[x2, y2, z1], [-dx, 0, 0], [0, -dy, 0], [16 - x2, 16 - y2, 16 - x1, 16 - y1]],
      south: [[x1, y2, z2], [dx, 0, 0], [0, -dy, 0], [x1, 16 - y2, x2, 16 - y1]],
      west: [[x1, y2, z1], [0, 0, dz], [0, -dy, 0], [z1, 16 - y2, z2, 16 - y1]],
      east: [[x2, y2, z2], [0, 0, -dz], [0, -dy, 0], [16 - z2, 16 - y2, 16 - z1, 16 - y1]],
      up: [[x1, y2, z1], [dx, 0, 0], [0, 0, dz], [x1, z1, x2, z2]],
      down: [[x1, y1, z2], [dx, 0, 0], [0, 0, -dz], [x1, 16 - z2, x2, 16 - z1]],
    };
    const faces = [];
    for (const [dir, f] of Object.entries(el.faces || {})) {
      let [origin, U, V, defUv] = geo[dir];
      const r = el.rotation;
      if (r && r.angle) {
        const rot = v => ROT[r.axis](v, rad(r.angle));
        const o = r.origin; origin = add(rot(sub(origin, o)), o); U = rot(U); V = rot(V);
      }
      faces.push({ dir, origin, U, V, tex: texture(resolveTex(textures, f.texture) || ''), uv: f.uv || defUv, px: el.px, rotation: f.rotation || 0, shade: el.shade !== false });
    }
    return faces;
  }

  function render3d(faces, gui) {
    const t = gui?.translation || [0, 0, 0], r = gui?.rotation || [0, 0, 0], s = gui?.scale || [1, 1, 1];
    const tf = p => { // model units -> GUI pixels, y down, z towards the viewer
      let v = [(p[0] - 8) * s[0], (p[1] - 8) * s[1], (p[2] - 8) * s[2]];
      v = rotX(rotY(rotZ(v, rad(r[2])), -rad(r[1])), rad(r[0]));
      v = add(v, t);
      return [8 + v[0], 8 - v[1], v[2]];
    };
    const k = SIZE / 16, img = { w: SIZE, h: SIZE, data: new Uint8Array(SIZE * SIZE * 4) }, depth = new Float32Array(SIZE * SIZE).fill(-Infinity);
    for (const f of faces) {
      if (!f.tex) continue;
      const o = tf(f.origin), a = sub(tf(add(f.origin, f.U)), o), b = sub(tf(add(f.origin, f.V)), o);
      if (a[0] * b[1] - a[1] * b[0] <= 0) continue; // back face (screen y is down)
      const det = a[0] * b[1] - a[1] * b[0];
      const xs = [o[0], o[0] + a[0], o[0] + b[0], o[0] + a[0] + b[0]], ys = [o[1], o[1] + a[1], o[1] + b[1], o[1] + a[1] + b[1]];
      const px0 = Math.max(0, Math.floor(Math.min(...xs) * k)), px1 = Math.min(SIZE - 1, Math.ceil(Math.max(...xs) * k));
      const py0 = Math.max(0, Math.floor(Math.min(...ys) * k)), py1 = Math.min(SIZE - 1, Math.ceil(Math.max(...ys) * k));
      const scale = f.px ? 1 : f.tex.w / 16, light = f.shade ? SHADE[f.dir] : 1;
      for (let py = py0; py <= py1; py++) for (let px = px0; px <= px1; px++) {
        const gx = (px + 0.5) / k - o[0], gy = (py + 0.5) / k - o[1];
        let u = (gx * b[1] - gy * b[0]) / det, v = (a[0] * gy - a[1] * gx) / det;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const z = o[2] + u * a[2] + v * b[2], i = py * SIZE + px;
        if (z <= depth[i]) continue;
        for (let n = 0; n < f.rotation / 90; n++) [u, v] = [v, 1 - u];
        const tu = (f.uv[0] + u * (f.uv[2] - f.uv[0])) * scale, tv = (f.uv[1] + v * (f.uv[3] - f.uv[1])) * scale;
        const sx = Math.min(f.tex.w - 1, Math.max(0, Math.floor(tu - (f.uv[2] < f.uv[0] ? 1e-4 : -1e-4)))), sy = Math.min(f.tex.h - 1, Math.max(0, Math.floor(tv - (f.uv[3] < f.uv[1] ? 1e-4 : -1e-4))));
        const s4 = (sy * f.tex.w + sx) * 4;
        if (f.tex.data[s4 + 3] < 26) continue;
        depth[i] = z;
        for (let c = 0; c < 3; c++) img.data[i * 4 + c] = Math.round(f.tex.data[s4 + c] * light);
        img.data[i * 4 + 3] = 255;
      }
    }
    return img;
  }

  // entity-model boxes for the special item renderers, uv in texture pixels like vanilla ModelPart boxes
  function box(from, to, u0, v0, tex, skip = []) {
    const [dx, dy, dz] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const faces = {
      up: { uv: [u0 + dz, v0, u0 + dz + dx, v0 + dz] }, down: { uv: [u0 + dz + dx, v0 + dz, u0 + dz + 2 * dx, v0] },
      east: { uv: [u0, v0 + dz, u0 + dz, v0 + dz + dy] }, south: { uv: [u0 + dz, v0 + dz, u0 + dz + dx, v0 + dz + dy] },
      west: { uv: [u0 + dz + dx, v0 + dz, u0 + 2 * dz + dx, v0 + dz + dy] }, north: { uv: [u0 + 2 * dz + dx, v0 + dz, u0 + 2 * dz + 2 * dx, v0 + dz + dy] },
    };
    for (const s of skip) delete faces[s];
    for (const f of Object.values(faces)) f.texture = '#t';
    return elementFaces({ from, to, faces, px: true }, { t: tex });
  }
  const SKULL_TEXTURES = { skeleton: 'entity/skeleton/skeleton', wither_skeleton: 'entity/skeleton/wither_skeleton', zombie: 'entity/zombie/zombie', creeper: 'entity/creeper/creeper' };
  function special(spec, base) {
    const display = model(base)?.display?.gui;
    if (spec.type === 'minecraft:head' && SKULL_TEXTURES[spec.kind])
      return render3d(box([4, 4, 4], [12, 12, 12], 0, 0, SKULL_TEXTURES[spec.kind]), { ...display, translation: [0, 0, 0], scale: [1.2, 1.2, 1.2] });
    if (spec.type === 'minecraft:shield')
      return render3d(box([2, -3, 7.5], [14, 19, 8.5], 0, 0, 'entity/shield/shield_base_nopattern'), { ...display, translation: [0, 0, 0] });
    return null;
  }

  function render(id) {
    const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id];
    const im = itemModel(json(`assets/${ns}/items/${p}.json`)?.model);
    if (!im) return null;
    let img = null;
    if (im.special) img = special(im.special, im.base);
    else {
      const m = model(im.model); if (!m) return null;
      if (m.generated) img = flat(m.textures);
      else if (m.elements) img = render3d(m.elements.flatMap(e => elementFaces(e, m.textures)), m.display.gui);
    }
    return img && img.data.some((x, i) => i % 4 === 3 && x) ? encodePng(img) : null;
  }
  const name = id => { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id]; return lang[`item.${ns}.${p}`] || lang[`block.${ns}.${p}`] || null; };
  // first item of an item tag, as the icon that stands for "any ..."
  const tagItem = tag => {
    const t = tag.replace('#', ''), [ns, p] = t.includes(':') ? t.split(':') : ['minecraft', t];
    const first = json(`data/${ns}/tags/item/${p}.json`)?.values?.[0];
    const v = typeof first === 'object' ? first?.id : first;
    return !v ? null : v.startsWith('#') ? tagItem(v) : v;
  };
  return { render, name, tagItem };
}

const blankPng = () => encodePng({ w: SIZE, h: SIZE, data: new Uint8Array(SIZE * SIZE * 4) });
module.exports = { findClientJar, createRenderer, blankPng };

// node _generator/vanilla-icons.js <out dir> <item id>... renders single icons for checking
if (require.main === module) {
  const jar = findClientJar(process.env.MC_VERSION || '26.3');
  const r = createRenderer(jar), out = process.argv[2];
  fs.mkdirSync(out, { recursive: true });
  for (const id of process.argv.slice(3)) { const png = r.render(id); if (png) fs.writeFileSync(path.join(out, id.replace(/.*:/, '') + '.png'), png); console.log(id, png ? 'ok' : 'NO ICON', r.name(id)); }
}
