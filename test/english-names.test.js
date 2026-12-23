import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEnglishNames } from '../shared/englishNames.js';

test('registration names including optional middle name and API aliases', () => {
  for (const name of [" Phanuwat ", "Mary Jane", "Anne-Marie", "O'Connor"]) {
    checkEnglishNames({ firstName: name, lastName: name, middleName: '' });
  }
  for (const name of ['ภาณุวัฒน์', 'John123', 'Johnสมชาย', 'John@', '---', '-John', "John'"]) {
    for (const key of ['firstNameEn','lastNameEn','middleNameEn']) {
      assert.throws(() => checkEnglishNames({firstNameEn:'A',lastNameEn:'B',[key]:name}), /เป็นภาษาอังกฤษเท่านั้น/);
    }
  }
  assert.throws(() => checkEnglishNames({firstName:' '}), /กรุณากรอกชื่อภาษาอังกฤษ/);
});
