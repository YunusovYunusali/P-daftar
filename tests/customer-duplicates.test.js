const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'customer-utils.js'), 'utf8');
const context = { window: {} };
vm.runInNewContext(source, context);
const { findDuplicateCustomer } = context.window.qdCustomerUtils;

test('finds an existing customer by phone despite different formatting and name', () => {
  const customer = { id: 'existing', name: 'Ali', phone: '+998 (90) 123-45-67' };
  const duplicate = findDuplicateCustomer([customer], 'Vali', '90 123 45 67');

  assert.equal(duplicate.customer, customer);
  assert.equal(duplicate.sameName, false);
  assert.equal(duplicate.samePhone, true);
});

test('finds a repeated name after normalizing spacing, case, and Uzbek apostrophes', () => {
  const customer = { id: 'existing', name: '  O‘tkir   aka ', phone: '' };
  const duplicate = findDuplicateCustomer([customer], "o'tkir aka", '');

  assert.equal(duplicate.customer, customer);
  assert.equal(duplicate.sameName, true);
  assert.equal(duplicate.samePhone, false);
});

test('does not warn for the edited customer but still finds another match', () => {
  const edited = { id: 'edited', name: 'Ali', phone: '901234567' };
  const other = { id: 'other', name: 'Vali', phone: '+998901234567' };

  assert.equal(findDuplicateCustomer([edited], 'Ali', '901234567', 'edited'), null);
  assert.equal(findDuplicateCustomer([edited, other], 'Yangi ism', '901234567', 'edited').customer, other);
});

test('does not treat empty names or phones as duplicate values', () => {
  const customers = [{ id: 'existing', name: '', phone: '' }];

  assert.equal(findDuplicateCustomer(customers, '', ''), null);
});
