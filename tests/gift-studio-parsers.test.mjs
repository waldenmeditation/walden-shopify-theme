import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVCard,
  parseCsvOrTextList,
  computeVolumeTier,
  interpolateCardMessage,
  validateBatchForCheckout,
  defaultDeliveryModeForContact,
} from '../assets/gift-studio-parsers.js';

const DEFAULT_TIERS = [
  { minQty: 5, percent: 10 },
  { minQty: 10, percent: 15 },
  { minQty: 20, percent: 20 },
];

test('parseVCard parses Apple iCloud multi-contact vCard with folded lines and item prefixes', () => {
  const vcf = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:Rivera;Alex;;;',
    'FN:Alex Rivera',
    'EMAIL;type=INTERNET;type=HOME;type=pref:alex@example.com',
    'TEL;type=CELL:(212) 555-0199',
    'item1.ADR;type=HOME;type=pref:;;142 Mercer St\\, Apt 4B;New ',
    ' York;NY;10012;United States',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:Maya Lin',
    'EMAIL;TYPE=WORK:maya@studio.co',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:4.0',
    'N:O’Connor;Liam;;;',
    'TEL:+1-415-555-0144',
    'ADR:;;742 Evergreen Terrace;Springfield;IL;62704;US',
    'END:VCARD',
  ].join('\r\n');

  const contacts = parseVCard(vcf);
  assert.equal(contacts.length, 3);

  assert.equal(contacts[0].name, 'Alex Rivera');
  assert.equal(contacts[0].email, 'alex@example.com');
  assert.equal(contacts[0].phone, '(212) 555-0199');
  assert.equal(contacts[0].address.address1, '142 Mercer St, Apt 4B');
  assert.equal(contacts[0].address.city, 'New York');
  assert.equal(contacts[0].address.province, 'NY');
  assert.equal(contacts[0].address.zip, '10012');
  assert.equal(contacts[0].address.country, 'US');
  assert.equal(defaultDeliveryModeForContact(contacts[0]), 'direct');

  assert.equal(contacts[1].name, 'Maya Lin');
  assert.equal(contacts[1].email, 'maya@studio.co');
  assert.equal(contacts[1].address, null);
  assert.equal(defaultDeliveryModeForContact(contacts[1]), 'claim_link');

  assert.equal(contacts[2].name, 'Liam O’Connor');
  assert.equal(contacts[2].address.city, 'Springfield');
  assert.equal(defaultDeliveryModeForContact(contacts[2]), 'direct');
});

test('parseVCard handles quoted-printable UTF-8 names cleanly', () => {
  const vcf = [
    'BEGIN:VCARD',
    'VERSION:2.1',
    'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ren=C3=A9e Dupont',
    'EMAIL:renee@example.com',
    'END:VCARD',
  ].join('\n');

  const contacts = parseVCard(vcf);
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0].name, 'Renée Dupont');
  assert.equal(contacts[0].email, 'renee@example.com');
});

test('parseCsvOrTextList parses headered CSV with quoted commas and address columns', () => {
  const csv = [
    'Name,Email,Street,Apt,City,State,Zip,Country,Note',
    '"Alex Rivera",alex@example.com,"142 Mercer St",4B,New York,NY,10012,US,"Happy holidays, Alex!"',
    '"Maya Lin",maya@studio.co,,,,,,,',
  ].join('\n');

  const contacts = parseCsvOrTextList(csv);
  assert.equal(contacts.length, 2);
  assert.equal(contacts[0].name, 'Alex Rivera');
  assert.equal(contacts[0].address.address1, '142 Mercer St');
  assert.equal(contacts[0].address.address2, '4B');
  assert.equal(contacts[0].address.city, 'New York');
  assert.equal(contacts[0].note, 'Happy holidays, Alex!');
  assert.equal(defaultDeliveryModeForContact(contacts[0]), 'direct');

  assert.equal(contacts[1].name, 'Maya Lin');
  assert.equal(contacts[1].email, 'maya@studio.co');
  assert.equal(contacts[1].address, null);
  assert.equal(defaultDeliveryModeForContact(contacts[1]), 'claim_link');
});

test('parseCsvOrTextList parses informal pasted friend lists', () => {
  const pasted = [
    'Alex Rivera <alex@example.com>',
    'Maya Lin, maya@studio.co',
    'Sam Patel',
    'jordan@example.com',
  ].join('\n');

  const contacts = parseCsvOrTextList(pasted);
  assert.equal(contacts.length, 4);
  assert.deepEqual(
    contacts.map((c) => ({ name: c.name, email: c.email })),
    [
      { name: 'Alex Rivera', email: 'alex@example.com' },
      { name: 'Maya Lin', email: 'maya@studio.co' },
      { name: 'Sam Patel', email: '' },
      { name: '', email: 'jordan@example.com' },
    ]
  );
});

test('computeVolumeTier calculates active discount, next threshold, and rounded totals', () => {
  const t3 = computeVolumeTier(3, DEFAULT_TIERS, 30000);
  assert.equal(t3.discountPercent, 0);
  assert.equal(t3.discountCents, 0);
  assert.equal(t3.totalCents, 30000);
  assert.deepEqual(t3.nextTier, { minQty: 5, percent: 10 });
  assert.equal(t3.neededForNext, 2);

  const t5 = computeVolumeTier(5, DEFAULT_TIERS, 50000);
  assert.equal(t5.discountPercent, 10);
  assert.equal(t5.discountCents, 5000);
  assert.equal(t5.totalCents, 45000);
  assert.equal(t5.neededForNext, 5);

  const t12 = computeVolumeTier(12, DEFAULT_TIERS, 119900);
  assert.equal(t12.discountPercent, 15);
  assert.equal(t12.discountCents, 17985);
  assert.equal(t12.totalCents, 101915);
  assert.equal(t12.neededForNext, 8);

  const t25 = computeVolumeTier(25, DEFAULT_TIERS, 250000);
  assert.equal(t25.discountPercent, 20);
  assert.equal(t25.discountCents, 50000);
  assert.equal(t25.totalCents, 200000);
  assert.equal(t25.nextTier, null);
  assert.equal(t25.neededForNext, 0);
});

test('interpolateCardMessage substitutes {first_name} cleanly and handles unnamed slots', () => {
  assert.equal(
    interpolateCardMessage('Hi {first_name}, wishing you calm mornings.', 'Alex Rivera'),
    'Hi Alex, wishing you calm mornings.'
  );
  assert.equal(
    interpolateCardMessage('Hi {FIRST_NAME}, enjoy!', ''),
    'Hi there, enjoy!'
  );
  assert.equal(
    interpolateCardMessage('Thinking of you, {first_name}.', '  Maya  '),
    'Thinking of you, Maya.'
  );
});

test('validateBatchForCheckout enforces direct-ship fields while allowing unassigned bulk claim links', () => {
  const validState = {
    senderSignature: 'Eddie',
    maxCardLength: 280,
    recipients: [
      {
        clientId: 'r1',
        name: 'Alex Rivera',
        mode: 'direct',
        variantId: '41276619685970',
        cardMessage: 'Enjoy!',
        address: {
          address1: '142 Mercer St',
          address2: '',
          city: 'New York',
          province: 'NY',
          zip: '10012',
          country: 'US',
        },
      },
      {
        clientId: 'r2',
        name: '',
        mode: 'claim_link',
        deliveryMethod: 'manual_share',
        email: '',
        variantId: '41276619685970',
        cardMessage: '',
      },
    ],
  };

  assert.deepEqual(validateBatchForCheckout(validState), []);

  const invalidState = {
    senderSignature: '',
    maxCardLength: 20,
    recipients: [
      {
        clientId: 'r1',
        name: '',
        mode: 'direct',
        variantId: '41276619685970',
        cardMessage: 'This message is definitely longer than twenty characters',
        address: {
          address1: '',
          city: 'New York',
          province: 'NY',
          zip: '',
          country: 'US',
        },
      },
      {
        clientId: 'r2',
        name: 'Maya',
        mode: 'claim_link',
        deliveryMethod: 'email_auto',
        email: 'not-an-email',
        variantId: '',
        cardMessage: '',
      },
    ],
  };

  const errors = validateBatchForCheckout(invalidState);
  const fields = errors.map((e) => e.field);
  assert.ok(fields.includes('senderSignature'));
  assert.ok(fields.includes('r1.name'));
  assert.ok(fields.includes('r1.address1'));
  assert.ok(fields.includes('r1.zip'));
  assert.ok(fields.includes('r1.cardMessage'));
  assert.ok(fields.includes('r2.variantId'));
  assert.ok(fields.includes('r2.email'));
});
