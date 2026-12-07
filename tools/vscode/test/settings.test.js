// The settings that say where the extension connects or runs from are read from the user's own settings only: a
// workspace's .vscode/settings.json, from any repository opened, cannot point them elsewhere.
//   node --test tools/vscode/test/*.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const settings = require(path.join(__dirname, '..', 'package.json')).contributes.configuration.properties;

test("the bridge's port is the machine's, never a workspace's", () => {
  assert.equal(settings['deskSage.port'].scope, 'machine');
});
