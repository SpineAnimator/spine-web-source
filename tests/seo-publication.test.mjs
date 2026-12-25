import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("main Spine Animator page retains indexable canonical metadata", async () => {
  const html = await read("index.html");
  assert.match(html, /<meta name="robots" content="index,follow/);
  assert.match(html, /<link rel="canonical" href="https:\/\/spineanimator\.github\.io\/">/);
  assert.match(html, /<meta property="og:title"/);
  assert.match(html, /<meta name="twitter:card"/);
});

test("Spine Mask Tool has its own canonical and social metadata", async () => {
  const html = await read("Spine-Mask-Tool/index.html");
  assert.match(html, /<meta name="robots" content="index,follow/);
  assert.match(html, /<link rel="canonical" href="https:\/\/spineanimator\.github\.io\/Spine-Mask-Tool\/">/);
  assert.match(html, /<meta property="og:title"/);
  assert.match(html, /<meta name="twitter:card"/);
  assert.match(html, /"@type":\s*"WebApplication"/);
});

test("robots.txt and sitemap.xml publish all three canonical public routes", async () => {
  const robots = await read("robots.txt");
  const sitemap = await read("sitemap.xml");
  assert.match(robots, /^User-agent:\s*\*$/m);
  assert.match(robots, /^Allow:\s*\/$/m);
  assert.match(robots, /^Sitemap:\s*https:\/\/spineanimator\.github\.io\/sitemap\.xml$/m);
  assert.match(sitemap, /https:\/\/spineanimator\.github\.io\//);
  assert.match(sitemap, /https:\/\/spineanimator\.github\.io\/Spine-Mask-Tool\//);
  assert.match(sitemap, /https:\/\/spineanimator\.github\.io\/spine-scripts\//);
  assert.equal((sitemap.match(/<loc>/g) || []).length, 3);
});


test("main page uses the Cloud Photoshop UXP route and never loads a browser PSD parser", async () => {
  const html = await read("index.html");
  assert.doesNotMatch(html, /ag-psd|agPsd|readPsd/i);
  assert.ok(html.includes('<span class="version">v.1.5.0</span>'));
  assert.ok(html.includes('app.js?v=1.5.0'));
  assert.ok(html.includes('psd2spine-archive.js'));
  assert.ok(html.includes('Cloud Photoshop'));
  assert.ok(html.includes('accept=".json,.png,application/json,image/png"'));
  assert.equal(html.includes('accept=".psd'), false);
  assert.equal(html.includes('accept=".psb'), false);
});
