# PSD2JSON-only import

The public web app accepts **PSD2JSON output only**. It does not read `.psd` files in the browser.

## Export from Photoshop

1. Open the source PSD in Photoshop.
2. Run the official [yellcorp/psd2json](https://github.com/yellcorp/psd2json) script.
3. In the PSD2JSON export dialog:
   - turn **Merge Layer Sets** on, so each layer set is exported as one flattened raster layer;
   - leave **Flatten Opacity** on;
   - export visible layers;
   - keep group opacity at 100% and avoid non-normal group blend modes;
   - keep the JSON and PNG files together in the same output folder.
4. In Spine Animator, select the `.json` file and all PNG files from that export in one file selection.

The importer checks the PSD2JSON document schema, canvas dimensions, layer bounds, referenced PNG files, PNG dimensions, safe relative paths, visible-layer count and supported blend modes. Missing or ambiguous assets are rejected.

## Fidelity limitation

PSD2JSON exports individual layer PNGs and JSON metadata; it does not include an independent flattened Photoshop composite. The web app therefore reconstructs a preview from those layer PNGs, but cannot independently prove pixel-for-pixel parity against Photoshop's merged image. The UI marks this explicitly. Non-normal blend modes are rejected rather than silently approximated. With **Merge Layer Sets** enabled, PSD2JSON does not recurse into groups: it creates a merged, trimmed copy for each exported layer. Photoshop therefore renders that layer's masks, clipping relationships and layer effects into its PNG instead of handing those live effects to the web importer. Clipped layer sets are treated as indivisible raster outputs. Keep this option enabled for the rasterized-layer workflow and inspect the resulting layer inventory before animating.

The app does not load ag-psd, window.agPsd, or any alternate PSD parser.