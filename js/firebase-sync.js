// ===== Firebase Sync: Đăng nhập (Tên đăng nhập + Mật khẩu) & Đồng bộ Firestore =====
// Firebase JS SDK v10.12.2 (CDN ES Modules)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

import {
  getFirestore,
  doc,
  setDoc,
  getDoc
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const firebaseConfig = {
  apiKey: "AIzaSyAOiuSZ45gRpL5uh6IWuNsaeYvkc3Iv5Nk",
  authDomain: "balsheet-cloud.firebaseapp.com",
  projectId: "balsheet-cloud",
  storageBucket: "balsheet-cloud.firebasestorage.app",
  messagingSenderId: "928538610546",
  appId: "1:928538610546:web:c428de6fbb8d65701a2beb"
};

const USERNAME_SUFFIX = '@balsheet.app';
const CLOUD_DATA_PATH = 'balsheet_v2';

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

function normalizeUsername(username) {
  let u = String(username || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!u) return '';
  if (!u.includes('@')) u += USERNAME_SUFFIX;
  return u;
}

function displayUsername(user) {
  const email = user?.email || '';
  if (!email) return '';
  return email.endsWith(USERNAME_SUFFIX) ? email.slice(0, -USERNAME_SUFFIX.length) : email;
}

function translateAuthError(error) {
  const code = (error && error.code) || '';
  const map = {
    'auth/missing-email': 'Vui lòng nhập tên đăng nhập.',
    'auth/missing-password': 'Vui lòng nhập mật khẩu (tối thiểu 6 ký tự).',
    'auth/invalid-email': 'Tên đăng nhập không hợp lệ. Chỉ dùng chữ không dấu, số, dấu chấm hoặc gạch dưới.',
    'auth/user-not-found': 'Sai tên đăng nhập hoặc mật khẩu.',
    'auth/wrong-password': 'Sai tên đăng nhập hoặc mật khẩu.',
    'auth/invalid-credential': 'Sai tên đăng nhập hoặc mật khẩu.',
    'auth/user-disabled': 'Tài khoản đã bị vô hiệu hóa.',
    'auth/email-already-in-use': 'Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác hoặc bấm Đăng nhập.',
    'auth/weak-password': 'Mật khẩu tối thiểu 6 ký tự.',
    'auth/password-does-not-meet-requirements': 'Mật khẩu chưa đạt yêu cầu bảo mật của Firebase.',
    'auth/too-many-requests': 'Bạn đã thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.',
    'auth/network-request-failed': 'Lỗi kết nối mạng (hoặc bị chặn bởi Brave Shields).',
    'auth/operation-not-allowed': 'Chưa bật chế độ đăng nhập Email/Password trên Firebase Console.',
    'auth/admin-restricted-operation': 'Tính năng tự đăng ký đang bị tắt trên Firebase Console.',
    'auth/configuration-not-found': 'Chưa cấu hình Authentication trên Firebase Console.',
    'auth/internal-error': 'Lỗi hệ thống, vui lòng thử lại.'
  };
  if (map[code]) return map[code];
  if (error?.message && !code) return error.message;
  return code ? `Lỗi đăng nhập/đăng ký (${code}).` : 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}

export const FirebaseSync = {
  readyToSync: false,
  lastSyncAt: 0,
  conflict: null,
  lastPullFailed: false,

  getCurrentUser() {
    return auth.currentUser;
  },

  getDisplayUsername() {
    return displayUsername(auth.currentUser);
  },

  async loginWithUsername(username, password) {
    const email = normalizeUsername(username);
    if (!email) throw { code: 'auth/missing-email' };
    if (!password) throw { code: 'auth/missing-password' };
    await signInWithEmailAndPassword(auth, email, password);
    return email;
  },

  async registerWithUsername(username, password) {
    const email = normalizeUsername(username);
    if (!email) throw { code: 'auth/missing-email' };
    if (!password) throw { code: 'auth/missing-password' };
    if (String(password).length < 6) throw { code: 'auth/weak-password' };
    await createUserWithEmailAndPassword(auth, email, password);
    return email;
  },

  async logoutUser() {
    this.readyToSync = false;
    this.conflict = null;
    sessionStorage.removeItem('lastKnownCloudUpdatedAt');
    await signOut(auth);
  },

  onAuthStateChanged(callback) {
    return onAuthStateChanged(auth, callback);
  },

  async syncToCloud(data, { force = false } = {}) {
    const user = auth.currentUser;
    if (!user || (!this.readyToSync && !force)) return false;
    try {
      const ref = doc(db, 'users', user.uid, 'appData', CLOUD_DATA_PATH);
      const current = await getDoc(ref);
      const cloudUpdatedAt = Number(current.exists() ? current.data().updatedAt || 0 : 0);
      const knownUpdatedAt = Number(sessionStorage.getItem('lastKnownCloudUpdatedAt') || 0);
      if (!force && cloudUpdatedAt > knownUpdatedAt) {
        this.conflict = { cloudUpdatedAt };
        return false;
      }
      const updatedAt = Date.now();
      await setDoc(ref, { payload: JSON.stringify(data), updatedAt });
      sessionStorage.setItem('lastKnownCloudUpdatedAt', String(updatedAt));
      this.lastSyncAt = updatedAt;
      this.conflict = null;
      return true;
    } catch (e) {
      console.error('FirebaseSync.syncToCloud error:', e);
      return false;
    }
  },

  async pullFromCloud() {
    const user = auth.currentUser;
    if (!user) return null;
    this.lastPullFailed = false;
    try {
      const snap = await getDoc(doc(db, 'users', user.uid, 'appData', CLOUD_DATA_PATH));
      if (!snap.exists()) return null;
      const raw = snap.data();
      if (!raw || typeof raw.payload !== 'string') return null;
      sessionStorage.setItem('lastKnownCloudUpdatedAt', String(raw.updatedAt || Date.now()));
      return JSON.parse(raw.payload);
    } catch (e) {
      this.lastPullFailed = true;
      console.error('FirebaseSync.pullFromCloud error:', e);
      return null;
    }
  },

  normalizeUsername,
  displayUsername,
  translateAuthError
};
