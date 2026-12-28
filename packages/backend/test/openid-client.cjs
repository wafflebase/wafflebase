/**
 * `openid-client` as the server loads it: ESM only, through Node's own
 * `require()`. Jest's module loader cannot do that, so both Jest configs map
 * the package to this file, which steps around it.
 */
const { createRequire } = process.getBuiltinModule('node:module');

module.exports = createRequire(__filename)('openid-client');
