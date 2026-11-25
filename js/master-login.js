import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { browserSessionPersistence, getAuth, setPersistence, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { doc, getDoc, getFirestore } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const app = initializeApp(firebaseConfig, 'meridian-master');
const auth = getAuth(app);
const db = getFirestore(app);
const form = document.getElementById('masterLogin');
const status = document.getElementById('loginStatus');
const masterEmail = 'amaral@meridian-omni.web.app';

form.onsubmit = async event => {
  event.preventDefault();
  const data = new FormData(form);
  if (data.get('username').trim().toLowerCase() !== 'amaral') {
    status.textContent = 'Usuário ou senha inválidos.';
    return;
  }
  const button = form.querySelector('button');
  button.disabled = true;
  status.textContent = 'Verificando acesso…';
  try {
    await setPersistence(auth, browserSessionPersistence);
    const {user} = await signInWithEmailAndPassword(auth, masterEmail, data.get('password'));
    const permission = await getDoc(doc(db, 'masters', user.uid));
    if (!permission.exists()) {
      await signOut(auth);
      status.textContent = 'Esta conta ainda não tem acesso de mestre.';
      return;
    }
    form.elements.password.value = '';
    location.replace('master.html');
  } catch {
    status.textContent = 'Não foi possível entrar. Confira a senha e a configuração da conta.';
  } finally {
    button.disabled = false;
  }
};
