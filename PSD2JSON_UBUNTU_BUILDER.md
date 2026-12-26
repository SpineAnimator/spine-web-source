# Exact total.psd → PSD2JSON package (Ubuntu Actions)

## Source lock

The only accepted source is `/Users/imac/Data/Animation/DS/totalwin/total.psd`, uploaded as `total.psd`. The workflow requires a PSD v1 header with a 1050×677 canvas. It reads only the 26-byte PSD header, computes SHA-256, and writes `source_manifest.json`; it does not parse layers or render artwork.

The public GitHub Release for one run must contain both:
- `total.psd` — the exact original source file;
- `psd2json-export.zip` — JSON plus every PNG produced by the user's exact `/Users/imac/Data/psd2json.jsx` v7.88 script.

No other PSD, test PSD, `psd-tools`, `ag-psd`, or alternate exporter is allowed. The workflow rejects a wrong source filename, source canvas, exported JSON filename/canvas, missing PNG, invalid layer bounds, unsafe paths, or unsupported blend modes.

## Important execution boundary

The v7.88 `.jsx` script uses the Photoshop scripting host. A GitHub-hosted Ubuntu runner has no Adobe Photoshop host/DOM, so it cannot truthfully execute that script. This workflow does **not** pretend otherwise and does not replace it with another PSD parser. The exact v7.88 script must produce the JSON+PNG export on a Photoshop-capable host; Ubuntu then verifies the original PSD header/hash and packages that official output.

## Workflow

1. Publish a public Release containing `total.psd` and `psd2json-export.zip` from the same source revision.
2. The Ubuntu 24.04 workflow downloads both assets from that same tag.
3. It validates the original PSD signature/version/reserved header bytes, exact filename and 1050×677 dimensions, then computes SHA-256.
4. It validates the PSD2JSON document name and canvas against the original source receipt; checks the JSON schema, flatten-opacity setting, safe archive paths, layer/group metadata, blend modes, referenced PNG signatures/dimensions, alpha statistics, empty layers, duplicate names and geometric bounds overlaps.
5. It creates `total_win_layers.zip`, retaining the original JSON and PNG files and adding `source_manifest.json` and `layers_manifest.json`.
6. After validation, it uploads `total_win_layers.zip` back to the same public Release.

Run manually from **Actions → Build PSD2JSON package (Ubuntu) → Run workflow**, supplying the Release tag. Publishing a Release with the two required assets starts the workflow automatically.

## Limits

- The source receipt proves the exact PSD file's SHA-256 and header metadata. It does not prove that a separately supplied PSD2JSON export was cryptographically generated from those exact bytes; the export's embedded document name and canvas are cross-checked.
- The package manifest sets `compositionVerified=false`. Layer bounds overlap is geometric only, not proof of pixel overlap. No flattened Photoshop composite comparison is available in the PSD2JSON JSON+PNG export.
- Passing the package workflow is not native Spine Editor 4.3.26 validation or artistic approval.
- Public Release assets are downloadable by anyone. Do not upload credentials or unrelated private files.

## Local tests

```bash
python -m unittest discover -s tests -p 'test_psd2json_package_builder.py' -v
python -m unittest discover -s tests -p 'test_total_psd_source_header.py' -v
```
