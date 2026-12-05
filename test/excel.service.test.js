const assert = require('node:assert/strict');
const test = require('node:test');
const { formatPGRow } = require('../src/services/excel.service');

test('formats normalized PG details and populated owner data for export', () => {
  const row = formatPGRow({
    _id: 'property-id',
    title: 'Example Hostel',
    owner: {
      name: 'Owner Example',
      email: 'owner@example.test',
      phone: '9876543210',
    },
    fullAddress: '10 Example Road',
    location: { coordinates: [72.8777, 19.076] },
    pricing: { securityDeposit: 5000 },
    amenities: ['Wi-Fi', 'Laundry'],
    pgDetails: {
      propertySubtype: 'Hostel',
      gender: 'female',
      food: 'veg',
      ac: true,
      roomConfigs: [
        { shareType: 'single', rent: 12000, totalBeds: 4, availableBeds: 1 },
        { shareType: 'double', rent: 8000, totalBeds: 6, availableBeds: 2 },
      ],
    },
    city: 'Mumbai',
    area: 'Example Area',
    status: 'approved',
    isVerified: true,
    contactPhone: '9000000000',
  });

  assert.equal(row.name, 'Example Hostel');
  assert.equal(row.ownerName, 'Owner Example');
  assert.equal(row.ownerEmail, 'owner@example.test');
  assert.equal(row.ownerPhone, '9876543210');
  assert.equal(row.propertyType, 'Hostel');
  assert.equal(row.gender, 'female');
  assert.equal(row.address, '10 Example Road');
  assert.equal(row.mapsLink, 'https://www.google.com/maps?q=19.076,72.8777');
  assert.equal(row.rentSingle, 12000);
  assert.equal(row.rentDouble, 8000);
  assert.equal(row.securityDeposit, 5000);
  assert.equal(row.food, 'veg');
  assert.equal(row.ac, 'Yes');
  assert.equal(row.totalBeds, 10);
  assert.equal(row.availableBeds, 3);
  assert.equal(row.facilities, 'Wi-Fi, Laundry');
  assert.match(row.roomConfigs, /single: ₹12000 \(1\/4 beds\)/);
});

test('keeps owner fields unavailable when a property has no populated owner', () => {
  const row = formatPGRow({ owner: 'unresolved-owner-id' });

  assert.equal(row.ownerName, 'N/A');
  assert.equal(row.ownerEmail, 'N/A');
  assert.equal(row.ownerPhone, 'N/A');
});
