import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { addDoc, collection, doc, getDoc, getFirestore, onSnapshot, runTransaction, serverTimestamp, Timestamp, updateDoc } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const app = initializeApp(firebaseConfig, 'meridian-master');
const db = getFirestore(app);
const auth = getAuth(app);
const byId = id => document.getElementById(id);
const status = byId('status');
let subscriptions = [];
const publishForm = byId('publish');
const publishStatus = byId('publishStatus');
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
  const roster = byId('npcRoster');
  roster.replaceChildren();
  for (const team of teams) {
    const group = rosterGroup(team.name, npcControl('teams', team, false));
    for (const pilot of pilots.filter(entry => entry.teamId === team.id)) {
      group.list.append(pilotRow(pilot, Boolean(team.npc)));
    }
    if (!group.list.childElementCount) group.list.append(Object.assign(document.createElement('li'), {textContent: 'Nenhum piloto cadastrado.'}));
    roster.append(group.row);
  }
  const unattached = pilots.filter(pilot => !teams.some(team => team.id === pilot.teamId));
  if (unattached.length) {
    const group = rosterGroup('Independentes e pilotos sem equipe cadastrada');
    for (const pilot of unattached) group.list.append(pilotRow(pilot, false));
    roster.append(group.row);
  }
  selectOptions(byId('npcParticipant'), [
    ['', 'Selecione'],
    ...teams.filter(team => team.npc).map(team => ['team:' + team.id, team.name]),
    ...pilots.filter(pilot => pilot.npc && !pilot.teamId).map(pilot => ['pilot:' + pilot.id, pilot.callsign])
  ]);
}

function npcControl(path, record, inherited) {
  const label = document.createElement('label');
  label.className = 'npc-toggle';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(record.npc || inherited);
  input.disabled = inherited;
  input.onchange = async () => {
    input.disabled = true;
    try {
      await updateDoc(doc(db, path, record.id), {npc: input.checked});
    } catch (error) {
      input.checked = Boolean(record.npc);
      showError(error);
    } finally {
      input.disabled = false;
    }
  };
  label.append(input, inherited ? 'NPC pela equipe' : 'NPC');
  input.setAttribute('aria-label', 'NPC: ' + (record.name ?? record.callsign));
  return label;
}

function rosterGroup(title, control) {
  const row = document.createElement('li');
  const heading = document.createElement('div');
  const name = document.createElement('h3');
  const list = document.createElement('ul');
  name.textContent = title;
  heading.className = 'npc-row';
  heading.append(name);
  if (control) heading.append(control);
  row.append(heading, list);
  return {row, list};
}

function pilotRow(pilot, inherited) {
  const row = document.createElement('li');
  const name = document.createElement('span');
  name.textContent = pilot.callsign;
  row.className = 'npc-row';
  row.append(name, npcControl('pilots', pilot, inherited));
  return row;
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

export function mountMaster(terminal) {
  onAuthStateChanged(auth, async user => {
    for (const stop of subscriptions) stop();
    subscriptions = [];
    terminal.hide();
    if (!user) {
      location.replace('master-login.html');
      return;
    }
    try {
      const access = await getDoc(doc(db, 'masters', user.uid));
      if (auth.currentUser?.uid !== user.uid) return;
      if (!access.exists()) {
        await signOut(auth);
        return;
      }
      status.textContent = '';
      terminal.show();
      renderPreview();
      subscriptions = [
        watch('teams', records => { teams = records; renderRegistry(); terminal.teams(records); }),
        watch('pilots', records => { pilots = records; renderRegistry(); }),
        watch('contracts', records => {
          contracts = records;
          terminal.contracts(records);
          selectOptions(byId('npcContract'), [['', 'Selecione'], ...contracts.map(contract => [contract.id, contract.title])]);
        }),
        watch('dispatches', terminal.dispatches)
      ];
    } catch {
      byId('accessStatus').textContent = 'Não foi possível verificar a permissão de mestre.';
      byId('retryAccess').hidden = false;
    }
  });

  function renderPreview() {
    const draft = readDraft();
    terminal.preview(draft);
  }

  const pages = [...document.querySelectorAll('[data-master-page]')];
  for (const page of pages) {
    page.onclick = () => {
      for (const tab of pages) {
        byId(tab.dataset.masterPage).hidden = page !== tab;
        tab.setAttribute('aria-pressed', String(page === tab));
      }
    };
  }

  publishForm.addEventListener('input', renderPreview);
  publishForm.addEventListener('reset', () => queueMicrotask(renderPreview));
  byId('pilotLogout').onclick = () => signOut(auth).catch(showError);
  byId('dossierLogout').onclick = byId('pilotLogout').onclick;
}

function readDraft() {
  const {closesAt, ...values} = Object.fromEntries(new FormData(publishForm));
  const deadline = closesAt ? new Date(closesAt) : null;
  return {
    ...values, open: Boolean(values.open), featured: Boolean(values.featured),
    capacity: values.open ? Number(values.capacity) : 0, registrations: {},
    closesAt: deadline && Number.isFinite(deadline.getTime()) ? Timestamp.fromDate(deadline) : null
  };
}

byId('publish').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const contract = readDraft();
  if (contract.type === 'Compulsório' && (!contract.assignedTeam || contract.audience === 'solo')) {
    publishStatus.textContent = 'Escolha a equipe designada para o contrato compulsório.';
    return;
  }
  if (contract.closesAt && contract.closesAt.toMillis() <= Date.now()) {
    publishStatus.textContent = 'Escolha um horário futuro para o encerramento.';
    return;
  }
  if (contract.logo && !/^https:\/\//i.test(contract.logo)) {
    publishStatus.textContent = 'Use um link HTTPS para o logo da contratante.';
    return;
  }
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await addDoc(collection(db, 'contracts'), contract);
    form.reset();
    publishStatus.textContent = 'Contrato publicado.';
  } catch {
    publishStatus.textContent = 'Não foi possível publicar o contrato.';
  }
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

byId('publishDispatch').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  if (button.disabled) return;

  const values = Object.fromEntries(new FormData(form));
  const title = values.title.trim();
  const body = values.body.trim();
  const feedback = byId('dispatchPublishStatus');
  if (!title || !body) {
    feedback.textContent = 'Preencha o título e a mensagem.';
    return;
  }

  button.disabled = true;
  feedback.textContent = 'Publicando…';
  try {
    await addDoc(collection(db, 'dispatches'), {
      kind: values.kind,
      title,
      body,
      channel: values.channel.trim(),
      inUniverseDate: values.inUniverseDate.trim(),
      publishedAt: serverTimestamp()
    });
    form.reset();
    feedback.textContent = 'Transmissão publicada no mural dos jogadores.';
  } catch {
    feedback.textContent = 'A transmissão não foi publicada. Confira sua sessão e tente novamente.';
  } finally {
    button.disabled = false;
  }
};
