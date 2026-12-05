const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const Property = require('../models/Property.model');
const User = require('../models/User.model');

const sourceDirectory = path.resolve(__dirname, '../../data/Mumbai');
const apply = process.argv.includes('--apply');

function objectIdString(value) {
  return String(value?.$oid ?? value?._id ?? value ?? '');
}

function normalizeIndianPhone(value) {
  if (!value) return null;
  const digits = String(value).trim().replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.length === 10 && /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function normalizeEmail(value) {
  if (!value) return null;
  const email = String(value).trim().toLowerCase();
  return /^\S+@\S+\.\S+$/.test(email) ? email : null;
}

function ownerFrom(listing) {
  return Array.isArray(listing.owner) ? listing.owner[0] : listing.owner;
}

function collectListings(value, listings) {
  if (Array.isArray(value)) {
    for (const item of value) collectListings(item, listings);
    return;
  }
  if (!value || typeof value !== 'object') return;

  const id = objectIdString(value._id);
  const owner = ownerFrom(value);
  if (mongoose.Types.ObjectId.isValid(id) && owner && typeof owner === 'object') {
    const ownerId = objectIdString(value.userId || owner._id);
    const name = String(owner.name || value.postBy || '').trim();
    const phone = normalizeIndianPhone(owner.phone || value.contactNumber);
    const email = normalizeEmail(owner.email || value.contactEmail);
    const previous = listings.get(id);
    const current = { ownerId, name, phone, email };
    if (
      previous &&
      (previous.ownerId !== current.ownerId ||
        previous.name !== current.name ||
        previous.phone !== current.phone)
    ) {
      throw new Error(`Conflicting owner source records for listing ${id}.`);
    }
    if (!previous) listings.set(id, current);
  }

  for (const child of Object.values(value)) collectListings(child, listings);
}

function readSourceListings() {
  const listings = new Map();
  for (const file of fs
    .readdirSync(sourceDirectory)
    .filter((name) => name.endsWith('.json'))
    .sort()) {
    const filePath = path.join(sourceDirectory, file);
    const text = fs.readFileSync(filePath, 'utf8');
    if (!text.trim()) continue;
    try {
      collectListings(JSON.parse(text), listings);
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error(`Could not parse source file ${file}.`);
      }
      throw error;
    }
  }
  return listings;
}

function buildOwnerGroups(properties, sourceListings) {
  const groups = new Map();
  let exactLinks = 0;
  let mismatchedLinks = 0;
  let linksWithoutUsableProfile = 0;

  for (const property of properties) {
    const owner = sourceListings.get(String(property._id));
    if (!owner || !owner.ownerId || owner.ownerId !== String(property.owner)) {
      mismatchedLinks++;
      continue;
    }
    exactLinks++;
    if (
      !mongoose.Types.ObjectId.isValid(owner.ownerId) ||
      !owner.name ||
      (!owner.phone && !owner.email)
    ) {
      linksWithoutUsableProfile++;
      continue;
    }

    const group = groups.get(owner.ownerId) || {
      id: owner.ownerId,
      names: new Set(),
      phones: new Set(),
      emails: new Set(),
    };
    group.names.add(owner.name);
    if (owner.phone) group.phones.add(owner.phone);
    if (owner.email) group.emails.add(owner.email);
    groups.set(owner.ownerId, group);
  }

  for (const group of groups.values()) {
    if (group.names.size !== 1 || group.phones.size > 1) {
      throw new Error('Conflicting owner profile details in matching source records.');
    }
  }

  const phoneOwners = new Map();
  for (const group of groups.values()) {
    const phone = [...group.phones][0];
    if (!phone) continue;
    if (phoneOwners.has(phone) && phoneOwners.get(phone) !== group.id) {
      throw new Error('A source phone is shared by multiple matching owner IDs.');
    }
    phoneOwners.set(phone, group.id);
  }

  const emailOwners = new Map();
  for (const group of groups.values()) {
    if (group.emails.size !== 1) continue;
    const email = [...group.emails][0];
    const ids = emailOwners.get(email) || new Set();
    ids.add(group.id);
    emailOwners.set(email, ids);
  }

  for (const group of groups.values()) {
    group.name = [...group.names][0];
    group.phone = [...group.phones][0] || null;
    const candidateEmail = group.emails.size === 1 ? [...group.emails][0] : null;
    group.email =
      candidateEmail && emailOwners.get(candidateEmail)?.size === 1
        ? candidateEmail
        : null;
    delete group.names;
    delete group.phones;
    delete group.emails;
  }

  return { groups, exactLinks, mismatchedLinks, linksWithoutUsableProfile };
}

async function restoreOwners() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured.');
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 8000,
  });

  const sourceListings = readSourceListings();
  const sourceIds = [...sourceListings.keys()];
  const properties = await Property.find({
    _id: { $in: sourceIds },
    category: 'pg',
  })
    .select('_id owner')
    .lean();
  const {
    groups,
    exactLinks,
    mismatchedLinks,
    linksWithoutUsableProfile,
  } = buildOwnerGroups(properties, sourceListings);
  const ownerIds = [...groups.keys()];
  const phones = [...groups.values()]
    .map((group) => group.phone)
    .filter(Boolean);
  const emails = [...groups.values()]
    .map((group) => group.email)
    .filter(Boolean);
  const existingUsers = await User.find({
    $or: [
      { _id: { $in: ownerIds } },
      { phone: { $in: phones } },
      { email: { $in: emails } },
    ],
  })
    .select('_id name phone email')
    .lean();
  const byId = new Map(existingUsers.map((user) => [String(user._id), user]));
  const byPhone = new Map(
    existingUsers
      .filter((user) => user.phone)
      .map((user) => [user.phone, user]),
  );
  const byEmail = new Map(
    existingUsers
      .filter((user) => user.email)
      .map((user) => [user.email.toLowerCase(), user]),
  );
  const profilesToInsert = [];

  for (const group of groups.values()) {
    const existing = byId.get(group.id);
    if (existing) {
      if (
        existing.name !== group.name ||
        (group.phone && existing.phone !== group.phone)
      ) {
        throw new Error('An existing owner ID has conflicting profile details.');
      }
      continue;
    }
    const phoneOwner = group.phone ? byPhone.get(group.phone) : null;
    if (phoneOwner && String(phoneOwner._id) !== group.id) {
      throw new Error('A source phone already belongs to a different user.');
    }
    const emailOwner = group.email ? byEmail.get(group.email) : null;
    const safeEmail =
      emailOwner && String(emailOwner._id) !== group.id ? null : group.email;
    if (!group.phone && !safeEmail) {
      linksWithoutUsableProfile++;
      continue;
    }
    const profile = {
      _id: new mongoose.Types.ObjectId(group.id),
      name: group.name,
      role: 'owner',
      roles: ['owner', 'pg_owner'],
      isActive: false,
      phoneVerified: false,
      emailVerified: false,
    };
    if (group.phone) profile.phone = group.phone;
    if (safeEmail) profile.email = safeEmail;
    const candidate = new User(profile);
    await candidate.validate();
    profilesToInsert.push(profile);
  }

  const summary = {
    sourceListings: sourceListings.size,
    databaseListings: properties.length,
    exactOwnerLinks: exactLinks,
    ownerLinksLeftForReview: mismatchedLinks,
    ownerLinksWithoutUsableProfile: linksWithoutUsableProfile,
    ownerProfilesToCreate: profilesToInsert.length,
    mode: apply ? 'apply' : 'dry-run',
  };
  console.log(JSON.stringify(summary));

  if (!apply || profilesToInsert.length === 0) return;

  const result = await User.bulkWrite(
    profilesToInsert.map((profile) => ({
      updateOne: {
        filter: { _id: profile._id },
        update: { $setOnInsert: profile },
        upsert: true,
      },
    })),
    { ordered: true },
  );
  const resolvedIds = properties
    .filter(
      (property) =>
        sourceListings.get(String(property._id))?.ownerId ===
        String(property.owner),
    )
    .map((property) => property._id);
  const resolvedProperties = await Property.find({ _id: { $in: resolvedIds } })
    .select('_id')
    .populate('owner', 'name email phone')
    .lean();
  const resolved = resolvedProperties.filter(
    (property) => property.owner && typeof property.owner === 'object',
  );
  console.log(
    JSON.stringify({
      profilesInserted: result.upsertedCount,
      profilesAlreadyPresent: result.matchedCount,
      linkedPropertiesResolved: resolved.length,
      linkedPropertiesWithOwnerName: resolved.filter((property) => property.owner.name).length,
      linkedPropertiesWithOwnerPhone: resolved.filter((property) => property.owner.phone).length,
      linkedPropertiesWithOwnerEmail: resolved.filter((property) => property.owner.email).length,
    }),
  );
}

restoreOwners()
  .catch((error) => {
    console.error(`Owner restore failed: ${error.name}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
