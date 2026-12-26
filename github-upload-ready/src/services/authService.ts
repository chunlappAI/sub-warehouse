import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({
  prompt: 'select_account',
});

let isSigningIn = false;
// In-memory only access token cache (never stored in localStorage or sessionStorage)
let cachedAccessToken: string | null = null;

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export type GoogleSignInResult =
  | { status: 'success'; user: User; accessToken: string }
  | { status: 'cancelled' }
  | { status: 'error'; code?: string; message: string };

export const googleSignIn = async (): Promise<GoogleSignInResult> => {
  if (isSigningIn) {
    return { status: 'cancelled' };
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      return {
        status: 'error',
        message: 'Google sign-in completed, but Workspace permissions were not granted. Please try again and allow Drive & Sheets access.',
      };
    }
    cachedAccessToken = credential.accessToken;
    return { status: 'success', user: result.user, accessToken: cachedAccessToken };
  } catch (error: unknown) {
    const errObj = error as { code?: string; message?: string };
    const code = errObj?.code || '';

    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { status: 'cancelled' };
    }
    if (code === 'auth/popup-blocked') {
      return {
        status: 'error',
        code,
        message: 'Sign-in pop-up was blocked by your browser. Please allow pop-ups for this site and click Sign in with Google again.',
      };
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return {
        status: 'error',
        code,
        message: `Domain "${host}" is not authorized in Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains (or use your own Firebase project in firebase-applet-config.json). You can also test immediately with Local Demo Mode below.`,
      };
    }
    return {
      status: 'error',
      code,
      message: errObj?.message || 'Unable to complete Google sign-in. Please try again.',
    };
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = (): string | null => cachedAccessToken;

export const clearAccessToken = () => {
  cachedAccessToken = null;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};
