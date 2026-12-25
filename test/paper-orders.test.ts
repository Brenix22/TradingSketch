import assert from 'node:assert/strict';
import test from 'node:test';
import { paperOrderTerms, paperOrderTriggered } from '../src/paper-orders.mts';

test('paper order shortcuts follow the cursor relative to the current quote', () => {
  assert.deepEqual(paperOrderTerms(99,100),[{side:'buy',kind:'limit'},{side:'sell',kind:'stop'}]);
  assert.deepEqual(paperOrderTerms(101,100),[{side:'sell',kind:'limit'},{side:'buy',kind:'stop'}]);
  assert.deepEqual(paperOrderTerms(100,100),[{side:'buy',kind:'limit'},{side:'sell',kind:'limit'}]);
  assert.deepEqual(paperOrderTerms(NaN,100),[]);
});

test('paper triggers use the correct edge and include equality for all four order types', () => {
  for (const terms of [...paperOrderTerms(99,100),...paperOrderTerms(101,100)]) {
    const order = {...terms,price:100};
    const falls = terms.side==='buy' && terms.kind==='limit' || terms.side==='sell' && terms.kind==='stop';
    assert.equal(paperOrderTriggered(order,99),falls);
    assert.equal(paperOrderTriggered(order,101),!falls);
    assert.equal(paperOrderTriggered(order,100),true);
    assert.equal(paperOrderTriggered(order,0),false);
  }
});
