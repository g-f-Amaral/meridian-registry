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

function loginError(error) {
  switch (error.code) {
    case 'auth/operation-not-allowed':
      return 'Habilite E-mail/senha em Authentication no projeto meridian-omni.';
    case 'auth/user-disabled':
      return 'A conta de mestre está desativada no Firebase.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'O Firebase recusou o acesso. Confira se a conta amaral@meridian-omni.web.app existe em Authentication e use a senha cadastrada nela.';
    case 'auth/too-many-requests':
      return 'O Firebase bloqueou novas tentativas temporariamente. Aguarde antes de tentar novamente.';
    case 'auth/network-request-failed':
      return 'A conexão com o Firebase falhou. Tente novamente.';
    case 'permission-denied':
      return 'A autenticação passou, mas o Firestore recusou a consulta da permissão. Confira as regras publicadas.';
    default:
      return 'Não foi possível concluir o acesso ao painel.';
  }
}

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
      status.textContent = 'A senha foi aceita. Cadastre o UID desta conta na coleção masters do Firestore.';
      return;
    }
    form.elements.password.value = '';
    location.replace('master.html');
  } catch (error) {
    status.textContent = loginError(error);
  } finally {
    button.disabled = false;
  }
};
