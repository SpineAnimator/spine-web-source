# Ubuntu PSD2JSON package builder

This workflow runs entirely on a public GitHub-hosted Ubuntu 24.04 runner. It does not use iMac, Photoshop, ag-psd, or a paid runner. The free `psd-tools` converter reads the uploaded PSD and emits the repository's PSD2JSON JSON + transparent PNG package.

## Export contract

Publish a public GitHub Release in `SpineAnimator/spine-web-source` with the exact source asset named `total.psd`. The Ubuntu workflow rejects any other filename or canvas; the required canvas is 1050×677. The converter accepts only visible, normal-blend, unclipped 8-bit RGB pixel layers. Text, vector/shape, Smart Object, fill, adjustment, clipping, and unsupported blend-mode layers fail closed rather than being silently discarded.

The package builder checks:
- exactly one PSD2JSON JSON document;
- valid canvas dimensions and `flattenOpacity=true`;
- safe archive paths (no absolute paths, traversal or symlinks);
- layer/group metadata, supported normal blend modes and at most 250 non-empty layers;
- every referenced PNG exists and its IHDR dimensions agree with the layer bounds;
- archive/file size limits.

It creates `total_win_layers.zip` with the original JSON/PNGs and `layers_manifest.json` (layer index, name, hierarchy, PNG path and pixel bounds). It does not claim Photoshop composite pixel parity; PSD2JSON has no independent merged-composite proof.

## Running the Ubuntu workflow

The workflow can be run manually from **Actions → Build PSD2JSON package (Ubuntu) → Run workflow**. Enter the public Release tag containing `total.psd`. It converts and validates the file, then uploads `total_win_layers.zip` as a 14-day Actions artifact.

**Public assets are expected and accepted for this project.** This repository and its GitHub Release assets are public, so uploaded PSD2JSON exports (and any PSD files you choose to attach) can be downloaded by anyone. Do not include credentials or unrelated secrets. After a Release is published with an asset named `total.psd`, the Ubuntu workflow starts automatically; it converts the PSD, validates the generated package, and uploads `total_win_layers.zip` as an Actions artifact.

## Local validation

```bash
python -m unittest discover -s tests -p 'test_psd2json_package_builder.py' -v
python tools/build_psd2json_package.py input.zip total_win_layers.zip
```
