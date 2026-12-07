import assert from 'node:assert/strict'
import test from 'node:test'

import { getCountryForPhoneNumber } from '@message/music/country'

test('maps international phone numbers to ISO country codes', () => {
    assert.equal(getCountryForPhoneNumber('6281234567890'), 'ID')
    assert.equal(getCountryForPhoneNumber('5511999999999'), 'BR')
    assert.equal(getCountryForPhoneNumber('447700900123'), 'GB')
    assert.equal(getCountryForPhoneNumber('919876543210'), 'IN')
    assert.equal(getCountryForPhoneNumber('12125551234'), 'US')
    assert.equal(getCountryForPhoneNumber('77011234567'), 'KZ')
    assert.equal(getCountryForPhoneNumber(''), null)
})
