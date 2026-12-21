const fs = require('node:fs');
const assert = require('node:assert/strict');
// Avoid exposing resolved Expo configuration (even on an assertion failure).
try {
  const c = JSON.parse(fs.readFileSync(0, 'utf8'));
  const p = c.plugins.find(value => Array.isArray(value) && value[0] === 'react-native-google-mobile-ads');
  assert(c.owner === 'implanta-x-pro-jogos');
  assert(c.extra?.eas?.projectId === 'a7a30eae-0f98-4ca8-bee7-61ad009e8493');
  assert(c.android?.package === 'com.implanta.toquecerto.qa');
  assert(c.ios?.bundleIdentifier === 'com.implanta.toquecerto.qa');
  assert(c.scheme === 'toquecertoqa');
  assert(p?.[1]?.androidAppId === 'ca-app-pub-3940256099942544~3347511713');
  assert(p?.[1]?.iosAppId === 'ca-app-pub-3940256099942544~1458002511');
  assert(p?.[1]?.delayAppMeasurementInit === true);
  console.log('TOQUE_EAS_TESTLAB phase=resolved_qa_config_ok');
} catch {
  console.error('TOQUE_EAS_TESTLAB phase=resolved_qa_config blocked');
  process.exitCode = 2;
}
