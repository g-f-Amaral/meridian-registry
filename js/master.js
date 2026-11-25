import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { addDoc, collection, doc, getDoc, getFirestore, onSnapshot, runTransaction, serverTimestamp, Timestamp, updateDoc } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const app = initializeApp(firebaseConfig, 'meridian-master');
const db = getFirestore(app);
const auth = getAuth(app);
const byId = id => document.getElementById(id);
const status = byId('status');
let subscriptions = [];
let teams = [];
let pilots = [];
let contracts = [];

function selectOptions(select, options) {
  const selected = select.value;
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (options.some(([value]) => selected === value)) select.value = selected;
}

function renderRegistry() {
  const options = teams.map(team => [team.id, team.name]);
  selectOptions(byId('assignedTeam'), [['', 'Nenhuma'], ...options]);
  selectOptions(byId('npcTeam'), [['', 'Independente'], ...options]);
  const entries = [...teams.map(team => ['teams', team, team.name]), ...pilots.map(pilot => ['pilots', pilot, pilot.callsign])];
  byId('npcRoster').replaceChildren(...entries.map(([path, entry, name]) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'secondary';
    button.textContent = entry.npc ? 'Marcar como jogador' : 'Marcar como NPC';
    button.onclick = () => updateDoc(doc(db, path, entry.id), {npc: !entry.npc}).catch(showError);
    row.append((path === 'teams' ? 'Equipe · ' : 'Piloto · ') + name + ' ', button);
    return row;
  }));
  selectOptions(byId('npcParticipant'), [
    ['', 'Selecione'],
    ...teams.filter(team => team.npc).map(team => ['team:' + team.id, team.name]),
    ...pilots.filter(pilot => pilot.npc && !pilot.teamId).map(pilot => ['pilot:' + pilot.id, pilot.callsign])
  ]);
}

function callsignKey(name) {
  return name && !name.includes('/') && !/^(__.*__|\.{1,2})$/.test(name) ? name.toLowerCase() : '';
}

byId('indexPilots').onclick = async event => {
  const button = event.currentTarget;
  const output = byId('indexStatus');
  const groups = new Map();
  for (const pilot of pilots) {
    const key = callsignKey(pilot.callsign?.trim());
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pilot);
  }
  const conflicts = [];
  let added = 0;
  button.disabled = true;
  try {
    for (const [key, profiles] of groups) {
      if (!key || profiles.length !== 1) {
        conflicts.push(...profiles.map(profile => profile.callsign));
        continue;
      }
      const [profile] = profiles;
      const ref = doc(db, 'pilotAliases', key);
      const result = await runTransaction(db, async tx => {
        const alias = await tx.get(ref);
        if (alias.exists()) return alias.data().pilotId === profile.id ? 'existing' : 'conflict';
        tx.set(ref, {pilotId: profile.id});
        return 'added';
      });
      if (result === 'added') added++;
      if (result === 'conflict') conflicts.push(profile.callsign);
    }
    output.textContent = added + ' codinome(s) habilitado(s).' +
      (conflicts.length ? ' Revise estes registros no Firestore: ' + conflicts.join(', ') + '.' : '');
  } catch {
    output.textContent = 'A atualização foi interrompida após ' + added + ' cadastro(s). Você pode executá-la novamente.';
  } finally {
    button.disabled = false;
  }
};

function showError(error) {
  if (error.message === 'duplicate-callsign') {
    status.textContent = 'Este codinome já está registrado.';
    return;
  }
  status.textContent = error.message === 'unavailable'
    ? 'O contrato está encerrado, lotado ou indisponível para este participante.'
    : 'A operação falhou. Confira sua sessão e as permissões do mestre.';
}

function watch(path, callback) {
  return onSnapshot(collection(db, path), snapshot => callback(snapshot.docs.map(entry => ({...entry.data(), id: entry.id}))), showError);
}

onAuthStateChanged(auth, async user => {
  for (const stop of subscriptions) stop();
  subscriptions = [];
  byId('admin').hidden = true;
  byId('login').hidden = false;
  if (!user) return;
  try {
    const access = await getDoc(doc(db, 'masters', user.uid));
    if (auth.currentUser?.uid !== user.uid) return;
    if (!access.exists()) {
      status.textContent = 'Esta conta não tem acesso ao painel do mestre.';
      return;
    }
    status.textContent = '';
    byId('login').hidden = true;
    byId('admin').hidden = false;
    subscriptions = [
      watch('teams', records => { teams = records; renderRegistry(); }),
      watch('pilots', records => { pilots = records; renderRegistry(); }),
      watch('contracts', records => {
        contracts = records;
        selectOptions(byId('npcContract'), [['', 'Selecione'], ...contracts.map(contract => [contract.id, contract.title])]);
      })
    ];
  } catch (error) { showError(error); }
});

byId('login').onsubmit = async event => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  try {
    await signInWithEmailAndPassword(auth, data.get('email'), data.get('password'));
    event.target.reset();
  } catch {
    status.textContent = 'E-mail ou senha inválidos, ou autenticação indisponível.';
  }
};

byId('logout').onclick = () => signOut(auth).catch(showError);

byId('publish').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const {closesAt, ...contract} = Object.fromEntries(new FormData(form));
  if (contract.type === 'Compulsório' && (!contract.assignedTeam || contract.audience === 'solo')) {
    status.textContent = 'Escolha a equipe designada para o contrato compulsório.';
    return;
  }
  const deadline = closesAt ? new Date(closesAt) : null;
  if (deadline && (!Number.isFinite(deadline.getTime()) || deadline.getTime() <= Date.now())) {
    status.textContent = 'Escolha um horário futuro para o encerramento.';
    return;
  }
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await addDoc(collection(db, 'contracts'), {
      ...contract, open: Boolean(contract.open), featured: Boolean(contract.featured),
      capacity: Number(contract.capacity), registrations: {}, closesAt: deadline ? Timestamp.fromDate(deadline) : null
    });
    form.reset();
    status.textContent = 'Contrato publicado.';
  } catch (error) { showError(error); }
  finally { button.disabled = false; }
};

byId('npc').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const {callsign, teamId} = Object.fromEntries(new FormData(form));
  if (!callsign.trim()) return;
  try {
    const name = callsign.trim();
    const key = callsignKey(name);
    if (!key) {
      status.textContent = 'Informe um codinome válido, sem barra.';
      return;
    }
    const pilot = doc(collection(db, 'pilots'));
    const alias = doc(db, 'pilotAliases', key);
    await runTransaction(db, async tx => {
      if ((await tx.get(alias)).exists()) throw new Error('duplicate-callsign');
      tx.set(pilot, {callsign: name, teamId, npc: true});
      tx.set(alias, {pilotId: pilot.id});
    });
    form.reset();
    status.textContent = 'Piloto NPC registrado.';
  } catch (error) { showError(error); }
};

byId('assign').onsubmit = async event => {
  event.preventDefault();
  const {contractId, participant} = Object.fromEntries(new FormData(event.currentTarget));
  const solo = participant.startsWith('pilot:');
  const id = participant.slice(participant.indexOf(':') + 1);
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'contracts', contractId);
      const snapshot = await tx.get(ref);
      const npc = await tx.get(doc(db, solo ? 'pilots' : 'teams', id));
      const contract = snapshot.data();
      const target = npc.data();
      const registrations = contract?.registrations ?? {};
      const audience = contract?.audience ?? 'teams';
      if (!contract || !target?.npc || (solo && target.teamId) || contract.acceptedBy
        || contract.closesAt?.toMillis() <= Date.now()
        || Object.hasOwn(registrations, participant)
        || (audience !== 'both' && audience !== (solo ? 'solo' : 'teams'))
        || (contract.assignedTeam && (solo || contract.assignedTeam !== id))
        || (contract.type === 'Compulsório' && (solo || contract.assignedTeam !== id))
        || (!contract.open && Object.keys(registrations).length)
        || (contract.open && contract.capacity > 0 && Object.keys(registrations).length >= contract.capacity)) {
        throw new Error('unavailable');
      }
      if (!Object.hasOwn(contract, 'open')) {
        tx.update(ref, {acceptedBy: target.name, acceptedTeam: id, acceptedAt: serverTimestamp(), assignedBy: auth.currentUser.uid});
        return;
      }
      tx.update(ref, {registrations: {...registrations, [participant]: {
        name: solo ? target.callsign : target.name,
        callsign: solo ? target.callsign : '',
        at: serverTimestamp(),
        assignedBy: auth.currentUser.uid
      }}});
    });
    status.textContent = 'Aceite registrado.';
  } catch (error) { showError(error); }
};
