// EAS CLI 28.2.0 requests 20-minute Apple tokens. Apple rejects those for
// this account; the same managed key works with a shorter token. Keep this
// workaround local to this process, without modifying installed packages.
const { createRequire } = require('node:module');
const path = require('node:path');

function limitAppleTokenLifetime(Token) {
  const sign = Token.sign;
  Token.sign = function (options) {
    return sign.call(this, { ...options, duration: Math.min(options.duration ?? 300, 300) });
  };
}

module.exports = { limitAppleTokenLifetime };
if (require.main === module) {
  const root = process.env.EAS_CLI_ROOT;
  if (!root) throw new Error('Set EAS_CLI_ROOT to the installed eas-cli directory.');
  const fromCli = createRequire(path.join(root, 'package.json'));
  const version = fromCli('./package.json').version;
  if (version !== '28.2.0') throw new Error('Revalidate the Apple token workaround before changing EAS CLI 28.2.0.');
  limitAppleTokenLifetime(fromCli('@expo/apple-utils').Token);
  require(path.join(root, 'bin/run'));
}
