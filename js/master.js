import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { addDoc, collection, deleteDoc, doc, getDoc, getFirestore, onSnapshot, runTransaction, serverTimestamp, Timestamp, updateDoc } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

import { pagedRecords } from './record-list.js?v=1';

const app = initializeApp(firebaseConfig, 'meridian-master');
const db = getFirestore(app);
const auth = getAuth(app);
const byId = id => document.getElementById(id);
const status = byId('status');
let subscriptions = [];
const publishForm = byId('publish');
const publishSteps = [...publishForm.querySelectorAll('[data-publish-section]')];
const publishTabs = [...publishForm.querySelectorAll('[data-publish-step]')];
let publishStep = 0;

function showPublishStep(step) {
  publishStep = step;
  publishSteps.forEach((section, index) => { section.hidden = index !== step; });
  for (const [index, tab] of publishTabs.entries()) {
    if (index === step) tab.setAttribute('aria-current', 'step');
    else tab.removeAttribute('aria-current');
  }
  byId('publishBack').hidden = step === 0;
  byId('publishNext').hidden = step === publishSteps.length - 1;
  byId('publishButton').hidden = step !== publishSteps.length - 1;
}

function revealInvalidField(controls) {
  const invalid = [...controls].find(control => control.willValidate && !control.validity.valid);
  if (!invalid) return false;
  showPublishStep(publishSteps.indexOf(invalid.closest('[data-publish-section]')));
  invalid.reportValidity();
  return true;
}

for (const [index, tab] of publishTabs.entries()) tab.onclick = () => showPublishStep(index);
byId('publishBack').onclick = () => { showPublishStep(publishStep - 1); publishTabs[publishStep].focus(); };
byId('publishNext').onclick = () => {
  if (revealInvalidField(publishSteps[publishStep].elements)) return;
  showPublishStep(publishStep + 1);
  publishTabs[publishStep].focus();
};
const publishStatus = byId('publishStatus');
let teams = [];
let pilots = [];
let contracts = [];
let editingContract;
let editingDispatch;
let editingNpc;

function selectOptions(select, options) {
  const selected = select.value;
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (options.some(([value]) => selected === value)) select.value = selected;
}

function renderRegistry() {
  const options = teams.map(team => [team.id, team.name]);
  selectOptions(byId('editNpcTeam'), [['', 'Independente'], ...options]);
  selectOptions(byId('assignedTeam'), [['', 'Nenhuma'], ...options]);
  selectOptions(byId('npcTeam'), [['', 'Independente'], ...options]);
  const roster = byId('npcRoster');
  roster.replaceChildren();
  for (const team of teams) {
    const group = rosterGroup(team.name, npcControl('teams', team, false));
    if (team.npc) group.row.firstElementChild.append(recordActions('teams', team, () => openNpcEditor('teams', team)));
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
  renderAssignmentOptions();
}

function assignmentAvailable(contract, target, solo, id) {
  if (!contract || !target || target.archived || (solo && target.teamId)) return false;
  const registrations = contract.registrations ?? {};
  const audience = contract.audience ?? 'teams';
  const key = (solo ? 'pilot:' : 'team:') + id;
  if (contract.acceptedBy || contract.financeWinner || contract.closesAt?.toMillis() <= Date.now()) return false;
  if (Object.hasOwn(registrations, key) || (audience !== 'both' && audience !== (solo ? 'solo' : 'teams'))) return false;
  if (contract.assignedTeam && (solo || contract.assignedTeam !== id)) return false;
  if (contract.type === 'Compulsório' && (solo || contract.assignedTeam !== id)) return false;
  const count = Object.keys(registrations).length;
  return contract.open ? !contract.capacity || count < contract.capacity : count === 0;
}

function renderAssignmentOptions() {
  const contract = contracts.find(record => record.id === byId('npcContract').value);
  const options = [
    ...teams.filter(team => assignmentAvailable(contract, team, false, team.id))
      .map(team => ['team:' + team.id, 'Equipe · ' + team.name]),
    ...pilots.filter(pilot => assignmentAvailable(contract, pilot, true, pilot.id))
      .map(pilot => ['pilot:' + pilot.id, 'Independente · ' + pilot.callsign])
  ];
  const select = byId('npcParticipant');
  selectOptions(select, [['', contract ? (options.length ? 'Selecione' : 'Nenhum participante elegível') : 'Escolha um contrato'], ...options]);
  select.disabled = !options.length;
  byId('assign').querySelector('button').disabled = !options.length;
}

byId('npcContract').onchange = renderAssignmentOptions;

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
  if (pilot.npc || inherited) row.append(recordActions('pilots', pilot, () => openNpcEditor('pilots', pilot)));
  return row;
}

function recordActions(path, record, edit) {
  const actions = document.createElement('div');
  actions.className = 'record-actions';
  const editButton = newButton('Editar', edit);
  const remove = newButton('Apagar', async () => {
    const label = record.title ?? record.name ?? record.callsign;
    const isNpcRecord = path === 'teams' || path === 'pilots';
    const explanation = path === 'teams' ? ' Os integrantes e o histórico serão preservados.' : '';
    if (!confirm('Apagar “' + label + '”?' + explanation)) return;
    remove.disabled = true;
    const reference = doc(db, path, record.id);
    try {
      if (isNpcRecord) await updateDoc(reference, {archived: true});
      else await deleteDoc(reference);
      if (path === 'contracts' && editingContract === record.id) resetContractEditor();
      if (path === 'dispatches' && editingDispatch === record.id) resetDispatchEditor();
      if (path === 'contracts' || path === 'dispatches') {
        const feedback = path === 'contracts' ? publishStatus : byId('dispatchPublishStatus');
        feedback.textContent = 'Registro apagado.';
      } else status.textContent = 'Registro removido do diretório.';
    } catch (error) {
      showError(error);
    } finally {
      remove.disabled = false;
    }
  });
  actions.append(editButton, remove);
  return actions;
}

function newButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = label;
  button.onclick = action;
  return button;
}

const publishedContracts = pagedRecords(byId('masterContractsList'), {
  label: 'Buscar contratos por título, contratante ou modalidade',
  listClass: 'master-records',
  searchText: record => [record.title, record.issuer, record.type].filter(Boolean).join(' '),
  renderRow(record) {
    const row = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = record.title;
    row.append(title, recordActions('contracts', record, () => editContract(record)));
    return row;
  }
});

function renderEditableRecords(container, path, records, onEdit) {
  container.replaceChildren(...records.map(record => {
    const row = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = record.title;
    row.append(title, recordActions(path, record, () => onEdit(record)));
    return row;
  }));
  if (!records.length) container.textContent = 'Nenhum registro publicado.';
}

function fillForm(form, record) {
  for (const field of form.elements) {
    if (!field.name) continue;
    const value = record[field.name];
    if (field.type === 'checkbox') field.checked = Boolean(value);
    else if (field.type === 'datetime-local') {
      const date = value?.toDate();
      field.value = date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
    } else if (value != null) field.value = value;
  }
}

function editContract(record) {
  publishForm.reset();
  editingContract = record.id;
  fillForm(publishForm, record);
  byId('publishHeading').textContent = 'Editar contrato';
  byId('publishButton').textContent = 'Salvar alterações';
  byId('cancelContractEdit').hidden = false;
  publishStatus.textContent = '';
  publishForm.dispatchEvent(new Event('input'));
  showPublishStep(0);
  publishForm.elements.title.focus();
}

function resetContractEditor() {
  editingContract = undefined;
  showPublishStep(0);
  publishForm.reset();
  byId('publishHeading').textContent = 'Publicar contrato';
  byId('publishButton').textContent = 'Publicar contrato';
  byId('cancelContractEdit').hidden = true;
  publishStatus.textContent = '';
}

const dispatchForm = byId('publishDispatch');

function editDispatch(record) {
  dispatchForm.reset();
  editingDispatch = record.id;
  fillForm(dispatchForm, record);
  byId('dispatchHeading').textContent = 'Editar transmissão';
  byId('dispatchButton').textContent = 'Salvar alterações';
  byId('cancelDispatchEdit').hidden = false;
  byId('dispatchPublishStatus').textContent = '';
  dispatchForm.elements.title.focus();
}

function resetDispatchEditor() {
  editingDispatch = undefined;
  dispatchForm.reset();
  byId('dispatchHeading').textContent = 'Publicar transmissão';
  byId('dispatchButton').textContent = 'Publicar para os jogadores';
  byId('cancelDispatchEdit').hidden = true;
  byId('dispatchPublishStatus').textContent = '';
}

byId('cancelContractEdit').onclick = resetContractEditor;
byId('cancelDispatchEdit').onclick = resetDispatchEditor;

const npcEditor = byId('recordEditor');
const npcForm = byId('editNpcRecord');
byId('cancelNpcEdit').onclick = () => npcEditor.close();

function openNpcEditor(path, record) {
  editingNpc = {path, record};
  const team = path === 'teams';
  npcForm.reset();
  npcForm.elements.teamName.closest('label').hidden = !team;
  npcForm.elements.teamName.required = team;
  npcForm.elements.teamName.value = team ? record.name : '';
  byId('npcFields').hidden = team;
  npcForm.elements.callsign.required = !team;
  if (!team) fillForm(npcForm, record);
  byId('recordTitle').textContent = team ? 'Editar equipe NPC' : 'Editar piloto NPC';
  byId('recordStatus').textContent = '';
  npcEditor.showModal();
}

npcForm.onsubmit = async event => {
  event.preventDefault();
  const {path, record} = editingNpc;
  const data = Object.fromEntries(new FormData(npcForm));
  const reference = doc(db, path, record.id);
  const button = npcForm.querySelector('button');
  const feedback = byId('recordStatus');
  button.disabled = true;
  feedback.textContent = '';
  try {
    if (path === 'teams') {
      const name = data.teamName.trim().replace(/\s+/g, ' ');
      const key = name.toLowerCase();
      if (!/^[a-z0-9à-öø-ÿ][a-z0-9à-öø-ÿ _.-]{1,47}$/.test(key)) throw new Error('invalid-name');
      await runTransaction(db, async tx => {
        const current = await tx.get(reference);
        const reserved = doc(db, 'teamNames', key);
        const reservation = await tx.get(reserved);
        const canonical = await tx.get(doc(db, 'teams', key));
        if (!current.exists() || current.data().archived) throw new Error('unavailable');
        if ((reservation.exists() && reservation.data().teamId !== record.id)
          || (canonical.exists() && canonical.id !== record.id)) throw new Error('duplicate-team');
        tx.set(reserved, {teamId: record.id});
        tx.update(reference, {name});
      });
    } else {
      const callsign = data.callsign.trim();
      const key = callsignKey(callsign);
      if (!key) throw new Error('invalid-name');
      const fields = {
        callsign, realName: data.realName.trim(), mechName: data.mechName.trim(), teamId: data.teamId,
        licenseLevel: data.licenseLevel === '' ? null : Number(data.licenseLevel)
      };
      await runTransaction(db, async tx => {
        const current = await tx.get(reference);
        if (!current.exists() || current.data().archived) throw new Error('unavailable');
        const oldKey = callsignKey(current.data().callsign);
        const nextRef = doc(db, 'pilotAliases', key);
        const next = await tx.get(nextRef);
        const oldRef = oldKey && oldKey !== key ? doc(db, 'pilotAliases', oldKey) : null;
        const old = oldRef ? await tx.get(oldRef) : null;
        if (next.exists() && next.data().pilotId !== record.id) throw new Error('duplicate-callsign');
        tx.update(reference, fields);
        if (!next.exists()) tx.set(nextRef, {pilotId: record.id});
        if (old?.data()?.pilotId === record.id) tx.delete(oldRef);
      });
    }
    npcEditor.close();
    status.textContent = 'Registro atualizado.';
  } catch (error) {
    const messages = {
      'duplicate-callsign': 'Este codinome já está registrado.',
      'duplicate-team': 'Já existe uma equipe com esse nome.',
      'invalid-name': 'Informe um nome ou codinome válido.'
    };
    feedback.textContent = messages[error.message] ?? 'Não foi possível salvar o registro.';
  } finally {
    button.disabled = false;
  }
};

function callsignKey(name) {
  return name && !name.includes('/') && !/^(__.*__|\.{1,2})$/.test(name) ? name.toLowerCase() : '';
}

let indexVersion = '';
let indexQueue = Promise.resolve();

function synchronizePilotLogins() {
  const groups = new Map();
  for (const pilot of pilots) {
    const key = callsignKey(pilot.callsign?.trim());
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pilot);
  }
  const available = pilots.filter(pilot => !pilot.npc && !teams.some(team => team.id === pilot.teamId && team.npc));
  const version = JSON.stringify([...available.map(pilot => [pilot.id, pilot.callsign]), ...[...groups].map(([key, records]) => [key, records.length])]);
  if (version === indexVersion) return;
  indexVersion = version;
  indexQueue = indexQueue.then(async () => {
    if (indexVersion !== version || !auth.currentUser) return;
    const conflicts = [];
    for (const profile of available) {
      const key = callsignKey(profile.callsign?.trim());
      if (!key || groups.get(key)?.length !== 1) {
        conflicts.push(profile.callsign);
        continue;
      }
      const ref = doc(db, 'pilotAliases', key);
      const conflict = await runTransaction(db, async tx => {
        const alias = await tx.get(ref);
        if (alias.exists()) return alias.data().pilotId !== profile.id;
        tx.set(ref, {pilotId: profile.id});
        return false;
      });
      if (conflict) conflicts.push(profile.callsign);
    }
    if (indexVersion === version) byId('indexStatus').textContent = conflicts.length
      ? 'Codinomes com conflito de cadastro · ' + conflicts.join(', ') : '';
  }).catch(() => {
    if (indexVersion !== version) return;
    indexVersion = '';
    byId('indexStatus').textContent = 'Não foi possível sincronizar os logins. Reabra o painel para tentar novamente.';
  });
}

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
  const options = {includeMetadataChanges: path === 'dispatches'};
  return onSnapshot(collection(db, path), options, snapshot => {
    callback(snapshot.docs.map(entry => ({...entry.data(), id: entry.id})), snapshot.metadata.fromCache);
  }, showError);
}

export function mountMaster(terminal) {
  onAuthStateChanged(auth, async user => {
    for (const stop of subscriptions) stop();
    subscriptions = [];
    terminal.hide();
    indexVersion = '';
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
      terminal.show(db);
      renderPreview();
      let teamsLoaded = false;
      let pilotsLoaded = false;
      const updateRegistry = () => {
        renderRegistry();
        terminal.teams(teams, pilots);
        if (teamsLoaded && pilotsLoaded) synchronizePilotLogins();
      };
      subscriptions = [
        watch('teams', records => { teams = records.filter(team => !team.archived); teamsLoaded = true; updateRegistry(); }),
        watch('pilots', records => { pilots = records.filter(pilot => !pilot.archived); pilotsLoaded = true; updateRegistry(); }),
        watch('contracts', records => {
          contracts = records;
          terminal.contracts(records);
          publishedContracts.update(records);
          selectOptions(byId('npcContract'), [['', 'Selecione'], ...contracts.map(contract => [contract.id, contract.title])]);
          renderAssignmentOptions();
        }),
        watch('dispatches', (records, fromCache) => {
          terminal.dispatches(records, fromCache);
          renderEditableRecords(byId('masterBulletins'), 'dispatches', records, editDispatch);
        })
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
  const button = byId('publishButton');
  if (button.disabled || revealInvalidField(publishForm.elements)) return;
  if (publishStep !== publishSteps.length - 1) {
    showPublishStep(publishSteps.length - 1);
    publishTabs[publishStep].focus();
    return;
  }
  const contract = readDraft();
  if (contract.type === 'Compulsório' && contract.audience === 'solo') {
    showPublishStep(1);
    publishStatus.textContent = 'Contratos compulsórios são destinados a equipes. Você pode deixar a equipe como Nenhuma.';
    return;
  }
  if (!editingContract && contract.closesAt && contract.closesAt.toMillis() <= Date.now()) {
    showPublishStep(1);
    publishStatus.textContent = 'Escolha um horário futuro para o encerramento.';
    return;
  }
  if (contract.logo && !/^https:\/\//i.test(contract.logo)) {
    showPublishStep(0);
    publishStatus.textContent = 'Use um link HTTPS para o logo da contratante.';
    return;
  }
  button.disabled = true;
  try {
    if (editingContract) {
      const {registrations, ...fields} = contract;
      const ref = doc(db, 'contracts', editingContract);
      await runTransaction(db, async tx => {
        const current = await tx.get(ref);
        if (!current.exists()) throw new Error('unavailable');
        const data = current.data();
        const count = Object.keys(data.registrations ?? {}).length;
        if ((count > 1 && !fields.open) || (fields.open && fields.capacity > 0 && fields.capacity < count)) {
          throw new Error('existing-registrations');
        }
        if (data.acceptedBy && !Object.hasOwn(data, 'open')) {
          const {open, ...legacyFields} = fields;
          if (open) throw new Error('legacy-acceptance');
          tx.update(ref, legacyFields);
        } else tx.update(ref, fields);
      });
      resetContractEditor();
      publishStatus.textContent = 'Contrato atualizado.';
    } else {
      await addDoc(collection(db, 'contracts'), contract);
      resetContractEditor();
      publishStatus.textContent = 'Contrato publicado.';
    }
  } catch (error) {
    const messages = {
      'existing-registrations': 'O tipo ou limite escolhido é incompatível com o número atual de inscritos.',
      'legacy-acceptance': 'Um contrato antigo já aceito precisa continuar exclusivo.'
    };
    publishStatus.textContent = messages[error.message] ?? 'Não foi possível salvar o contrato.';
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
  if (!contractId || !/^(pilot|team):.+$/.test(participant ?? '')) return;
  const solo = participant.startsWith('pilot:');
  const id = participant.slice(participant.indexOf(':') + 1);
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'contracts', contractId);
      const contract = (await tx.get(ref)).data();
      const target = (await tx.get(doc(db, solo ? 'pilots' : 'teams', id))).data();
      if (!assignmentAvailable(contract, target, solo, id)) throw new Error('unavailable');
      const name = solo ? target.callsign : target.name;
      if (!Object.hasOwn(contract, 'open')) {
        tx.update(ref, {
          acceptedBy: name, acceptedTeam: solo ? '' : id, ...(solo ? {acceptedPilot: id} : {}),
          acceptedAt: serverTimestamp(), assignedBy: auth.currentUser.uid
        });
        return;
      }
      tx.update(ref, {registrations: {...contract.registrations, [participant]: {
        name, callsign: solo ? name : '', at: serverTimestamp(), assignedBy: auth.currentUser.uid
      }}});
    });
    status.textContent = 'Aceite registrado.';
  } catch (error) {
    showError(error);
  } finally {
    renderAssignmentOptions();
  }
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
    const fields = {kind: values.kind, title, body, channel: values.channel.trim(), inUniverseDate: values.inUniverseDate.trim()};
    if (editingDispatch) {
      await updateDoc(doc(db, 'dispatches', editingDispatch), fields);
      resetDispatchEditor();
      feedback.textContent = 'Transmissão atualizada.';
    } else {
      await addDoc(collection(db, 'dispatches'), {...fields, publishedAt: serverTimestamp()});
      resetDispatchEditor();
      feedback.textContent = 'Transmissão publicada no mural dos jogadores.';
    }
  } catch {
    feedback.textContent = 'A transmissão não foi publicada. Confira sua sessão e tente novamente.';
  } finally {
    button.disabled = false;
  }
};
