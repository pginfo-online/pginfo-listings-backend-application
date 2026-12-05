const ExcelJS = require('exceljs');
const Property = require('../models/Property.model');
const User = require('../models/User.model');
const Lead = require('../models/Lead.model');

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ─── Filter Parsing ────────────────────────────────────────────────────────────

const parseExportFilters = (params = {}) => {
  const query = {};
  const dataset = params.dataset || 'pgs';

  if (dataset === 'pgs') {
    const cleanStatus = typeof params.status === 'string' ? params.status.trim() : '';
    if (cleanStatus && cleanStatus !== 'all') {
      query.status = cleanStatus === 'pending' ? { $in: ['pending', 'submitted', 'pending_review'] } : cleanStatus;
    }

    const cleanCity = typeof params.city === 'string' ? params.city.trim() : '';
    if (cleanCity) query.city = new RegExp(escapeRegex(cleanCity), 'i');

    const cleanArea = typeof params.area === 'string' ? params.area.trim() : '';
    if (cleanArea) query.area = new RegExp(escapeRegex(cleanArea), 'i');

    if (params.isVerified === 'true' || params.isVerified === true) query.isVerified = true;
    else if (params.isVerified === 'false' || params.isVerified === false) query.isVerified = false;

    if (params.gender && params.gender !== 'any') query.gender = params.gender;
  } else if (dataset === 'users') {
    query.roles = { $ne: 'admin' };
    query.role = { $ne: 'admin' };
    if (params.role && params.role !== 'all') query.role = params.role;
    if (params.isSuspended !== undefined && params.isSuspended !== '') {
      query.isSuspended = params.isSuspended === 'true' || params.isSuspended === true;
    }
  } else if (dataset === 'leads') {
    if (params.type && params.type !== 'all') query.type = params.type;
    if (params.isRead !== undefined && params.isRead !== '') {
      query.isRead = params.isRead === 'true' || params.isRead === true;
    }
  }

  if (typeof params.search === 'string' && params.search.trim()) {
    const search = new RegExp(escapeRegex(params.search.trim()), 'i');
    const fields = dataset === 'users' ? ['name', 'email', 'phone']
      : dataset === 'leads' ? ['message', 'contactName', 'contactPhone']
      : ['title', 'city', 'area', 'address'];
    query.$or = fields.map((field) => ({ [field]: search }));
  }

  // Common date range filter
  if (params.startDate || params.endDate) {
    query.createdAt = {};
    if (params.startDate) query.createdAt.$gte = new Date(params.startDate);
    if (params.endDate) {
      const end = new Date(params.endDate);
      end.setUTCHours(23, 59, 59, 999);
      query.createdAt.$lte = end;
    }
  }

  return query;
};

// ─── Header Styling ────────────────────────────────────────────────────────────

const styleHeaderRow = (headerRow, sheetName = '') => {
  headerRow.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E1B4B' }, // Deep indigo / navy
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  headerRow.height = 30;
};

// ─── Column Schemas ───────────────────────────────────────────────────────────

const PG_COLUMNS = [
  { header: 'PG ID', key: 'id', width: 26 },
  { header: 'PG Name', key: 'name', width: 30 },
  { header: 'Owner Name', key: 'ownerName', width: 20 },
  { header: 'Owner Email', key: 'ownerEmail', width: 25 },
  { header: 'Owner Phone', key: 'ownerPhone', width: 15 },
  { header: 'Property Type', key: 'propertyType', width: 15 },
  { header: 'Gender Allowed', key: 'gender', width: 15 },
  { header: 'City', key: 'city', width: 15 },
  { header: 'Area', key: 'area', width: 18 },
  { header: 'Full Address', key: 'address', width: 35 },
  { header: 'Google Maps Link', key: 'mapsLink', width: 35 },
  { header: 'Landmark', key: 'landmark', width: 20 },
  { header: 'Rent (Single)', key: 'rentSingle', width: 15 },
  { header: 'Rent (Double)', key: 'rentDouble', width: 15 },
  { header: 'Rent (Triple)', key: 'rentTriple', width: 15 },
  { header: 'Security Deposit', key: 'securityDeposit', width: 15 },
  { header: 'Food Option', key: 'food', width: 15 },
  { header: 'AC Available', key: 'ac', width: 15 },
  { header: 'Total Beds', key: 'totalBeds', width: 12 },
  { header: 'Available Beds', key: 'availableBeds', width: 15 },
  { header: 'Facilities', key: 'facilities', width: 35 },
  { header: 'Verified', key: 'isVerified', width: 12 },
  { header: 'Status', key: 'status', width: 12 },
  { header: 'Views', key: 'views', width: 10 },
  { header: 'Inquiries', key: 'inquiries', width: 10 },
  { header: 'Contact Phone', key: 'contactPhone', width: 15 },
  { header: 'Created At', key: 'createdAt', width: 22 },
  { header: 'Room Configs Details', key: 'roomConfigs', width: 45 },
];

const USER_COLUMNS = [
  { header: 'User ID', key: 'id', width: 26 },
  { header: 'Name', key: 'name', width: 24 },
  { header: 'Email', key: 'email', width: 28 },
  { header: 'Phone', key: 'phone', width: 16 },
  { header: 'Role', key: 'role', width: 14 },
  { header: 'City', key: 'city', width: 16 },
  { header: 'Suspended', key: 'isSuspended', width: 12 },
  { header: 'Email Verified', key: 'isEmailVerified', width: 14 },
  { header: 'Phone Verified', key: 'isPhoneVerified', width: 14 },
  { header: 'Created At', key: 'createdAt', width: 22 },
];

const LEAD_COLUMNS = [
  { header: 'Lead ID', key: 'id', width: 26 },
  { header: 'PG Name', key: 'pgName', width: 28 },
  { header: 'PG City', key: 'pgCity', width: 16 },
  { header: 'PG Area', key: 'pgArea', width: 18 },
  { header: 'Tenant Name', key: 'tenantName', width: 22 },
  { header: 'Tenant Email', key: 'tenantEmail', width: 26 },
  { header: 'Tenant Phone', key: 'tenantPhone', width: 16 },
  { header: 'Type', key: 'type', width: 14 },
  { header: 'Message', key: 'message', width: 40 },
  { header: 'Read', key: 'isRead', width: 10 },
  { header: 'Created At', key: 'createdAt', width: 22 },
];

// ─── Format Row Handlers ──────────────────────────────────────────────────────

const formatPGRow = (doc) => {
  const pgDetails = doc.pgDetails || {};
  const roomConfigs =
    Array.isArray(pgDetails.roomConfigs) && pgDetails.roomConfigs.length
      ? pgDetails.roomConfigs
      : Array.isArray(doc.roomConfigs)
        ? doc.roomConfigs
        : [];
  const owner = doc.owner && typeof doc.owner === 'object' ? doc.owner : null;
  const rentFor = (shareType) =>
    roomConfigs.find((room) => room.shareType === shareType)?.rent ??
    doc.rent?.[shareType] ??
    '';
  const bedCount = (field, legacyField) =>
    roomConfigs.length
      ? roomConfigs.reduce(
          (total, room) => total + (Number(room[field]) || 0),
          0,
        )
      : doc[legacyField] ?? '';
  const coordinates = doc.location?.coordinates;
  const latitude = doc.latitude || coordinates?.[1];
  const longitude = doc.longitude || coordinates?.[0];
  const mapsLink =
    doc.mapsLink ||
    (latitude && longitude
      ? `https://www.google.com/maps?q=${latitude},${longitude}`
      : '');
  const amenities = Array.isArray(doc.amenities)
    ? doc.amenities
    : Array.isArray(doc.facilities)
      ? doc.facilities
      : [];

  return {
    id: doc._id ? doc._id.toString() : '',
    name: doc.title || doc.name || '',
    ownerName: owner?.name || 'N/A',
    ownerEmail: owner?.email || 'N/A',
    ownerPhone: owner?.phone || 'N/A',
    propertyType: pgDetails.propertySubtype || doc.propertyType || '',
    gender: pgDetails.gender || doc.gender || '',
    city: doc.city || '',
    area: doc.area || '',
    address: doc.fullAddress || doc.address || '',
    mapsLink,
    landmark: doc.landmark || '',
    rentSingle: rentFor('single'),
    rentDouble: rentFor('double'),
    rentTriple: rentFor('triple'),
    securityDeposit: doc.pricing?.securityDeposit ?? doc.securityDeposit ?? '',
    food: pgDetails.food ?? doc.food ?? '',
    ac: (pgDetails.ac ?? doc.ac) ? 'Yes' : 'No',
    totalBeds: bedCount('totalBeds', 'totalBeds'),
    availableBeds: bedCount('availableBeds', 'availableBeds'),
    facilities: amenities.join(', '),
    isVerified: doc.isVerified ? 'Yes' : 'No',
    status: doc.status || '',
    views: doc.views || 0,
    inquiries: doc.inquiries || 0,
    contactPhone: doc.contactPhone || '',
    createdAt: doc.createdAt
      ? new Date(doc.createdAt).toISOString().replace('T', ' ').slice(0, 19)
      : '',
    roomConfigs: roomConfigs
      .map(
        (room) =>
          `${room.shareType || ''}: ₹${room.rent || 0} (${room.availableBeds || 0}/${room.totalBeds || 0} beds)`,
      )
      .join(' | '),
  };
};

const formatUserRow = (doc) => ({
  id: doc._id ? doc._id.toString() : '',
  name: doc.name || '',
  email: doc.email || '',
  phone: doc.phone || '',
  role: doc.role || '',
  city: doc.city || '',
  isSuspended: doc.isSuspended ? 'Yes' : 'No',
  isEmailVerified: doc.isEmailVerified ? 'Yes' : 'No',
  isPhoneVerified: doc.isPhoneVerified ? 'Yes' : 'No',
  createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString().replace('T', ' ').slice(0, 19) : '',
});

const formatLeadRow = (doc) => ({
  id: doc._id ? doc._id.toString() : '',
  pgName: doc.pg?.name || 'N/A',
  pgCity: doc.pg?.city || '',
  pgArea: doc.pg?.area || '',
  tenantName: doc.tenant?.name || 'N/A',
  tenantEmail: doc.tenant?.email || 'N/A',
  tenantPhone: doc.tenant?.phone || 'N/A',
  type: doc.type || 'inquiry',
  message: doc.message || '',
  isRead: doc.isRead ? 'Yes' : 'No',
  createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString().replace('T', ' ').slice(0, 19) : '',
});

// ─── Stream Generator ─────────────────────────────────────────────────────────

const generateExcelStream = async ({ dataset = 'pgs', query = {}, writeStream, onProgress }) => {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: writeStream,
    useStyles: true,
    useSharedStrings: true,
  });

  let sheetName = 'PG Listings';
  let columns = PG_COLUMNS;
  let cursor;
  let totalCount = 0;
  let rowFormatter = formatPGRow;

  if (dataset === 'users') {
    sheetName = 'Users & Owners';
    columns = USER_COLUMNS;
    totalCount = await User.countDocuments(query);
    cursor = User.find(query).sort({ createdAt: -1 }).lean().cursor();
    rowFormatter = formatUserRow;
  } else if (dataset === 'leads') {
    sheetName = 'Leads & Inquiries';
    columns = LEAD_COLUMNS;
    totalCount = await Lead.countDocuments(query);
    cursor = Lead.find(query)
      .populate('pg', 'name city area')
      .populate('tenant', 'name email phone')
      .sort({ createdAt: -1 })
      .lean()
      .cursor();
    rowFormatter = formatLeadRow;
  } else {
    // Default PGs
    sheetName = 'PG Listings';
    columns = PG_COLUMNS;
    const pgQuery = { ...query, category: 'pg' };
    totalCount = await Property.countDocuments(pgQuery);
    cursor = Property.find(pgQuery)
      .populate('owner', 'name email phone')
      .sort({ createdAt: -1 })
      .lean()
      .cursor();
    rowFormatter = formatPGRow;
  }

  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 1 }],
  });

  sheet.columns = columns;

  const headerRow = sheet.getRow(1);
  styleHeaderRow(headerRow, sheetName);
  headerRow.commit();

  let processedCount = 0;

  // Pre-calculate column index formatting map
  const columnFormattingMap = {};
  columns.forEach((col, idx) => {
    const colNumber = idx + 1;
    if (['rentSingle', 'rentDouble', 'rentTriple', 'securityDeposit'].includes(col.key)) {
      columnFormattingMap[colNumber] = { numFmt: '₹#,##0', alignment: { horizontal: 'right' } };
    } else if (['totalBeds', 'availableBeds', 'views', 'inquiries'].includes(col.key)) {
      columnFormattingMap[colNumber] = { numFmt: '#,##0', alignment: { horizontal: 'right' } };
    }
  });

  for await (const doc of cursor) {
    const formattedData = rowFormatter(doc);
    const row = sheet.addRow(formattedData);

    // Apply numerical and currency formatting via 1-based integer index
    Object.entries(columnFormattingMap).forEach(([colNumStr, format]) => {
      const cell = row.getCell(parseInt(colNumStr, 10));
      if (cell && cell.value !== '' && cell.value !== undefined && cell.value !== null) {
        cell.numFmt = format.numFmt;
        cell.alignment = format.alignment;
      }
    });

    row.commit();
    processedCount++;

    if (onProgress && processedCount % 50 === 0) {
      await onProgress(processedCount, totalCount);
    }
  }

  if (onProgress) {
    await onProgress(processedCount, totalCount);
  }

  await workbook.commit();
};

// Legacy compatibility wrapper
const generatePGExcelStream = async (writeStream, query, onProgress) => {
  return generateExcelStream({ dataset: 'pgs', query, writeStream, onProgress });
};

module.exports = {
  parseExportFilters,
  styleHeaderRow,
  formatPGRow,
  generateExcelStream,
  generatePGExcelStream,
};
