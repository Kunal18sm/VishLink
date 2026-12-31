import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { User } from '../models/user.js';
import { PurchasedWeb } from '../models/purchasedWeb.js';

const DEFAULT_FAKE_PAYMENT_NOTE = 'Fake payment proof submitted. Request was rejected by admin.';

function isDisabledWebUrl(url) {
  return typeof url === 'string' && url.trim().toLowerCase().startsWith('disabled://');
}

function getOriginalPurchaseId(o) {
  const existingOrig = String(o?.originalPurchaseId || '').trim();
  if (existingOrig) return existingOrig.replace(/^REJECTED__/, '');
  return String(o?.purchaseId || o?._id || '').trim().replace(/^REJECTED__/, '');
}

function getOriginalWebUrl(o) {
  const existingOrig = String(o?.originalWebUrl || '').trim();
  if (existingOrig && !isDisabledWebUrl(existingOrig)) return existingOrig;
  const currentUrl = String(o?.webUrl || '').trim();
  if (currentUrl && !isDisabledWebUrl(currentUrl)) return currentUrl;
  return '';
}

async function disableOrderDocWithoutDelete(Model, doc, note, now) {
  const origPurchaseId = getOriginalPurchaseId(doc);
  const origWebUrl = getOriginalWebUrl(doc);

  return Model.findOneAndUpdate(
    { _id: doc._id },
    {
      $set: {
        isLive: false,
        isFakePaymentProof: true,
        isRejected: true,
        isDisabled: true,
        linkStatus: 'rejected',
        purchaseId: `REJECTED__${origPurchaseId}`,
        webUrl: `disabled://rejected/${origPurchaseId}`,
        originalPurchaseId: origPurchaseId,
        originalWebUrl: origWebUrl,
        adminFakePaymentNote: note || DEFAULT_FAKE_PAYMENT_NOTE,
        adminInteracted: true,
        adminInterected: true,
        adminActionAt: doc.adminActionAt || now,
        rejectedAt: doc.rejectedAt || now,
      },
    },
    { new: true }
  );
}

async function main() {
  const mongoUrl = process.env.MongoDB_URL;
  const permanentDbUrl = process.env.PERMANENT_MONGODB_URL || mongoUrl;

  if (!mongoUrl) {
    console.error('ERROR: MongoDB_URL is missing in environment / .env file.');
    process.exit(1);
  }

  console.log('Connecting to Primary and Permanent MongoDB...');
  await mongoose.connect(mongoUrl);
  const permanentConn = mongoose.createConnection(permanentDbUrl);
  await permanentConn.asPromise();

  const PermanentPurchasedWeb = permanentConn.model(
    'purchasedWeb',
    PurchasedWeb.schema,
    'permanentPurchasedWebs'
  );

  const now = new Date();
  const flaggedPurchasedIds = new Set();
  let userEntriesDisabled = 0;
  let tempOrdersDisabled = 0;
  let permOrdersDisabled = 0;

  // 1. Scan all users' webCollection for existing fake-payment/rejected records
  const usersWithFake = await User.find({
    $or: [
      { 'webCollection.isFakePaymentProof': true },
      { 'webCollection.isRejected': true },
    ],
  });

  for (const user of usersWithFake) {
    const webColl = Array.isArray(user.webCollection) ? user.webCollection : [];
    const userFakeIds = new Set();

    for (const item of webColl) {
      if (item.isFakePaymentProof || item.isRejected) {
        const pid = String(item.purchasedId || '').trim();
        if (pid) {
          userFakeIds.add(pid);
          flaggedPurchasedIds.add(pid);
        }
      }
    }

    let changed = false;
    for (const item of webColl) {
      const pid = String(item.purchasedId || '').trim();
      const shouldDisable = item.isFakePaymentProof || item.isRejected || (pid && userFakeIds.has(pid));
      if (!shouldDisable) continue;

      if (
        item.permanentLink !== '' ||
        !item.isFakePaymentProof ||
        !item.isRejected ||
        !item.isDisabled
      ) {
        if (!item.originalPermanentLink && item.permanentLink) {
          item.originalPermanentLink = item.permanentLink;
        }
        item.permanentLink = '';
        item.isFakePaymentProof = true;
        item.isRejected = true;
        item.isDisabled = true;
        if (!item.adminFakePaymentNote) item.adminFakePaymentNote = DEFAULT_FAKE_PAYMENT_NOTE;
        if (!item.adminActionAt) item.adminActionAt = now;
        changed = true;
        userEntriesDisabled += 1;
      }
    }

    if (changed) {
      user.webCollection = webColl;
      user.markModified('webCollection');
      await user.save();
    }
  }

  // 2. Find and disable matching / already flagged orders in BOTH collections (NO deletion!)
  const rejectedDbFilter = {
    $or: [
      { isFakePaymentProof: true },
      { isRejected: true },
      { linkStatus: 'rejected' },
      { purchaseId: /^REJECTED__/ },
    ],
  };

  const [existingTempFlagged, existingPermFlagged] = await Promise.all([
    PurchasedWeb.find(rejectedDbFilter),
    PermanentPurchasedWeb.find(rejectedDbFilter),
  ]);

  const toDisableTemp = new Map();
  const toDisablePerm = new Map();

  for (const d of existingTempFlagged) toDisableTemp.set(String(d._id), d);
  for (const d of existingPermFlagged) toDisablePerm.set(String(d._id), d);

  if (flaggedPurchasedIds.size > 0) {
    const validObjIds = [];
    const stringIds = [];
    for (const idStr of flaggedPurchasedIds) {
      stringIds.push(idStr);
      if (mongoose.Types.ObjectId.isValid(idStr)) {
        validObjIds.push(new mongoose.Types.ObjectId(idStr));
      }
    }

    const matchByHistory = {
      $or: [
        ...(validObjIds.length ? [{ _id: { $in: validObjIds } }] : []),
        { purchaseId: { $in: stringIds } },
        { originalPurchaseId: { $in: stringIds } },
      ],
    };

    const [tempByHistory, permByHistory] = await Promise.all([
      PurchasedWeb.find(matchByHistory),
      PermanentPurchasedWeb.find(matchByHistory),
    ]);

    for (const d of tempByHistory) toDisableTemp.set(String(d._id), d);
    for (const d of permByHistory) toDisablePerm.set(String(d._id), d);
  }

  const needsDisable = (d) =>
    d.isLive !== false ||
    !d.isFakePaymentProof ||
    !d.isRejected ||
    !d.isDisabled ||
    d.linkStatus !== 'rejected' ||
    !String(d.purchaseId || '').startsWith('REJECTED__') ||
    !isDisabledWebUrl(d.webUrl);

  for (const doc of toDisableTemp.values()) {
    if (needsDisable(doc)) {
      await disableOrderDocWithoutDelete(PurchasedWeb, doc, doc.adminFakePaymentNote, now);
      tempOrdersDisabled += 1;
    }
  }

  for (const doc of toDisablePerm.values()) {
    if (needsDisable(doc)) {
      await disableOrderDocWithoutDelete(PermanentPurchasedWeb, doc, doc.adminFakePaymentNote, now);
      permOrdersDisabled += 1;
    }
  }

  console.log('Done! No data was deleted.');
  console.log({
    flaggedFromUserHistory: flaggedPurchasedIds.size,
    userEntriesDisabled,
    tempOrdersDisabled,
    permOrdersDisabled,
    totalOrdersDisabled: tempOrdersDisabled + permOrdersDisabled,
  });

  await permanentConn.close();
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
