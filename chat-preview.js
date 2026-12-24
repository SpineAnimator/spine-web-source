/* In-chat playback for the exact Spine project ZIP returned by the exporter. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SpineChatPreview = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  let nextPlayerId = 0;

  function createPreviewAssets(files, dependencies = {}) {
    if (!(files instanceof Map)) throw Error('Spine preview ZIP entries are unavailable.');
    const BlobCtor = dependencies.Blob || root.Blob;
    const urlApi = dependencies.URL || root.URL;
    if (typeof BlobCtor !== 'function' || typeof urlApi?.createObjectURL !== 'function' ||
        typeof urlApi?.revokeObjectURL !== 'function')
      throw Error('Browser object URL support is unavailable.');

    if (!files.has('skeleton.json')) throw Error('Spine preview is missing skeleton.json.');
    if (!files.has('skeleton.atlas')) throw Error('Spine preview is missing skeleton.atlas.');

    const rawDataURIs = {};
    const urls = [];
    try {
      for (const [name, bytes] of files) {
        const isSkeleton = name === 'skeleton.json';
        const isAtlas = name === 'skeleton.atlas';
        const isTexture = /^images\/.+\.png$/i.test(name);
        if (!isSkeleton && !isAtlas && !isTexture) continue;
        if (!(bytes instanceof Uint8Array)) throw Error('Invalid Spine preview asset: ' + name);
        const type = isSkeleton ? 'application/json' : isAtlas ? 'application/octet-stream' : 'image/png';
        const url = urlApi.createObjectURL(new BlobCtor([bytes], { type }));
        urls.push(url);
        rawDataURIs[name] = url;
      }
      return {
        rawDataURIs,
        revoke() {
          while (urls.length) urlApi.revokeObjectURL(urls.pop());
        }
      };
    } catch (error) {
      while (urls.length) urlApi.revokeObjectURL(urls.pop());
      throw error;
    }
  }

  function mount(container, files, spineApi = root.spine) {
    if (!container || typeof container.replaceChildren !== 'function')
      throw Error('In-chat animation preview container is unavailable.');
    if (!spineApi || typeof spineApi.SpinePlayer !== 'function')
      throw Error('Spine Web Player 4.3 failed to load.');

    const assets = createPreviewAssets(files);
    const skeletonBytes = files.get('skeleton.json');
    let animation = '';
    try {
      const skeleton = JSON.parse(new TextDecoder().decode(skeletonBytes));
      animation = Object.keys(skeleton.animations || {})[0] || '';
    } catch (_) {
      assets.revoke();
      throw Error('Spine preview skeleton.json is invalid.');
    }
    if (!animation) {
      assets.revoke();
      throw Error('Spine preview contains no playable animations.');
    }

    const host = root.document.createElement('div');
    host.className = 'chat-animation-player';
    host.id = 'chat-spine-preview-' + (++nextPlayerId);
    container.replaceChildren(host);
    let player;
    try {
      player = new spineApi.SpinePlayer(host.id, {
        skeleton: 'skeleton.json',
        atlas: 'skeleton.atlas',
        rawDataURIs: assets.rawDataURIs,
        animation,
        showControls: true,
        backgroundColor: '#101318ff',
        error(_instance, reason) {
          const notice = root.document.createElement('p');
          notice.className = 'chat-animation-error';
          notice.textContent = 'Animation preview failed to load: ' + String(reason || 'unknown player error');
          container.appendChild(notice);
        }
      });
    } catch (error) {
      host.remove();
      assets.revoke();
      throw error;
    }

    let disposed = false;
    return function dispose() {
      if (disposed) return;
      disposed = true;
      if (player && typeof player.dispose === 'function') player.dispose();
      host.remove();
      assets.revoke();
    };
  }

  return { createPreviewAssets, mount };
});
