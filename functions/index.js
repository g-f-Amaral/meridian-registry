const {initializeApp} = require('firebase-admin/app');
const {getFirestore, Timestamp, FieldPath, FieldValue} = require('firebase-admin/firestore');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const logger = require('firebase-functions/logger');

initializeApp();
const db = getFirestore();
const HOURS_12 = 12 * 60 * 60 * 1000;
const PAGE_SIZE = 50;

function archiveDeadline(contract, settlements, now) {
  if (contract.archived || contract.autoArchivePaused) return null;
  const registrations = Object.keys(contract.registrations ?? {});
  const legacy = contract.acceptedBy && (contract.acceptedTeam
    ? 'team:' + contract.acceptedTeam
    : contract.acceptedPilot && 'pilot:' + contract.acceptedPilot);
  const keys = contract.financeWinner ? [contract.financeWinner]
    : [...new Set([...registrations, ...(legacy ? [legacy] : [])])];
  if (!keys.length) return null;

  const closes = contract.closesAt?.toMillis();
  const full = contract.capacity > 0 && registrations.length >= contract.capacity;
  if (contract.open && !contract.financeWinner && !full && closes == null) return null;

  const byParticipant = new Map(settlements.map(settlement => [settlement.participantKey, settlement]));
  const paidAt = keys.map(key => {
    const settlement = byParticipant.get(key);
    return settlement?.status === 'paid' ? settlement.paidAt?.toMillis() : undefined;
  });
  if (paidAt.some(value => !Number.isFinite(value))) return null;
  const closesBeforeArchive = contract.open && !full && !contract.financeWinner ? closes : now;
  return Math.max(Math.max(...paidAt) + HOURS_12, closesBeforeArchive);
}

async function enqueueRecentPayments() {
  const cursorRef = db.doc('publicationAutomation/archiveCursor');
  await db.runTransaction(async transaction => {
    const cursor = (await transaction.get(cursorRef)).data();
    let payments = db.collection('settlements').orderBy('paidAt').orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
    if (cursor) payments = payments.startAfter(cursor.paidAt, cursor.id);
    const page = await transaction.get(payments);
    if (page.empty) return;
    const contracts = new Set(page.docs.map(snapshot => snapshot.data().contractId).filter(Boolean));
    // Recompute each contract from current settlements, including reversals.
    for (const id of contracts) transaction.set(db.doc('archiveChecks/' + id), {dueAt: Timestamp.now()});
    const last = page.docs.at(-1);
    transaction.set(cursorRef, {paidAt: last.data().paidAt, id: last.id});
  });
}

async function publishQueued(reference) {
  await db.runTransaction(async transaction => {
    const entry = (await transaction.get(reference)).data();
    if (entry?.state !== 'scheduled' || !entry.scheduledAt || entry.scheduledAt.toMillis() > Date.now()) return;
    if (!['contracts', 'dispatches'].includes(entry.collectionName) || !entry.payload?.title?.trim()) {
      throw new Error('Publicação programada inválida.');
    }
    transaction.create(db.collection(entry.collectionName).doc(reference.id), {
      ...entry.payload, publishedAt: FieldValue.serverTimestamp()
    });
    transaction.delete(reference);
  });
}

async function archiveContract(reference) {
  await db.runTransaction(async transaction => {
    const check = (await transaction.get(reference)).data();
    const now = Date.now();
    if (!check || check.dueAt.toMillis() > now) return;
    const contractRef = db.collection('contracts').doc(reference.id);
    const contract = (await transaction.get(contractRef)).data();
    if (!contract || contract.archived || contract.autoArchivePaused) {
      transaction.delete(reference);
      return;
    }
    const payments = await transaction.get(db.collection('settlements').where('contractId', '==', reference.id));
    const deadline = archiveDeadline(contract, payments.docs.map(doc => doc.data()), now);
    if (deadline == null) {
      transaction.delete(reference);
    } else if (deadline > now) {
      transaction.update(reference, {dueAt: Timestamp.fromMillis(deadline)});
    } else {
      transaction.update(contractRef, {archived: true, archivedAt: FieldValue.serverTimestamp()});
      transaction.delete(reference);
    }
  });
}

exports.processMeridianPublications = onSchedule('* * * * *', async () => {
  const now = Timestamp.now();
  const queued = await db.collection('publicationQueue').where('scheduledAt', '<=', now).limit(PAGE_SIZE).get();
  const published = await Promise.allSettled(queued.docs.map(doc => publishQueued(doc.ref)));
  published.forEach((result, index) => {
    if (result.status === 'rejected') logger.error('Falha na publicação programada', queued.docs[index].id, result.reason);
  });

  await enqueueRecentPayments();
  const archives = await db.collection('archiveChecks').where('dueAt', '<=', now).limit(PAGE_SIZE).get();
  const archived = await Promise.allSettled(archives.docs.map(doc => archiveContract(doc.ref)));
  archived.forEach((result, index) => {
    if (result.status === 'rejected') logger.error('Falha no arquivamento de contrato', archives.docs[index].id, result.reason);
  });
});
