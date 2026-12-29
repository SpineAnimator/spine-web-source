'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const app = fs.readFileSync('app.js', 'utf8');

test('Animate awaits private video rendering instead of returning after ZIP creation', () => {
  assert.match(app, /const\s+videos\s*=\s*await\s+requestPrivateVideoRender\s*\(/,
    'the generation lifecycle must await the video-render job');
  assert.doesNotMatch(app, /requestPrivateVideoRender\([^;]+\)\.then\(/,
    'detached rendering lets Animate finish before the preview exists');
});

test('Animate fails visibly when the renderer returns no playable video preview', () => {
  assert.match(app, /if\s*\(!showChatVideoPreviews\(videos\)\)\s*throw/,
    'a ready job with no accepted MP4/WebM source must not be reported as complete');
  assert.match(app, /stage\s*=\s*['"]Video rendering['"]/,
    'video-render failures must be reported separately from ZIP export');
});

test('chat video previews provide direct fallback links for every playable source', () => {
  assert.match(app, /video\.addEventListener\(['"]error['"]/,
    'video decode or network failures need a visible recovery path');
  assert.match(app, /video\.load\(\)/,
    'newly attached source elements must be loaded by the media element');
});
