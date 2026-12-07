import assert from 'node:assert/strict';
import { patchAgPsdFiles } from '../scripts/patch-ag-psd-14.5.2.mjs';

const enumBlock = "exports.gradientInterpolationMethodType = (0, helpers_1.createEnum)('gradientInterpolationMethodType', 'perceptual', {\n    perceptual: 'Perc',\n    linear: 'Lnr',\n    classic: 'Gcls',\n});";
const input = {
  descriptor: enumBlock,
  bundle: enumBlock,
  types: "export declare type InterpolationMethod = 'classic' | 'perceptual' | 'linear';",
};
const patched = patchAgPsdFiles(input);
assert.equal((patched.descriptor.match(/smooth: 'Smoo'/g) || []).length, 1);
assert.equal((patched.bundle.match(/smooth: 'Smoo'/g) || []).length, 1);
assert.match(patched.types, /'linear' \| 'smooth'/);

assert.throws(
  () => patchAgPsdFiles({ ...input, descriptor: input.descriptor + '\n' + enumBlock }),
  /dist\/descriptor\.js: expected exactly one patch anchor, found 2/
);
assert.throws(
  () => patchAgPsdFiles({ ...input, bundle: input.bundle.replace("classic: 'Gcls',", "smooth: 'Smoo',\n    classic: 'Gcls',") }),
  /dist\/bundle\.js: expected exactly one patch anchor, found 0/
);
assert.throws(
  () => patchAgPsdFiles({ ...input, types: input.types + '\n' + input.types }),
  /dist\/psd\.d\.ts: expected exactly one patch anchor, found 2/
);
console.log('patch anchor tests: 5 assertions passed');
