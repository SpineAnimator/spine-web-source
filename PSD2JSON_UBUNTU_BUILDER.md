# Ubuntu PSD2JSON package builder

This workflow does **not** run Photoshop or parse PSD files. PSD2JSON must first be executed in licensed Adobe Photoshop on a separate machine. The Ubuntu runner validates only the resulting PSD2JSON JSON + PNG export.

## Export contract

In Photoshop, run the official [yellcorp/psd2json](https://github.com/yellcorp/psd2json) script. Export visible layers, enable **Merge Layer Sets**, and set **Flatten Opacity** on. With Merge Layer Sets enabled, the Photoshop script exports layer sets as flattened raster outputs; masks, clipping and layer effects are baked into the exported PNG appearance by Photoshop's merged duplicate operation. Keep the JSON and every referenced PNG together, then ZIP that export folder.

The package builder checks the exported JSON/PNG contract after Photoshop has performed the rasterization. It cannot perform Photoshop's layer/effect rendering on Ubuntu; the PSD2JSON JSX must run in Photoshop first. The package builder checks:
- exactly one PSD2JSON JSON document;
- valid canvas dimensions and `flattenOpacity=true`;
- safe archive paths (no absolute paths, traversal or symlinks);
- layer/group metadata, supported normal blend modes and at most 250 non-empty layers;
- every referenced PNG exists and its IHDR dimensions agree with the layer bounds;
- archive/file size limits.

It creates `total_win_layers.zip` with the original JSON/PNGs and `layers_manifest.json` (layer index, name, hierarchy, PNG path and pixel bounds). It does not claim Photoshop composite pixel parity; PSD2JSON has no independent merged-composite proof.

## Running the Ubuntu workflow

The workflow can be run manually from **Actions → Build PSD2JSON package (Ubuntu) → Run workflow**. It downloads an asset named `psd2json-export.zip` from the specified GitHub Release tag, validates it, and publishes the resulting `total_win_layers.zip` as a 14-day Actions artifact.

**Public assets are expected and accepted for this project.** This repository and its GitHub Release assets are public, so uploaded PSD2JSON exports (and any PSD files you choose to attach) can be downloaded by anyone. Do not include credentials or unrelated secrets. After a Release is published with an asset named `psd2json-export.zip`, the Ubuntu workflow starts automatically; it validates the export and uploads `total_win_layers.zip` as an Actions artifact.

## Local validation

```bash
python -m unittest discover -s tests -p 'test_psd2json_package_builder.py' -v
python tools/build_psd2json_package.py input.zip total_win_layers.zip
```
