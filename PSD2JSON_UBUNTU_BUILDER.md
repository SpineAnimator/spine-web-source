# Ubuntu PSD2JSON package builder

This workflow does **not** run Photoshop or parse PSD files. PSD2JSON must first be executed in licensed Adobe Photoshop on a separate machine. The Ubuntu runner validates only the resulting PSD2JSON JSON + PNG export.

## Export contract

In Photoshop, run the official [yellcorp/psd2json](https://github.com/yellcorp/psd2json) script. Export visible layers, keep **Merge Layer Sets** off, and set **Flatten Opacity** on. Keep the JSON and every referenced PNG together, then ZIP that export folder.

The package builder checks:
- exactly one PSD2JSON JSON document;
- valid canvas dimensions and `flattenOpacity=true`;
- safe archive paths (no absolute paths, traversal or symlinks);
- layer/group metadata, supported normal blend modes and at most 250 non-empty layers;
- every referenced PNG exists and its IHDR dimensions agree with the layer bounds;
- archive/file size limits.

It creates `total_win_layers.zip` with the original JSON/PNGs and `layers_manifest.json` (layer index, name, hierarchy, PNG path and pixel bounds). It does not claim Photoshop composite pixel parity; PSD2JSON has no independent merged-composite proof.

## Running the Ubuntu workflow

The workflow can be run manually from **Actions → Build PSD2JSON package (Ubuntu) → Run workflow**. It downloads an asset named `psd2json-export.zip` from the specified GitHub Release tag, validates it, and publishes the resulting `total_win_layers.zip` as a 14-day Actions artifact.

**Privacy warning:** this repository is public, so GitHub Release assets and their download links are public. Never upload private artwork, customer files, credentials, or confidential PSD exports to a Release here. The manual Release-input route is only for content you explicitly intend to make public. For confidential artwork, run the same validator in a private repository or connect a private storage source with a repository secret before processing; do not place signed URLs or access tokens in workflow inputs.

## Local validation

```bash
python -m unittest discover -s tests -p 'test_psd2json_package_builder.py' -v
python tools/build_psd2json_package.py input.zip total_win_layers.zip
```
