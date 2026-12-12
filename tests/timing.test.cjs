const assert = require('node:assert/strict');
require('../timings.js');
const {fields,defaults,validate,load} = AutoContinueTiming;
const d = defaults();
assert.equal(fields.length,12);
assert.deepEqual(validate(d),d);
assert.deepEqual(load(undefined),d);
assert.deepEqual(load({watchdog:600}),{...d,watchdog:600});
assert.deepEqual(load({watchdog:-1}),d);
for (const [key,,value,min,max] of fields) {
  assert.equal(d[key],value);
  for (const invalid of [min-1,max+1,NaN,Infinity,'20',null,1.5]) {
    assert.throws(()=>validate({...d,[key]:invalid}),Error,key);
  }
}
assert.throws(()=>validate({...d,beforeSend:90}));
assert.throws(()=>validate({...d,watchdog:60,responseSettle:60}));
assert.throws(()=>validate({...d,recoveryRetry:60,newChatSettle:55}));
assert.throws(()=>validate({...d,poll:20}));
const a=validate({...d,watchdog:600,recoveryRetry:900});
const b=validate({...d,watchdog:1800,recoveryRetry:1200});
assert.equal(a.watchdog,600);
assert.equal(b.watchdog,1800);
assert.equal(defaults().watchdog,1200);
console.log('Timing schema: defaults, 84 invalid values, dependency constraints, and independent settings passed');
