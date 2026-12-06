import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureSupplyPacks } from '../src/products.js';

function fakeTamamo(existing) {
  const calls = [];
  return {
    calls,
    products: {
      list: async () => existing,
      create: async (input) => { calls.push(['create', input.externalProductId, input.priceGram]); return { ...input, jettonPrice: null, status: 'active' }; },
      update: async (id, input) => { calls.push(['update', id, input.jettonPriceTokens]); return {}; },
    },
  };
}

test('missing supply packs are created with their token price; nothing else is touched', async () => {
  const tamamo = fakeTamamo([
    { externalProductId: 'wood_100', jettonPrice: '120000000000', status: 'active' }, // repriced in the dashboard
    { externalProductId: 'fiber_100', jettonPrice: null, status: 'active' },
    { externalProductId: 'scrap_100', jettonPrice: null, status: 'archived' },
    { externalProductId: 'kitsune_kasa', jettonPrice: null, status: 'active' },
  ]);
  const done = await ensureSupplyPacks(tamamo);
  assert.ok(!tamamo.calls.some((c) => c[1] === 'wood_100'), 'a dashboard price is kept');
  assert.ok(!tamamo.calls.some((c) => c[1] === 'scrap_100'), 'an archived pack stays archived');
  assert.ok(!tamamo.calls.some((c) => c[1] === 'kitsune_kasa'), 'only supply packs');
  assert.deepEqual(tamamo.calls.filter((c) => c[1] === 'fiber_100'), [['update', 'fiber_100', '100']]);
  assert.deepEqual(tamamo.calls.filter((c) => c[1] === 'builder_crate'), [['create', 'builder_crate', '0.1'], ['update', 'builder_crate', '400']]);
  assert.equal(done.filter((d) => d.startsWith('created')).length, 5);
});

test('a second run with everything in place changes nothing', async () => {
  const ids = ['wood_100', 'fiber_100', 'scrap_100', 'rope_50', 'metal_20', 'seed_bag', 'rare_seed_bag', 'builder_crate'];
  const tamamo = fakeTamamo(ids.map((id) => ({ externalProductId: id, jettonPrice: '1', status: 'active' })));
  assert.deepEqual(await ensureSupplyPacks(tamamo), []);
  assert.deepEqual(tamamo.calls, []);
});
