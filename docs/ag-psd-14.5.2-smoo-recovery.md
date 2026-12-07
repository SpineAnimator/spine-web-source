# ag-psd@14.5.2 Smoo recovery kit

This branch is an isolated implementation track. It must not be merged until the complete acceptance gate passes.

## Locked source identity
- npm package: `ag-psd@14.5.2`
- npm tarball SHA-256: `b14627df013f735c8560c01ba8539cc4ee940b231bd0aa5a5353e0da11a26244`
- approved original PSD SHA-256: `bda149dae179d2ab588f0b93e476dffc9258b902f547edfc1f1f06b1589b36c3`
- regression target: `total win → editable → v_01 → Layer 41`
- expected effect: enabled outside solid black stroke, normal blend, 100% opacity, 5 px

## Recovery sequence
1. Acquire the npm tarball and verify its SHA-256 before extraction.
2. Apply the Smoo patch only when every expected source anchor matches exactly once; fail closed on zero or multiple matches.
3. Build the browser bundle from the patched package and record the bundle SHA-256.
4. Run `tests/ag-psd-layer41-regression.cjs` against the private original PSD.
5. Compare the rendered Layer 41 output against the approved Photoshop reference PNG using a documented pixel-diff threshold and report changed-pixel count, maximum channel delta, and mean absolute error.
6. Only after all gates pass, replace the CDN script with a versioned same-origin local bundle.

## Safety
- The original PSD and Photoshop reference PNG are private test inputs and must not be committed or uploaded as CI artifacts.
- No production CDN switch or Spine export is authorized by this recovery kit.
- Keep PR #46 untouched.
- The regression test validates parsed effect metadata. A separate render-and-pixel-diff test is still required; metadata equality is not visual equivalence.
