import * as admin from 'firebase-admin';

import { ensureFirebaseAdminInitialized } from '../config/firebase-admin';
import { signupRejected } from '../http/signup-rejected.error';

/**
 * specs/0378 — a conta de e-mail e senha do Firebase é criada pelo BFF (Admin SDK), só depois que o cadastro de loja
 * ou de revendedor passou por todas as travas (REQ-1/REQ-2). Interface para os controllers serem testados sem Firebase.
 */
export interface IFirebaseAccountService {
  /** `true` se o e-mail já tem conta no Firebase (qualquer provedor). */
  emailHasAccount(email: string): Promise<boolean>;
  /** Cria a conta e devolve o uid. A senha nunca é gravada nem registrada em log. */
  createAccount(email: string, password: string): Promise<string>;
  deleteAccount(uid: string): Promise<void>;
}

function firebaseCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
}

export class FirebaseAdminAccountService implements IFirebaseAccountService {
  async emailHasAccount(email: string): Promise<boolean> {
    ensureFirebaseAdminInitialized();
    try {
      await admin.auth().getUserByEmail(email);
      return true;
    } catch (error) {
      if (firebaseCode(error) === 'auth/user-not-found') return false;
      throw error;
    }
  }

  async createAccount(email: string, password: string): Promise<string> {
    ensureFirebaseAdminInitialized();
    try {
      const user = await admin.auth().createUser({ email, password, emailVerified: false });
      return user.uid;
    } catch (error) {
      const code = firebaseCode(error);
      if (code === 'auth/email-already-exists') throw signupRejected('EMAIL_HAS_ACCOUNT');
      if (code === 'auth/invalid-password') throw signupRejected('WEAK_PASSWORD');
      if (code === 'auth/invalid-email') throw signupRejected('INVALID_EMAIL');
      throw error;
    }
  }

  async deleteAccount(uid: string): Promise<void> {
    ensureFirebaseAdminInitialized();
    await admin.auth().deleteUser(uid);
  }
}

/**
 * specs/0378 REQ-4/REQ-5 — confere que o e-mail ainda não tem conta, cria a conta e roda `register(uid)`. Se `register`
 * falhar, apaga a conta recém-criada (nada fica pela metade) e repassa o erro original.
 */
export async function withNewFirebaseAccount<T>(
  accounts: IFirebaseAccountService,
  email: string,
  password: string,
  register: (uid: string) => Promise<T>,
): Promise<T> {
  if (await accounts.emailHasAccount(email)) throw signupRejected('EMAIL_HAS_ACCOUNT');
  const uid = await accounts.createAccount(email, password);
  try {
    return await register(uid);
  } catch (error) {
    await accounts.deleteAccount(uid).catch((deleteError: unknown) => {
      console.error('[signup] conta do Firebase criada e não apagada depois da falha do cadastro:', uid, deleteError);
    });
    throw error;
  }
}
