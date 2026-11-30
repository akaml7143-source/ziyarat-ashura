import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-khatma-spark-rules';
const OWNER_UID = 'Yh63jtLEhphtI2F80PPwLjxYuVi1';
const KHATMA_ID = 'test-khatma';
const USER_UID = 'participant-1';
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') },
  });
});

after(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'group_khatmas', KHATMA_ID), {
      title: 'ختمة الاختبار',
      description: '',
      intentions: ['إهداء إلى الوالدين', 'إهداء عام'],
      status: 'open',
      createdAt: Timestamp.now(),
      createdBy: OWNER_UID,
    });
    await setDoc(doc(db, 'group_khatma_stats', KHATMA_ID), {
      totalReadings: 0,
      totalParticipants: 0,
      intentionCounts: {
        'إهداء إلى الوالدين': 0,
        'إهداء عام': 0,
      },
    });
    await setDoc(doc(db, 'group_khatma_stats', 'global'), {
      totalReadings: 0,
      totalParticipants: 0,
    });
  });
});

async function submitReading(db, uid, requestId, readId, dedication = '') {
  return runTransaction(db, async (tx) => {
    const khatmaRef = doc(db, 'group_khatmas', KHATMA_ID);
    const statsRef = doc(db, 'group_khatma_stats', KHATMA_ID);
    const globalRef = doc(db, 'group_khatma_stats', 'global');
    const cooldownRef = doc(db, 'group_khatma_user_cooldowns', uid);
    const requestRef = doc(db, 'group_khatma_submission_requests', uid + '_' + requestId);
    const participantRef = doc(db, 'group_khatma_participants', KHATMA_ID + '_' + uid);
    const globalParticipantRef = doc(db, 'group_khatma_global_participants', uid);
    const recentRef = doc(db, 'group_khatma_recent_reads', readId);

    const requestSnap = await tx.get(requestRef);
    if (requestSnap.exists()) return true;
    const khatmaSnap = await tx.get(khatmaRef);
    const statsSnap = await tx.get(statsRef);
    const globalSnap = await tx.get(globalRef);
    const cooldownSnap = await tx.get(cooldownRef);
    const participantSnap = await tx.get(participantRef);
    const globalParticipantSnap = await tx.get(globalParticipantRef);

    assert.equal(khatmaSnap.data().status, 'open');
    const stats = statsSnap.data();
    const global = globalSnap.data();
    const counts = { ...stats.intentionCounts };
    counts['إهداء إلى الوالدين'] += 1;

    tx.update(statsRef, {
      totalReadings: stats.totalReadings + 1,
      totalParticipants: stats.totalParticipants + (participantSnap.exists() ? 0 : 1),
      intentionCounts: counts,
      updatedAt: serverTimestamp(),
      lastReadId: readId,
    });
    tx.update(globalRef, {
      totalReadings: global.totalReadings + 1,
      totalParticipants: global.totalParticipants + (globalParticipantSnap.exists() ? 0 : 1),
      updatedAt: serverTimestamp(),
      lastReadId: readId,
    });
    tx.set(cooldownRef, {
      lastRegisteredAt: serverTimestamp(),
      lastReadId: readId,
      lastRequestId: requestId,
      lastKhatmaId: KHATMA_ID,
    });
    tx.set(requestRef, {
      uid,
      requestId,
      khatmaId: KHATMA_ID,
      readId,
      createdAt: serverTimestamp(),
    });
    tx.set(recentRef, {
      khatmaId: KHATMA_ID,
      intention: 'إهداء إلى الوالدين',
      dedication,
      createdAt: serverTimestamp(),
    });
    if (!participantSnap.exists()) {
      tx.set(participantRef, { uid, khatmaId: KHATMA_ID, joinedAt: serverTimestamp() });
    }
    if (!globalParticipantSnap.exists()) {
      tx.set(globalParticipantRef, { uid, khatmaId: KHATMA_ID, joinedAt: serverTimestamp() });
    }
    return false;
  });
}

test('one valid reading updates all shared counters atomically', async () => {
  const db = env.authenticatedContext(USER_UID).firestore();
  await assertSucceeds(submitReading(db, USER_UID, 'request-001', 'reading-001', 'الوالدان'));

  const stats = await getDoc(doc(db, 'group_khatma_stats', KHATMA_ID));
  const global = await getDoc(doc(db, 'group_khatma_stats', 'global'));
  const reads = await getDocs(collection(db, 'group_khatma_recent_reads'));

  assert.equal(stats.data().totalReadings, 1);
  assert.equal(stats.data().totalParticipants, 1);
  assert.equal(stats.data().intentionCounts['إهداء إلى الوالدين'], 1);
  assert.equal(global.data().totalReadings, 1);
  assert.equal(global.data().totalParticipants, 1);
  assert.equal(reads.size, 1);
  assert.deepEqual(
    Object.keys(reads.docs[0].data()).sort(),
    ['createdAt', 'dedication', 'intention', 'khatmaId'].sort(),
  );
});

test('a second reading within 15 minutes is rejected with no partial counter changes', async () => {
  const db = env.authenticatedContext(USER_UID).firestore();
  await assertSucceeds(submitReading(db, USER_UID, 'request-001', 'reading-001'));
  await assertFails(submitReading(db, USER_UID, 'request-002', 'reading-002'));

  const stats = await getDoc(doc(db, 'group_khatma_stats', KHATMA_ID));
  const global = await getDoc(doc(db, 'group_khatma_stats', 'global'));
  const reads = await getDocs(collection(db, 'group_khatma_recent_reads'));

  assert.equal(stats.data().totalReadings, 1);
  assert.equal(global.data().totalReadings, 1);
  assert.equal(reads.size, 1);
});

test('a participant cannot directly edit shared counters', async () => {
  const db = env.authenticatedContext(USER_UID).firestore();
  await assertFails(updateDoc(doc(db, 'group_khatma_stats', KHATMA_ID), {
    totalReadings: 900,
  }));
});

test('only the configured owner can create a khatma', async () => {
  const userDb = env.authenticatedContext(USER_UID).firestore();
  await assertFails(setDoc(doc(userDb, 'group_khatmas', 'fake-khatma'), {
    title: 'مزيف',
    intentions: ['نية'],
    status: 'open',
    createdAt: serverTimestamp(),
  }));

  const ownerDb = env.authenticatedContext(OWNER_UID).firestore();
  await assertSucceeds(setDoc(doc(ownerDb, 'group_khatmas', 'owner-khatma'), {
    title: 'ختمة الإدارة',
    intentions: ['نية'],
    status: 'open',
    createdAt: serverTimestamp(),
  }));
});
