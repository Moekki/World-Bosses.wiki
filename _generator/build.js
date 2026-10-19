// Builds the data-driven pages of the World Bosses wiki straight from the mod: boss pages (codex texts + config
// values), all recipes, raid cache loot, advancements, gear stats and the full config reference. Hand-written pages
// are not touched. Re-run after changing the mod so the wiki stays in sync.
//
// usage: node _generator/build.js <path to the world-bosses mod checkout> [path to a generated run/config folder]
// The config folder defaults to <mod>/run/config; start the game or a server once so the files exist.
const fs = require('fs'), path = require('path');
const MOD = process.argv[2];
if (!MOD) { console.error('usage: node _generator/build.js <mod dir> [config dir]'); process.exit(1); }
const CONFIG = process.argv[3] || path.join(MOD, 'run', 'config');
const WIKI = path.resolve(__dirname, '..');
const RES = path.join(MOD, 'src', 'main', 'resources');
const ASSETS = path.join(RES, 'assets', 'worldbosses');
const DATA = path.join(RES, 'data', 'worldbosses');

const read = f => fs.readFileSync(f, 'utf8');
const readJson = f => JSON.parse(read(f));
const stripComments = t => t.replace(/^\s*\/\/.*$/mg, '');
const LANG = readJson(path.join(ASSETS, 'lang', 'en_us.json'));
const MC_VERSION = (read(path.join(MOD, 'gradle.properties')).match(/^minecraft_version=(.+)$/m) || [])[1]?.trim();
const VANILLA_JAR = require('./vanilla-icons').findClientJar(MC_VERSION);
const VANILLA = VANILLA_JAR ? require('./vanilla-icons').createRenderer(VANILLA_JAR, [RES]) : null;
if (!VANILLA) console.warn(`no Minecraft ${MC_VERSION} client jar found (set MC_CLIENT_JAR) - vanilla items get no icons`);
const CFG_TEXT = read(path.join(CONFIG, 'worldbosses.json'));
const CFG = JSON.parse(stripComments(CFG_TEXT));
const write = (name, text) => { fs.writeFileSync(path.join(WIKI, name + '.md'), text.trim() + '\n'); console.log('wrote', name); };
// the footer names the mod version the pages were generated from
const MOD_VERSION = (read(path.join(MOD, 'gradle.properties')).match(/^mod_version=(.+)$/m) || [])[1]?.trim();
write('_Footer', `World Bosses wiki · written for version ${MOD_VERSION} · boss values are the defaults and can be changed by the server owner`);

// ---------------- config comments, parsed from ConfigComments.java
const COMMENTS = {};
for (const m of read(path.join(MOD, 'src/main/java/com/mki/worldbosses/config/ConfigComments.java')).matchAll(/put\("([^"]+)",\s*"((?:[^"\\]|\\.)*)"\)/g)) COMMENTS[m[1]] = m[2].replace(/\\"/g, '"');
const comment = (section, key) => COMMENTS[`${section}.${key}`] ?? COMMENTS[key] ?? '';

// ---------------- names and icons
const humanize = id => id.split(':').pop().split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
function nameOf(id) {
  const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id];
  return LANG[`item.${ns}.${p}`] || LANG[`block.${ns}.${p}`] || LANG[`entity.${ns}.${p}`] || (ns === 'minecraft' && VANILLA?.name(id)) || humanize(p);
}
const ICON_DIR = path.join(ASSETS, 'textures', 'item');
// icons without an item texture are rendered from the item models, only for the items the pages use: vanilla items
// from the client jar into images/vanilla, mod blocks into images/blocks
const VANILLA_DIR = path.join(WIKI, 'images', 'vanilla'), BLOCK_DIR = path.join(WIKI, 'images', 'blocks');
const isVanilla = id => id.startsWith('minecraft:') || !id.includes(':');
const hasItemTexture = id => id.startsWith('worldbosses:') && fs.existsSync(path.join(ICON_DIR, id.split(':')[1] + '.png'));
const renderedIcons = new Map();
function renderedIcon(id) {
  if (!VANILLA) return false;
  const full = isVanilla(id) ? 'minecraft:' + id.replace(/^minecraft:/, '') : id;
  if (!renderedIcons.has(full)) {
    const png = VANILLA.render(full);
    if (png) fs.writeFileSync(path.join(isVanilla(id) ? VANILLA_DIR : BLOCK_DIR, full.split(':')[1] + '.png'), png); else console.warn('no icon for', id);
    renderedIcons.set(full, !!png);
  }
  return renderedIcons.get(full);
}
const hasIcon = id => hasItemTexture(id) || ((isVanilla(id) || id.startsWith('worldbosses:')) && renderedIcon(id));
const iconSrc = id => isVanilla(id) ? `images/vanilla/${id.replace(/^minecraft:/, '')}.png`
  : `images/${hasItemTexture(id) ? 'items' : 'blocks'}/${id.split(':')[1]}.png`;
function icon(id, size = 32, title = nameOf(id)) {
  return hasIcon(id) ? `<img src="${iconSrc(id)}" width="${size}" height="${size}" alt="${title}" title="${title}">` : '';
}
const itemLabel = id => `${icon(id, 32).replace('<img ', '<img align="middle" ')} ${nameOf(id)}`.trim();
function copyIcons() {
  if (VANILLA) for (const d of [VANILLA_DIR, BLOCK_DIR]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.writeFileSync(path.join(WIKI, 'images', 'empty.png'), require('./vanilla-icons').blankPng());
  const out = path.join(WIKI, 'images', 'items'); fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(ICON_DIR)) if (f.endsWith('.png') && !f.includes('palette')) fs.copyFileSync(path.join(ICON_DIR, f), path.join(out, f));
}
const ingredientName = ing => {
  if (typeof ing === 'string') return ing.startsWith('#') ? `any ${humanize(ing.slice(1))}` : nameOf(ing);
  if (Array.isArray(ing)) return ing.map(ingredientName).join(' or ');
  if (ing.item) return nameOf(ing.item);
  if (ing.tag) return `any ${humanize(ing.tag)}`;
  return '?';
};
const ingredientCell = ing => {
  const item = typeof ing === 'string' && !ing.startsWith('#') ? ing : ing?.item;
  if (item && hasIcon(item)) return icon(item, 40);
  const tag = typeof ing === 'string' && ing.startsWith('#') ? ing : ing?.tag && '#' + ing.tag;
  const tagItem = tag && VANILLA?.tagItem(tag);
  if (tagItem && hasIcon(tagItem)) return `${icon(tagItem, 40, ingredientName(ing))}<br><sub>any</sub>`;
  return `<sub>${ingredientName(ing)}</sub>`;
};

// ---------------- recipes
const EMPTY_SLOT = '<img src="images/empty.png" width="40" height="40" alt="">';
const RECIPES = fs.readdirSync(path.join(DATA, 'recipe')).map(f => ({ id: f.replace('.json', ''), ...readJson(path.join(DATA, 'recipe', f)) }));
const resultId = r => typeof r.result === 'string' ? r.result : r.result?.id;
function recipeHtml(r) {
  const out = resultId(r);
  if (r.type === 'minecraft:crafting_shaped') {
    const rows = r.pattern.map(row => row.padEnd(3, ' '));
    const cells = rows.map(row => '<tr>' + [...row].map(ch => `<td align="center">${ch === ' ' ? EMPTY_SLOT : ingredientCell(r.key[ch])}</td>`).join('') + '</tr>').join('');
    const count = r.result.count > 1 ? ` ×${r.result.count}` : '';
    return `<table><tr><td><table>${cells}</table></td><td>➜</td><td align="center">${icon(out, 48)}<br><b>${nameOf(out)}</b>${count}</td></tr></table>`;
  }
  if (r.type === 'minecraft:crafting_shapeless') {
    const count = r.result.count > 1 ? ` ×${r.result.count}` : '';
    return `<table><tr><td>${r.ingredients.map(ingredientCell).join(' + ')}</td><td>➜</td><td align="center">${icon(out, 48)}<br><b>${nameOf(out)}</b>${count}</td></tr></table>`;
  }
  if (r.type === 'minecraft:smithing_transform' || r.type === 'worldbosses:shadowbreaker_smithing') {
    const base = r.type === 'worldbosses:shadowbreaker_smithing' ? `${ingredientCell(r.base)}<br><sub>at +5</sub>` : ingredientCell(r.base);
    return `<table><tr><td align="center">${ingredientCell(r.template)}</td><td>+</td><td align="center">${base}</td><td>+</td><td align="center">${ingredientCell(r.addition)}</td><td>➜</td><td align="center">${icon(out, 48)}<br><b>${nameOf(out)}</b></td></tr></table>`;
  }
  if (r.type === 'worldbosses:gear_upgrade') {
    return `<table><tr><td align="center">${ingredientCell(r.template)}</td><td>+</td><td align="center"><sub>Worldbreaker or Shadowbreaker gear</sub></td><td>+</td><td align="center">${ingredientCell(r.addition)}</td><td>➜</td><td align="center"><sub>same gear, one level higher</sub></td></tr></table>`;
  }
  if (COOKING[r.type]) {
    return `<table><tr><td align="center">${ingredientCell(r.ingredient)}</td><td>➜</td><td align="center">${icon(out, 48)}<br><b>${nameOf(out)}</b></td></tr></table>`;
  }
  return `<sub>(${r.type})</sub>`;
}
const COOKING = { 'minecraft:smelting': 'Furnace', 'minecraft:smoking': 'Smoker', 'minecraft:campfire_cooking': 'Campfire', 'minecraft:blasting': 'Blast Furnace' };
const recipeFor = id => RECIPES.find(r => resultId(r) === id);
const recipeTitle = r => r.type === 'worldbosses:gear_upgrade' ? 'Gear upgrade (+1 to +5)' : nameOf(resultId(r));

// ---------------- boss data
const OVERWORLD = [
  { key: 'sylvaron', page: 'Sylvaron', shrine: 'Overworld Shrine', offering: 'worldbosses:verdant_heart', element: 'worldbosses:verdant_element', cache: 'verdant_raid_cache', shard: 'worldbosses:sylvaron_shard', adv: 'rootbreaker' },
  { key: 'aureon', page: 'Aureon', shrine: 'Overworld Shrine', offering: 'worldbosses:storm_sigil', element: 'worldbosses:storm_element', cache: 'storm_raid_cache', shard: 'worldbosses:aureon_shard', adv: 'stormbound_victor' },
  { key: 'nekhraz', page: 'Nekhraz', shrine: 'Overworld Shrine', offering: 'worldbosses:sunken_scarab', element: 'worldbosses:dune_element', cache: 'dune_raid_cache', shard: 'worldbosses:nekhraz_shard', adv: 'dune_devourer' },
  { key: 'varkhul', page: 'Varkhul', shrine: 'Nether Shrine', offering: 'worldbosses:molten_war_core', element: 'worldbosses:infernal_element', cache: 'infernal_raid_cache', shard: 'worldbosses:varkhul_shard', adv: 'infernal_conqueror' },
  { key: 'morvath', page: 'Morvath', shrine: 'Nether Shrine', offering: 'worldbosses:eclipse_soulstone', element: 'worldbosses:soul_element', cache: 'soul_raid_cache', shard: 'worldbosses:morvath_shard', adv: 'soul_eclipse_survivor' },
  { key: 'elyndra', page: 'Elyndra', shrine: 'End Shrine', offering: 'worldbosses:shattered_void_crown', element: 'worldbosses:void_element', cache: 'void_raid_cache', shard: 'worldbosses:elyndra_shard', adv: 'void_ascendant' },
  { key: 'astrael', page: 'Astrael', shrine: 'Primordial Nexus', offering: 'worldbosses:primordial_keystone', element: 'worldbosses:primordial_core', cache: 'primordial_raid_cache', shard: 'worldbosses:astrael_shard', adv: 'worldbreakers_end' },
];
const REALM = [
  { key: 'shadow_king', cfg: 'shadowKing', page: 'Shadow-King', layer: 'Umbral Depths', sigil: 'worldbosses:umbral_sigil', altar: 'Shadow Altar', cache: 'umbral_raid_cache', trophy: 'worldbosses:shadow_crown', soul: 'worldbosses:shadow_soul_shard' },
  { key: 'dragon_mother', cfg: 'dragonMother', page: 'Dragon-Mother', layer: 'Shattered Meadows', sigil: 'worldbosses:dragon_sigil', altar: 'Dragon Altar', cache: 'dragon_raid_cache', trophy: 'worldbosses:terranite_dragon_egg', soul: 'worldbosses:dragon_soul_shard' },
  { key: 'storm_griffin', cfg: 'stormGriffin', page: 'Storm-Griffin', layer: 'Celestial Heights', sigil: 'worldbosses:sky_sigil', altar: 'Sky Altar', cache: 'griffin_raid_cache', trophy: 'worldbosses:griffin_feather', soul: 'worldbosses:storm_soul_shard' },
  { key: 'shadow_weaver', cfg: 'shadowWeaver', page: 'Shadow-Weaver', layer: 'Shadowed Reach', sigil: 'worldbosses:void_sigil', altar: 'Weaver Altar', cache: 'weaver_raid_cache', trophy: 'worldbosses:weaver_spindle', soul: null },
];
const codex = (id, k) => LANG[`gui.worldbosses.codex.${id}.${k}`] || '';
const hearts = hp => `${hp} (${Math.round(hp / 2)} ❤)`;
const pretty = k => k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
const biomeName = b => b.startsWith('#') ? (LANG[`gui.worldbosses.codex.biome_tag.${b.slice(1).replace(':', '.').replace('/', '.')}`] || `all ${humanize(b.slice(1))}`) : humanize(b);
const advTitle = id => LANG[`advancements.worldbosses.${id}.title`] || id;

function statTable(c, realm = false) {
  const rows = [['Health', hearts(c.maxHealth)], ['Melee damage', c.attackDamage], ['Armor', c.armor], ['Movement speed', c.movementSpeed],
    ['Knockback resistance', `${Math.round(c.knockbackResistance * 100)}%`], ['XP reward', c.xpReward], ['Follow range', `${c.followRange} blocks`]];
  if (!realm && c.ritualDurationSeconds !== undefined) rows.push(['Ritual duration', `${c.ritualDurationSeconds} s`]);
  if (!realm && c.shrineCooldownSeconds !== undefined) rows.push(['Shrine cooldown', `${c.shrineCooldownSeconds} s`]);
  if (c.participantRewardRadius !== undefined) rows.push(['Reward radius', `${c.participantRewardRadius} blocks`]);
  return '| Stat | Value |\n|---|---|\n' + rows.filter(r => r[1] !== undefined).map(r => `| ${r[0]} | ${r[1]} |`).join('\n');
}
function scalingText(s) {
  if (!s || !s.enabled) return 'Raid scaling is turned off for this boss.';
  return `With more than ${s.basePlayerCount} active player${s.basePlayerCount > 1 ? 's' : ''} the boss grows stronger: **+${s.healthPerExtraPlayerPercent}% health** and **+${s.damagePerExtraPlayerPercent}% damage** for every extra player, counted up to ${s.maxScaledPlayers} players. Players count as active while they fought within ${s.activeParticipantRadius} blocks in the last ${s.activeParticipantTimeoutSeconds} seconds.`;
}
function phaseTable(p) {
  if (!p || !p.enabled) return '';
  const r = [`| Phase | Starts at | Boss bar | Skill cooldowns | Damage |`, `|---|---|---|---|---|`,
    `| 1 | 100% health | ${p.phase1BossBarColor.toLowerCase()} | normal | normal |`,
    `| 2 | ${p.phase2HealthPercent}% health | ${p.phase2BossBarColor.toLowerCase()} | ×${p.phase2CooldownMultiplier} | ×${p.phase2DamageMultiplier} |`,
    `| 3 | ${p.phase3HealthPercent}% health | ${p.phase3BossBarColor.toLowerCase()} | ×${p.phase3CooldownMultiplier} | ×${p.phase3DamageMultiplier} |`];
  const msgs = [p.phase2Message, p.phase3Message].filter(Boolean).map(m => `> *${m}*`).join('\n>\n');
  return r.join('\n') + (msgs ? '\n\n' + msgs : '');
}
const SKILL_DETAIL_KEYS = [['damage', v => `${v} damage`], ['damagePerTick', v => `${v} damage per tick`], ['radius', v => `${v} blocks`],
  ['poisonDurationSeconds', v => `poison ${v} s`], ['slownessDurationSeconds', v => `slowness ${v} s`], ['weaknessDurationSeconds', v => `weakness ${v} s`],
  ['blindnessDurationSeconds', v => `blindness ${v} s`], ['darknessDurationSeconds', v => `darkness ${v} s`], ['witherDurationSeconds', v => `wither ${v} s`],
  ['levitationDurationSeconds', v => `levitation ${v} s`], ['fireSeconds', v => `burning ${v} s`], ['healAmount', v => `heals ${v}`], ['durationSeconds', v => `lasts ${v} s`]];
function skills(c) {
  const rows = [];
  for (const [k, v] of Object.entries(c)) {
    if (!v || typeof v !== 'object' || Array.isArray(v) || !('cooldownSeconds' in v)) continue;
    const text = (COMMENTS[`boss.${k}`] || '').replace(/^[A-Z][a-z]+: /, '').replace(/^./, ch => ch.toUpperCase());
    const details = SKILL_DETAIL_KEYS.filter(([key]) => v[key] !== undefined && v[key] !== 0).map(([key, f]) => f(v[key])).join(', ');
    rows.push(`| **${pretty(k)}**${v.enabled === false ? ' *(off)*' : ''} | ${text} | ${v.cooldownSeconds} s | ${details || '–'} |`);
  }
  return rows.length ? '| Skill | What it does | Cooldown | Details |\n|---|---|---|---|\n' + rows.join('\n') : '';
}
function cacheSummary(cache) {
  return `[${nameOf('worldbosses:' + cache)}](Raid-Caches#${nameOf('worldbosses:' + cache).toLowerCase().replace(/ /g, '-')})`;
}

// ---------------- pages
function overworldBossPages() {
  const portal = CFG.worldbreakerPortal || {};
  for (const b of OVERWORLD) {
    const c = CFG[b.key], id = b.key;
    const biomes = c.spawnRules?.enabled && c.spawnRules.allowedBiomes?.length ? c.spawnRules.allowedBiomes.map(biomeName).join(', ') : 'any biome';
    const offeringRecipe = recipeFor(b.offering);
    const extra = b.key === 'astrael'
      ? `- ${itemLabel('worldbosses:primordial_spark')} ×${portal.sparksPerAstraelKill ?? 1} – lights the [Worldbreaker portal](The-Worldbreaker-Realm#opening-the-portal)\n- ${itemLabel('worldbosses:worldbreaker_fragment')} – for the [Worldbreaker Upgrade Template](Gear-and-Upgrades)`
      : `- ${itemLabel('worldbosses:worldbreaker_dust')} ×${portal.dustPerBossMin ?? 2}–${portal.dustPerBossMax ?? 4} – for the [Worldbreaker portal](The-Worldbreaker-Realm#opening-the-portal)`;
    write(b.page, `
# ${icon(b.shard, 32)} ${codex(id, 'title')} – ${codex(id, 'subtitle')}

*${codex(id, 'lore')}*

**Element:** ${codex(id, 'element')}

## Summoning
| | |
|---|---|
| Shrine | ${b.shrine} |
| Offering | ${itemLabel(b.offering)} |
| Where | ${b.shrine === 'Primordial Nexus' ? 'the Primordial Nexus in the Overworld' : biomes} |

${b.key === 'astrael' ? 'The Primordial Keystone is made from the six elemental rewards – every other boss must fall first.' : `Put the offering into the shrine and start the ritual. See [Shrines and Rituals](Shrines-and-Rituals).`}

${offeringRecipe ? `**Offering recipe**\n\n${recipeHtml(offeringRecipe)}` : ''}

## Stats
${statTable(c)}

Health and damage above are for one player. ${scalingText(c.raidScaling)}

## Phases
${phaseTable(c.phases)}

## Abilities
${codex(id, 'abilities')}

${skills(c)}

## Rewards
Every player who fought within ${c.participantRewardRadius} blocks gets:
- ${itemLabel(b.element)}
- ${cacheSummary(b.cache)}
${extra}
- ${c.xpReward} XP

The ${nameOf(b.shard)} does not drop from the boss itself: it only comes out of a ${nameOf('worldbosses:' + b.cache)} that rolls rare, epic or legendary.

Advancements: **${advTitle(b.adv)}**, plus the challenges **${advTitle(b.adv + '_speed')}** (win within 5 minutes of the summoning) and **${advTitle(b.adv + '_unarmored')}** (never wear armor during the fight). See [Advancements](Advancements).

---
[← All bosses](Bosses)
`);
  }
}

function realmBossPages() {
  for (const b of REALM) {
    const c = CFG[b.cfg] || {};
    const sigilRecipe = recipeFor(b.sigil);
    write(b.page, `
# ${icon(b.trophy, 32)} ${codex(b.key, 'title')} – ${codex(b.key, 'subtitle')}

*${codex(b.key, 'lore')}*

**Element:** ${codex(b.key, 'element')}

## Summoning
${codex(b.key, 'summoning')}

| | |
|---|---|
| Layer | ${b.layer} |
| Altar | ${b.altar} |
| Sigil | ${itemLabel(b.sigil)} |

${b.key === 'shadow_weaver'
    ? 'The Void Sigil needs **two soul shards of each realm boss**. Each realm boss leaves exactly one soul shard per death, no matter how many players fought – so each of them has to fall twice. The summoning is a twelve-second ceremony: threads spin out from the eight pillars, a wheel of light turns above the altar, and the Weaver unfolds on it.'
    : 'Right-click the altar with the sigil. The boss rises on the altar after a short charge. Only one boss per altar at a time; nothing happens on Peaceful.'}

${sigilRecipe ? `**Sigil recipe**\n\n${recipeHtml(sigilRecipe)}` : ''}

## Stats
${statTable(c, true)}

${scalingText(c.raidScaling)}

## Abilities
${codex(b.key, 'abilities')}
${b.key === 'shadow_weaver' ? `
| Skill | What it does |
|---|---|
| **Threads** | Binds nearby players with shadow threads, pulls them in and slows them. |
| **Shadow Clones** | Calls clones of itself. While any clone lives, the Weaver takes only 30% damage. |
| **Echoes** | Uses its puppets' powers: soul bolts, then dragonfire below two thirds of its health, then lightning marks below one third. |
| **Veil** | Wraps itself in darkness and takes only 10% damage – unless it stands where the light level is 9 or more. Bring torches or lanterns. |
` : ''}

## Rewards
- ${cacheSummary(b.cache)}
- ${itemLabel(b.trophy)} (placeable trophy)
- ${itemLabel('worldbosses:primordium_ingot')} ×1–2
${b.soul ? `- ${itemLabel(b.soul)} – exactly one per death, for the [Void Sigil](Shadow-Weaver)` : `- ${itemLabel('worldbosses:shadow_fragment')} ×2 – for [Shadowbreaker gear](Gear-and-Upgrades#shadowbreaker)`}
- ${c.xpReward ?? '?'} XP

---
[← All bosses](Bosses)
`);
  }
}

function recipesPage() {
  const groups = [
    ['Tools & books', ['shrine_locator_compass', 'boss_codex', 'realm_compass', 'realm_codex']],
    ['Shrines & keystone', ['overworld_shrine', 'nether_shrine', 'end_shrine', 'primordial_keystone']],
    ['Ritual offerings', ['verdant_heart', 'storm_sigil', 'sunken_scarab', 'molten_war_core', 'eclipse_soulstone', 'shattered_void_crown']],
    ['Worldbreaker', ['worldbreaker_alloy', 'worldbreaker_upgrade_template', 'worldbreaker_block', 'worldbreaker_dust', 'worldbreaker_igniter']],
    ['Realm materials & sigils', ['primordium_ingot', 'umbral_sigil', 'dragon_sigil', 'sky_sigil', 'void_sigil']],
    ['Shadowbreaker', ['shadowbreaker_alloy', 'shadowbreaker_upgrade_template']],
  ];
  const used = new Set();
  let md = `# Recipes\n\nEvery crafting, smithing and cooking recipe of World Bosses. The same recipes are in the Boss Codex and the Realm Codex in game.\n\n`;
  for (const [title, ids] of groups) {
    md += `## ${title}\n\n`;
    for (const id of ids) {
      for (const r of RECIPES.filter(r => resultId(r) === 'worldbosses:' + id)) { used.add(r.id); md += `### ${nameOf('worldbosses:' + id)}\n\n${recipeHtml(r)}\n\n`; }
    }
  }
  const smithing = RECIPES.filter(r => !used.has(r.id) && /smithing/.test(r.type));
  md += `## Smithing\n\n`;
  for (const r of smithing) { used.add(r.id); md += `### ${nameOf(resultId(r))}\n\n${recipeHtml(r)}\n\n`; }
  const upg = RECIPES.filter(r => r.type === 'worldbosses:gear_upgrade');
  for (const r of upg) { used.add(r.id); md += `### Gear upgrade (+1 to +5)\n\n${recipeHtml(r)}\n\nEach level costs as many Primordium Ingots as the level it reaches (+1 = 1 ingot … +5 = 5). The hammer is not used up. See [Gear and Upgrades](Gear-and-Upgrades).\n\n`; }
  const cooking = RECIPES.filter(r => !used.has(r.id) && COOKING[r.type]);
  if (cooking.length) {
    md += `## Cooking\n\n`;
    for (const out of [...new Set(cooking.map(resultId))]) {
      const variants = cooking.filter(r => resultId(r) === out);
      variants.forEach(r => used.add(r.id));
      const stations = variants.map(r => `${COOKING[r.type]} (${r.cookingtime / 20} s)`).join(', ');
      md += `### ${nameOf(out)}\n\n${recipeHtml(variants[0])}\n\n${stations}\n\n`;
    }
  }
  const rest = RECIPES.filter(r => !used.has(r.id));
  if (rest.length) { md += `## Other\n\n`; for (const r of rest) md += `### ${recipeTitle(r)}\n\n${recipeHtml(r)}\n\n`; }
  write('Recipes', md);
}

function raidCachesPage() {
  const dir = path.join(CONFIG, 'worldbosses', 'raid_caches');
  let md = `# Raid Caches\n\nEvery boss gives each player who fought a raid cache. Right-click it to open it: a reel spins through the possible rewards and stops on one. First a **rarity** is picked by its weight, then one **reward** of that rarity by its weight. Some rewards also give bonus XP.\n\nServer owners can change every cache – see [Configuration](Configuration#raid-cache-loot).\n\n`;
  const order = ['verdant', 'storm', 'dune', 'infernal', 'soul', 'void', 'primordial', 'umbral', 'dragon', 'griffin', 'weaver'];
  for (const k of order) {
    const cdir = path.join(dir, `${k}_raid_cache`); if (!fs.existsSync(cdir)) continue;
    const id = `worldbosses:${k}_raid_cache`;
    md += `## ${nameOf(id)}\n\n${icon(id, 48)}\n\n`;
    const rar = ['common', 'uncommon', 'rare', 'epic', 'legendary'].map(r => ({ r, ...JSON.parse(stripComments(read(path.join(cdir, r + '.json')))) })).filter(x => x.enabled !== false);
    const total = rar.reduce((a, x) => a + x.categoryWeight, 0);
    for (const x of rar) {
      const rw = x.rewards.filter(e => e.enabled !== false); const t = rw.reduce((a, e) => a + e.weight, 0);
      md += `**${x.r[0].toUpperCase() + x.r.slice(1)}** – ${(100 * x.categoryWeight / total).toFixed(1)}%\n\n| Reward | Amount | Chance in this rarity | Bonus XP |\n|---|---|---|---|\n`;
      for (const e of rw) md += `| ${itemLabel(e.item)} | ${e.minCount === e.maxCount ? e.minCount : `${e.minCount}–${e.maxCount}`} | ${(100 * e.weight / t).toFixed(1)}% | ${e.xpBonus || 0} |\n`;
      md += '\n';
    }
  }
  write('Raid-Caches', md);
}

function advancementsPage() {
  const dir = path.join(DATA, 'advancement');
  const all = fs.readdirSync(dir).map(f => ({ id: f.replace('.json', ''), ...readJson(path.join(dir, f)) }));
  const children = p => all.filter(a => (a.parent || '').replace('worldbosses:', '') === p);
  const frame = f => ({ challenge: 'challenge', goal: 'goal', task: 'task' })[f] || 'task';
  const line = (a, depth) => `${'  '.repeat(depth)}- ${icon(a.display.icon.id, 20)} **${advTitle(a.id)}** – ${LANG[`advancements.worldbosses.${a.id}.description`] || ''} *(${frame(a.display.frame)})*`;
  const walk = (a, depth) => [line(a, depth), ...children(a.id).map(c => walk(c, depth + 1))].join('\n');
  const root = all.find(a => a.id === 'root');
  write('Advancements', `# Advancements\n\nAll World Bosses advancements are in their own tab. Challenges need something extra:\n\n- **Against the Clock** – defeat the boss within 5 minutes of the summoning.\n- **No Armor Needed** – never wear any armor (including an elytra or a carved pumpkin) near the boss during the whole fight. Taking it off before the last hit does not count. Weapons and shields are fine.\n\n${walk(root, 0)}\n`);
}

function configurationPage() {
  // walk the commented JSON line by line: comments belong to the next key
  const lines = CFG_TEXT.split('\n');
  const skipRoot = new Set(['sylvaron', 'aureon', 'nekhraz', 'varkhul', 'morvath', 'elyndra', 'astrael', 'shadowKing', 'dragonMother', 'stormGriffin', 'shadowWeaver']);
  let md = `# Configuration\n\nThe settings live in \`config/worldbosses.json\` (server side). Every setting has a short explanation right above it in the file. After changes, run \`/worldbosses reload\` or restart the server. Delete the file to get the defaults back.\n\nTimes in *ticks* are 1/20 of a second. Damage and health: 2 = one heart.\n\nBelow are all general settings with their defaults. Boss settings are described in [Boss settings](#boss-settings); each boss page lists its own values.\n\n`;
  const stack = []; let pending = []; let skipDepth = -1; let table = null;
  const flush = () => { if (table && table.rows.length) md += `### ${table.title}\n\n${table.desc ? table.desc + '\n\n' : ''}| Setting | Default | What it does |\n|---|---|---|\n${table.rows.join('\n')}\n\n`; table = null; };
  for (const raw of lines) {
    const l = raw.trim();
    if (l.startsWith('//')) { pending.push(l.slice(2).trim()); continue; }
    const m = l.match(/^"([^"]+)":\s*(.*)$/);
    if (m) {
      const [, key, rest] = m;
      const depth = stack.length;
      if (rest.startsWith('{') && !rest.startsWith('{}')) {
        if (depth === 0 && skipRoot.has(key)) skipDepth = depth;
        if (skipDepth < 0) { flush(); table = { title: [...stack.map(s => s), key].join(' › '), desc: pending.join(' '), rows: [] }; }
        stack.push(key); pending = []; continue;
      }
      if (rest.startsWith('[')) {
        if (skipDepth < 0 && table) table.rows.push(`| \`${key}\` | *(list)* | ${pending.join(' ')} |`);
        if (!rest.includes(']')) stack.push(key + '[]');
        pending = []; continue;
      }
      if (skipDepth < 0 && table) table.rows.push(`| \`${key}\` | \`${rest.replace(/,$/, '')}\` | ${pending.join(' ')} |`);
      pending = []; continue;
    }
    if (/^[}\]]/.test(l)) { const popped = stack.pop(); if (skipDepth >= 0 && stack.length === skipDepth) skipDepth = -1; if (popped && !popped.endsWith('[]')) flush(); pending = []; }
  }
  flush();
  // boss settings, described once
  const bossKeys = Object.entries(COMMENTS).filter(([k]) => k.startsWith('boss.') && !/^boss\.[a-z]+[A-Z]/.test(k.replace('boss.', 'boss.x')) );
  md += `## Boss settings\n\nEach boss has its own section (\`sylvaron\`, \`aureon\`, … \`shadowWeaver\`) with the same basic settings:\n\n| Setting | What it does |\n|---|---|\n`;
  for (const k of ['maxHealth', 'attackDamage', 'armor', 'followRange', 'movementSpeed', 'knockbackResistance', 'shrineCooldownSeconds', 'participantRewardRadius', 'xpReward', 'ritualDurationSeconds', 'enableVisionEffects']) md += `| \`${k}\` | ${comment('boss', k)} |\n`;
  md += `\n**\`spawnRules\`** – ${comment('boss', 'spawnRules')} \`allowedBiomes\` takes biome ids or biome tags like \`#minecraft:is_forest\`.\n\n**\`raidScaling\`** – ${comment('boss', 'raidScaling')}\n\n| Setting | What it does |\n|---|---|\n`;
  for (const k of Object.keys(CFG.sylvaron.raidScaling)) md += `| \`${k}\` | ${comment('raidScaling', k)} |\n`;
  md += `\n**\`phases\`** – ${comment('boss', 'phases')}\n\n| Setting | What it does |\n|---|---|\n`;
  for (const k of Object.keys(CFG.sylvaron.phases)) md += `| \`${k}\` | ${comment('phases', k)} |\n`;
  md += `\n**Skills** – every skill has its own section (for example \`sylvaron.sporeBurst\`). These fields appear in them:\n\n| Setting | What it does |\n|---|---|\n`;
  const skillFields = new Set();
  for (const b of OVERWORLD) for (const v of Object.values(CFG[b.key])) if (v && typeof v === 'object' && 'cooldownSeconds' in v) Object.keys(v).forEach(k => skillFields.add(k));
  for (const k of [...skillFields].sort()) md += `| \`${k}\` | ${comment('skill', k) || COMMENTS[k] || ''} |\n`;
  md += `\n## Raid cache loot\n\nEach raid cache has a folder \`config/worldbosses/raid_caches/<cache>/\`:\n\n- \`settings.json\` – display name and speed of the opening animation.\n- \`common.json\`, \`uncommon.json\`, \`rare.json\`, \`epic.json\`, \`legendary.json\` – one file per rarity.\n\n| Setting | What it does |\n|---|---|\n`;
  for (const k of ['categoryWeight', 'enabled', 'rewards']) md += `| \`${k}\` | ${COMMENTS[k] || ''} |\n`;
  for (const k of ['item', 'label', 'minCount', 'maxCount', 'xpBonus', 'weight', 'enabled']) md += `| \`rewards › ${k}\` | ${COMMENTS['rewards.' + k] || ''} |\n`;
  md += `\nThe current default loot is listed on [Raid Caches](Raid-Caches).\n`;
  write('Configuration', md);
}

copyIcons();
overworldBossPages();
realmBossPages();
recipesPage();
raidCachesPage();
advancementsPage();
configurationPage();
console.log('done');
