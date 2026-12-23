import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bannerMode } from '../src/services/bannerPolicy.ts';

const base = { platform: 'ios', enabled: 'true', development: false };
const unitId = 'ca-app-pub-9360827223542670/1234567890';
test('banner desligado por padrão inclusive em desenvolvimento', () => {
  assert.equal(bannerMode({ ...base, enabled: undefined, test: '1', development: true }), null);
});
test('web não solicita anúncio nativo', () => {
  assert.equal(bannerMode({ ...base, platform: 'web', test: '1' }), null);
});
test('modo de teste não envia a unidade comercial', () => {
  for (const platform of ['android', 'ios']) {
    assert.deepEqual(bannerMode({ ...base, platform, test: '1', unitId }), { kind: 'test' });
  }
});
test('desenvolvimento não usa unidade comercial', () => {
  assert.equal(bannerMode({ ...base, development: true, unitId }), null);
});
test('produção exige unidade do editor e nunca cai em fallback de teste', () => {
  for (const id of [undefined, '', 'bad', 'ca-app-pub-3940256099942544/6300978111', 'ca-app-pub-9360827223542670~1234567890']) {
    assert.equal(bannerMode({ ...base, unitId: id }), null);
  }
  assert.deepEqual(bannerMode({ ...base, unitId }), { kind: 'live', unitId });
});
