import fs from 'node:fs';

const ENUM_ANCHOR = /(exports\.gradientInterpolationMethodType = \(0, helpers_1\.createEnum\)\('gradientInterpolationMethodType', 'perceptual', \{\s*perceptual: 'Perc',\s*linear: 'Lnr',\s*classic: 'Gcls',)/g;
const TYPE_ANCHOR = /export declare type InterpolationMethod = 'classic' \| 'perceptual' \| 'linear';/g;

function replaceExactlyOnce(source, pattern, replacement, label) {
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(\`\${label}: expected exactly one patch anchor, found \${matches.length}\`);
  }
  return source.replace(pattern, replacement);
}

export function patchAgPsdFiles({ descriptor, bundle, types }) {
  const patchEnum = (source, label) => replaceExactlyOnce(
    source,
    ENUM_ANCHOR,
    "$1\n    smooth: 'Smoo',",
    label
  );
  return {
    descriptor: patchEnum(descriptor, 'dist/descriptor.js'),
    bundle: patchEnum(bundle, 'dist/bundle.js'),
    types: replaceExactlyOnce(
      types,
      TYPE_ANCHOR,
      "export declare type InterpolationMethod = 'classic' | 'perceptual' | 'linear' | 'smooth';",
      'dist/psd.d.ts'
    ),
  };
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const root = process.argv[2];
  if (!root) throw new Error('Usage: node scripts/patch-ag-psd-14.5.2.mjs <extracted-package-root>');
  const dist = \`\${root}/dist\`;
  const patched = patchAgPsdFiles({
    descriptor: fs.readFileSync(\`\${dist}/descriptor.js\`, 'utf8'),
    bundle: fs.readFileSync(\`\${dist}/bundle.js\`, 'utf8'),
    types: fs.readFileSync(\`\${dist}/psd.d.ts\`, 'utf8'),
  });
  fs.writeFileSync(\`\${dist}/descriptor.js\`, patched.descriptor);
  fs.writeFileSync(\`\${dist}/bundle.js\`, patched.bundle);
  fs.writeFileSync(\`\${dist}/psd.d.ts\`, patched.types);
  for (const [name, value] of Object.entries(patched)) {
    if (!value.includes("smooth: 'Smoo'") && name !== 'types') throw new Error(\`\${name}: patch marker missing\`);
  }
  if (!patched.types.includes("'linear' | 'smooth'")) throw new Error('Type patch marker missing');
  console.log('ag-psd@14.5.2 Smoo patch applied: all 3 anchors matched exactly once');
}
