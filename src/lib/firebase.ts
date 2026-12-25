import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { FirestoreConnectionStatus } from '../types';

export function isFirebaseConfigValid(): boolean {
  const projectId = firebaseConfig.projectId?.trim() || '';
  const apiKey = firebaseConfig.apiKey?.trim() || '';
  const appId = firebaseConfig.appId?.trim() || '';
  const dbId = firebaseConfig.firestoreDatabaseId?.trim() || '';
  if (!projectId || !apiKey || !appId || !dbId) return false;
  if (projectId === 'remixed-project-id' || dbId === 'remixed-firestore-database-id') return false;
  return true;
}

export const firebaseConfigValid = isFirebaseConfigValid();

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authState: {
    isAuthenticated: boolean;
    emailVerified: boolean;
    isAnonymous: boolean;
    providerIds: string[];
  };
}

export function formatFirestoreErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  if (code === 'permission-denied' || raw.includes('Missing or insufficient permissions')) {
    return 'Permission denied by Firestore security rules. Make sure you are signed in with a verified Google account.';
  }
  if (code === 'unavailable' || raw.toLowerCase().includes('the client is offline')) {
    return 'Firestore is currently unreachable (client appears offline). Check your network connection.';
  }
  if (code === 'resource-exhausted' || raw.includes('Quota exceeded')) {
    return 'Firestore free-tier quota has been reached. Quota resets daily at midnight Pacific.';
  }
  if (code === 'unauthenticated') {
    return 'Your session is no longer authenticated. Please sign in again.';
  }
  return raw || 'Database operation failed.';
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authState: {
      isAuthenticated: Boolean(auth.currentUser),
      emailVerified: Boolean(auth.currentUser?.emailVerified),
      isAnonymous: Boolean(auth.currentUser?.isAnonymous),
      providerIds:
        auth.currentUser?.providerData?.map((provider) => provider.providerId) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(formatFirestoreErrorMessage(error));
}

export async function checkFirestoreConnection(): Promise<FirestoreConnectionStatus> {
  const checkedAt = new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  if (!firebaseConfigValid) {
    return {
      state: 'unconfigured',
      message: 'Firebase project configuration is missing or still uses placeholder values.',
      checkedAt,
    };
  }

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      state: 'reachable',
      message: 'Firestore server responded and is reachable.',
      checkedAt,
    };
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    const msg = error instanceof Error ? error.message : String(error);
    const lower = msg.toLowerCase();

    // A permission-denied response on the default-deny probe path proves the live Firestore
    // endpoint and security rules responded (not offline/unreachable).
    if (code === 'permission-denied' || lower.includes('missing or insufficient permissions')) {
      return {
        state: 'reachable',
        message: 'Firestore server responded (security rules active).',
        checkedAt,
      };
    }

    if (code === 'not-found' || lower.includes('database') && lower.includes('not found')) {
      return {
        state: 'not_found',
        message: 'The configured Firestore database ID was not found on the Firebase project.',
        checkedAt,
      };
    }

    if (code === 'unavailable' || lower.includes('the client is offline') || lower.includes('network')) {
      return {
        state: 'offline',
        message: 'Could not reach Firestore (offline or network blocked).',
        checkedAt,
      };
    }

    return {
      state: 'error',
      message: formatFirestoreErrorMessage(error),
      checkedAt,
    };
  }
}

export async function testConnection(): Promise<void> {
  const status = await checkFirestoreConnection();
  if (status.state === 'offline' || status.state === 'unconfigured' || status.state === 'not_found') {
    console.error(`Firestore connectivity check (${status.state}): ${status.message}`);
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}
