const clean = value => String(value ?? "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/").replace(/\/+$/, "").toLocaleLowerCase("en-US");
const stripExtension = value => clean(value).replace(/\.[^/.]+$/, "");
const basename = value => stripExtension(value).split("/").at(-1) || "";
const numbers = value => String(value ?? "").split(/[ ,]+/).map(Number).filter(Number.isFinite);

function property(line) {
  const match = /^\s*([^:]+):\s*(.*?)\s*$/.exec(line);
  return match ? [match[1].trim().toLowerCase(), match[2]] : null;
}

export function parseSpineAtlas(source) {
  const lines = String(source ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const pages = [];
  let page = null;
  let region = null;
  const nextMeaningful = start => {
    for (let i = start + 1; i < lines.length; i++) if (lines[i].trim()) return lines[i];
    return "";
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    const prop = property(raw);

    if (indent === 0 && !prop) {
      const next = nextMeaningful(i);
      const nextIndent = next.length - next.trimStart().length;
      const nextProp = property(next);
      const startsPage = !page || (nextIndent === 0 && nextProp &&
        ["size", "format", "filter", "repeat", "pma", "scale"].includes(nextProp[0]));
      if (startsPage) {
        page = { name: trimmed, regions: {}, size: null, format: null, filter: null, repeat: null };
        pages.push(page);
        region = null;
      } else {
        if (!page) throw new Error("Spine atlas region appears before a page header.");
        region = {
          name: trimmed, page, rotate: 0, x: null, y: null, width: null, height: null,
          originalWidth: null, originalHeight: null, offsetX: 0, offsetY: 0
        };
        page.regions[clean(trimmed)] = region;
      }
      continue;
    }

    if (!prop) continue;
    const [key, value] = prop;
    const target = indent > 0 && region ? region : page;
    if (!target) continue;
    if (key === "size") {
      const [w, h] = numbers(value);
      if (target === page) target.size = [w, h]; else { target.width = w; target.height = h; }
    } else if (key === "xy") {
      [target.x, target.y] = numbers(value);
    } else if (key === "bounds") {
      const [x, y, w, h] = numbers(value);
      target.x = x; target.y = y; target.width = w; target.height = h;
    } else if (key === "orig") {
      [target.originalWidth, target.originalHeight] = numbers(value);
    } else if (key === "offset") {
      [target.offsetX, target.offsetY] = numbers(value);
    } else if (key === "offsets") {
      const [ox, oy, ow, oh] = numbers(value);
      target.offsetX = ox; target.offsetY = oy; target.originalWidth = ow; target.originalHeight = oh;
    } else if (key === "rotate") {
      const v = value.toLowerCase();
      target.rotate = v === "true" ? 90 : v === "false" ? 0 : (Number(v) || 0);
    } else if (key === "format" || key === "filter" || key === "repeat") {
      target[key] = value;
    }
  }

  const regions = pages.flatMap(p => Object.values(p.regions));
  return { pages, regions };
}

export function findAtlasRegion(atlases, choice) {
  const targets = [choice?.path, choice?.attachment].filter(Boolean).map(stripExtension);
  if (!targets.length) return null;
  const all = [];
  for (const atlas of atlases || []) {
    const regions = atlas?.parsed?.regions || atlas?.regions || [];
    for (const region of regions) {
      const full = stripExtension(region.name), base = basename(region.name);
      let score = 0;
      if (targets.includes(full)) score = 100;
      else if (targets.some(target => basename(target) === base)) score = 50;
      if (score) all.push({ atlas, region, score });
    }
  }
  if (!all.length) return null;
  const bestScore = Math.max(...all.map(x => x.score));
  const best = all.filter(x => x.score === bestScore);
  if (best.length !== 1) {
    const names = best.map(x => x.region.name + " (" + (x.atlas.file?.name || "atlas") + ")");
    throw new Error("Ambiguous Spine atlas region for " + (choice.path || choice.attachment) + ": " + names.join(", "));
  }
  return best[0];
}
