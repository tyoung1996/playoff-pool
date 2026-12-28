// The real pool: Google sign-in and Firestore.
import { firebaseConfig } from './config.js';
const V = 'https://www.gstatic.com/firebasejs/13.5.1/';

export async function createStore(changed) {
  const emu = location.hostname === 'localhost' && new URLSearchParams(location.search).has('emu');
  const [{ initializeApp }, A, F] = await Promise.all([import(`${V}firebase-app.js`), import(`${V}firebase-auth.js`), import(`${V}firebase-firestore.js`)]);
  const app = initializeApp(emu ? { apiKey: 'demo', projectId: 'demo-pool', authDomain: 'localhost' } : firebaseConfig);
  const auth = A.getAuth(app), db = F.getFirestore(app);
  if (emu) { A.connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true }); F.connectFirestoreEmulator(db, 'localhost', 8085); }

  const d = (...p) => F.doc(db, ...p), col = n => F.collection(db, n);
  const s = { ready: false, user: null, admin: false, member: false, settings: null, players: {}, adjustments: [], mine: [], entries: null, members: [], admins: [], invite: '', error: '' };
  let stops = [], stopAll = null, lockTimer = 0, session = 0;
  const watch = (ref, use, onError) => { const off = F.onSnapshot(ref, x => { use(x); changed(); }, e => { console.warn(e); if (onError) onError(e); }); stops.push(off); return off; };
  const rows = q => q.docs.map(x => ({ id: x.id, ...x.data() }));
  const millis = t => t?.toMillis?.() ?? null;

  // After the deadline everyone reads every team. Teams only change then if an admin changes
  // one, which bumps settings.rev, so a saved copy avoids re-reading them on every visit.
  async function readEveryone(retry = 0) {
    clearTimeout(lockTimer);
    if (s.admin) {
      if (!stopAll) stopAll = watch(col('entries'), q => { s.entries = rows(q); });
      return;
    }
    if (!s.settings?.lockAt) return;
    const wait = s.settings.lockAt - Date.now(), mine = session;
    if (wait > 0) { s.entries = null; lockTimer = setTimeout(readEveryone, Math.min(wait + 1500, 2 ** 31 - 1)); return; }
    const key = `pool-entries-${app.options.projectId}`, tag = `${s.settings.lockAt}/${s.settings.rev || 0}`;
    try {
      const c = JSON.parse(localStorage.getItem(key));
      if (c?.tag === tag) { s.entries = c.rows; return changed(); }
    } catch { /* no saved copy */ }
    try {
      const got = rows(await F.getDocs(col('entries'))).map(({ id, uid, owner, name, picks }) => ({ id, uid, owner, name, picks }));
      if (mine !== session) return;
      s.entries = got;
      try { localStorage.setItem(key, JSON.stringify({ tag, rows: got })); } catch { /* storage full */ }
      changed();
    } catch (e) { // this device's clock may be ahead of the server's
      console.warn(e);
      if (mine === session && retry < 20) lockTimer = setTimeout(() => readEveryone(retry + 1), 15000);
    }
  }

  function open() {
    watch(d('pool', 'settings'), x => {
      const v = x.data({ serverTimestamps: 'estimate' });
      s.settings = v ? { ...v, lockAt: millis(v.lockAt) } : null;
      readEveryone();
    });
    watch(d('pool', 'players'), x => { s.players = x.data()?.list || {}; });
    watch(d('pool', 'adjustments'), x => { s.adjustments = x.data()?.list || []; });
    watch(F.query(col('entries'), F.where('uid', '==', s.user.uid)), q => { s.mine = rows(q); });
    if (s.admin) {
      watch(col('members'), q => { s.members = rows(q); });
      watch(col('admins'), q => { s.admins = q.docs.map(x => x.id); });
      watch(d('private', 'invite'), x => { s.invite = x.data()?.code || ''; });
      readEveryone();
    }
  }

  async function join(code) {
    const u = s.user;
    await F.setDoc(d('members', u.uid), { name: (u.name || u.email).slice(0, 60), email: u.email, code, joinedAt: F.serverTimestamp() });
    localStorage.removeItem('pool-invite');
    s.member = true;
  }

  A.onAuthStateChanged(auth, async u => {
    const mine = ++session;
    stops.forEach(f => f()); stops = []; stopAll = null; clearTimeout(lockTimer);
    Object.assign(s, { ready: false, user: null, admin: false, member: false, settings: null, players: {}, adjustments: [], mine: [], entries: null, members: [], admins: [], invite: '', error: '' });
    if (u) {
      s.user = { uid: u.uid, name: u.displayName || u.email, email: u.email };
      try {
        const [m, a] = await Promise.all([F.getDoc(d('members', u.uid)), F.getDoc(d('admins', u.email.toLowerCase()))]);
        if (mine !== session) return;
        s.member = m.exists(); s.admin = a.exists();
        const code = localStorage.getItem('pool-invite');
        if (!s.member && !s.admin && code) await join(code).catch(() => { s.error = 'That invite link no longer works. Ask for a new one.'; });
        if (mine !== session) return;
        if (s.member || s.admin) open();
      } catch (e) { console.warn(e); s.error = "Couldn't reach the pool. Check your connection and reload."; }
    }
    s.ready = true; changed();
  });

  const bump = b => b.set(d('pool', 'settings'), { rev: F.increment(1) }, { merge: true });
  const adminBatch = async f => { const b = F.writeBatch(db); f(b); bump(b); await b.commit(); };

  return {
    state: s, demo: false, emu, now: () => Date.now(),
    signIn: () => A.signInWithPopup(auth, new A.GoogleAuthProvider()),
    testSignIn: (email, name) => emu && A.signInWithCredential(auth, A.GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, name, email_verified: true }))),
    signOut: () => A.signOut(auth),
    async saveEntry(e) {
      const ref = e.id ? d('entries', e.id) : F.doc(col('entries'));
      const body = { uid: e.uid ?? null, owner: e.owner, name: e.name, picks: e.picks, paid: !!e.paid, updatedAt: F.serverTimestamp() };
      if (s.admin) await adminBatch(b => b.set(ref, body)); else await F.setDoc(ref, body);
      return ref.id;
    },
    deleteEntry: id => (s.admin ? adminBatch(b => b.delete(d('entries', id))) : F.deleteDoc(d('entries', id))),
    setPaid: (id, paid) => F.updateDoc(d('entries', id), { paid }),
    saveSettings: p => F.setDoc(d('pool', 'settings'), 'lockAt' in p ? { ...p, lockAt: p.lockAt ? F.Timestamp.fromMillis(p.lockAt) : null } : p, { merge: true }),
    savePlayers: list => F.setDoc(d('pool', 'players'), { list }),
    saveAdjustments: list => F.setDoc(d('pool', 'adjustments'), { list }),
    setInvite: code => F.setDoc(d('private', 'invite'), { code }),
    addAdmin: email => F.setDoc(d('admins', email.trim().toLowerCase()), { addedBy: s.user.email }),
    removeAdmin: email => F.deleteDoc(d('admins', email)),
    removeMember: uid => F.deleteDoc(d('members', uid)),
  };
}
