import { create } from 'zustand';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import { doc, getDoc, setDoc, collection, query, where, getDocs, updateDoc } from 'firebase/firestore';
import { User } from '../types';
import { handleFirestoreError, OperationType } from '../lib/firestore-errors';

interface AuthState {
  user: User | null;
  loading: boolean;
  initialized: boolean;
  setUser: (u: User | null) => void;
  setLoading: (l: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: true,
  initialized: false,
  setUser: (user) => set({ user }),
  setLoading: (loading) => set({ loading }),
}));

onAuthStateChanged(auth, async (firebaseUser) => {
  const store = useAuthStore.getState();

  if (firebaseUser) {
    try {
      const userRef = doc(db, 'users', firebaseUser.uid);
      const userSnap = await getDoc(userRef);
      let currentUserData: User;

      if (userSnap.exists()) {
        currentUserData = userSnap.data() as User;
        store.setUser(currentUserData);
      } else {
        currentUserData = {
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          displayName: firebaseUser.displayName,
          photoURL: firebaseUser.photoURL,
          createdAt: Date.now(),
        };
        await setDoc(userRef, currentUserData);
        store.setUser(currentUserData);
      }

      // Bridge/link a manually added member to this authenticated user if email matches
      if (currentUserData.email) {
        try {
          const membersRef = collection(db, 'members');
          const q = query(membersRef, where('email', '==', currentUserData.email));
          const qSnap = await getDocs(q);
          if (!qSnap.empty) {
            await Promise.all(
              qSnap.docs.map(async (memberDoc) => {
                const data = memberDoc.data();
                if (!data.userId || data.userId !== currentUserData.uid) {
                  await updateDoc(doc(db, 'members', memberDoc.id), {
                    userId: currentUserData.uid,
                  });
                }
              })
            );
          }
        } catch (err) {
          window.console.warn('Could not link manual member record:', err);
        }
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
      } catch {
        // Fallback user state if profile sync fails temporarily
        store.setUser({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          displayName: firebaseUser.displayName,
          photoURL: firebaseUser.photoURL,
          createdAt: Date.now(),
        });
      }
    }
  } else {
    store.setUser(null);
  }

  useAuthStore.setState({ loading: false, initialized: true });
});
