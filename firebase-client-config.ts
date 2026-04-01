// Firebase client configuration for frontend (Phase 7)
// This config is for client-side apps (web, mobile)
// DO NOT use in Cloud Functions - use firebase-admin instead

export const firebaseConfig = {
  apiKey: "AIzaSyDBzbOyqeiUGn1d5uVbSPnySRyR2pFK3UA",
  authDomain: "tow-away-alerts.firebaseapp.com",
  projectId: "tow-away-alerts",
  storageBucket: "tow-away-alerts.firebasestorage.app",
  messagingSenderId: "364656099655",
  appId: "1:364656099655:web:0f9957bfccd375acd04c62",
  measurementId: "G-GKH247XFMJ"
};

// Usage in frontend (when you build it):
// import { initializeApp } from "firebase/app";
// import { getAnalytics } from "firebase/analytics";
// 
// const app = initializeApp(firebaseConfig);
// const analytics = getAnalytics(app);
