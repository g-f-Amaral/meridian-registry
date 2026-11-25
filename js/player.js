import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  collection, doc, getDoc, getFirestore, onSnapshot, query, runTransaction,
  serverTimestamp, updateDoc, where, writeBatch
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const byId = id => document.getElementById(id);
const accessStatus = byId('accessStatus');
const enroll = byId('enroll');
const dialog = byId('contractDialog');
const confirmation = byId('confirmation');
const acceptButton = byId('confirmAccept');
let db;
let auth;
let identity;
let accessMode;
const profileForm = byId('pilotProfile');
let invitedTeam;
const inviteCode = new URLSearchParams(location.search).get('convite')?.trim();
let activeContract;
let contracts = new Map();
let subscriptions = [];

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function reportError() {
  byId('terminalStatus').textContent = 'Falha na comunicação com o registro Meridian.';
}

function isMandatory(contract) {
  return contract.type === 'Compulsório';
}

function canAccept(contract) {
  return !contract.acceptedBy && (contract.assignedTeam
    ? contract.assignedTeam === identity.teamId
    : !isMandatory(contract));
}

function status(contract) {
  if (contract.acceptedBy) return isMandatory(contract) ? 'Ciência confirmada' : 'Aceito';
  if (isMandatory(contract)) return 'Designado';
  return canAccept(contract) ? 'Disponível' : 'Atribuído a outra equipe';
}

function details(entries) {
  const list = element('dl');
  for (const [label, value, className] of entries) {
    if (!value) continue;
    const entry = element('div', '', className);
    entry.append(element('dt', label), element('dd', value));
    list.append(entry);
  }
  return list;
}

function renderContracts() {
  const items = [...contracts.values()];
  const open = items.filter(contract => canAccept(contract) && !isMandatory(contract));
  const featured = open.find(contract => contract.featured) ?? open[0];
  const ordered = featured ? [featured, ...items.filter(contract => contract !== featured)] : items;
  byId('openCount').textContent = String(open.length).padStart(2, '0');
  byId('openLabel').textContent = open.length === 1 ? 'Contrato disponível' : 'Contratos disponíveis';
  byId('missionStatus').textContent = items.length ? '' : 'Nenhum contrato publicado neste setor.';
  byId('contracts').replaceChildren(...ordered.map(contract => {
    const card = element('article', '', contract === featured ? 'contract-summary featured' : 'contract-summary');
    card.dataset.type = contract.type;
    const intro = element('div');
    intro.append(element('p', contract.issuer, 'issuer'), element('h2', contract.title),
      element('span', contract.type + ' · ' + status(contract), 'chip'));
    const side = element('div', '', 'summary-side');
    const button = element('button', 'Ver contrato ↗', 'secondary');
    button.dataset.contractId = contract.id;
    button.onclick = () => {
      activeContract = contract.id;
      renderDossier();
      byId('dossier').scrollTop = 0;
      dialog.showModal();
    };
    side.append(details([['Recompensa', contract.reward], ['Local', contract.location], ['Prazo', contract.deadline]]), button);
    card.append(intro, side);
    return card;
  }));
}

function publicImage(source, alt) {
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:') return null;
    const image = element('img', '', 'reference');
    image.src = url.href;
    image.alt = alt;
    image.onerror = () => image.remove();
    return image;
  } catch {
    return null;
  }
}

function renderDossier() {
  const contract = contracts.get(activeContract);
  if (!contract) {
    if (dialog.open) dialog.close();
    return;
  }

  const card = element('article', '', 'contract-paper');
  const title = element('h2', contract.title);
  title.id = 'dossierTitle';
  card.append(element('p', 'Dossiê de operação', 'section-label'), title);
  if (contract.location) card.append(element('p', contract.location, 'dossier-location'));
  card.append(element('span', contract.type + ' · ' + status(contract), 'chip'));

  const columns = element('div', '', 'dossier-grid');
  const copy = element('div', '', 'contract-copy');
  if (contract.situation || contract.situationTitle) {
    const section = element('section', '', 'dossier-situation');
    section.append(element('h3', 'Situação', 'section-label'));
    if (contract.situationTitle) section.append(element('strong', contract.situationTitle, 'situation-title'));
    section.append(element('p', contract.situation));
    copy.append(section);
  }
  const objectives = element('section');
  const objectiveList = element('ol', '', 'brief');
  for (const line of (contract.brief ?? '').split(/\r?\n/)) {
    if (line.trim()) objectiveList.append(element('li', line.trim()));
  }
  objectives.append(element('h3', 'Objetivos da operação', 'section-label'), objectiveList);
  copy.append(objectives);
  if (contract.terms) {
    const terms = element('section', '', 'contract-terms');
    terms.append(element('h3', 'Condições', 'section-label'), element('p', contract.terms));
    copy.append(terms);
  }
  const image = publicImage(contract.image, contract.imageAlt || 'Imagem de referência do contrato');
  if (image) copy.append(image);

  const sidebar = element('aside', '', 'contract-overview');
  sidebar.append(details([
    ['Remuneração total', contract.reward, 'contract-reward'], ['Contratante', contract.issuer],
    ['Ameaça', contract.threat, 'contract-threat'], ['Efetivo sugerido', contract.crew],
    ['Janela de partida', contract.deadline], ['Origem da obrigação', contract.authority]
  ]));
  if (canAccept(contract)) {
    const action = element('div', '', 'dossier-action');
    const button = element('button', isMandatory(contract) ? 'Confirmar ciência' : 'Aceitar contrato');
    button.onclick = () => {
      byId('acceptMessage').textContent = isMandatory(contract)
        ? identity.callsign + ', confirmar ciência em nome da equipe?'
        : identity.callsign + ', aceitar em nome da equipe?';
      confirmation.hidden = false;
      acceptButton.focus();
    };
    action.append(button);
    sidebar.append(action);
  }
  if (contract.acceptedBy) {
    const receipt = status(contract) + ' · ' + contract.acceptedBy;
    const ownTeam = contract.acceptedTeam === identity.teamId;
    sidebar.append(element('p', ownTeam ? receipt + ' / ' + byId('teamName').textContent : receipt, 'dossier-receipt'));
    confirmation.hidden = true;
  }
  columns.append(copy, sidebar);
  card.append(columns);
  byId('dossier').replaceChildren(card);
}

byId('closeDossier').onclick = () => dialog.close();
byId('cancelAccept').onclick = () => {
  confirmation.hidden = true;
  byId('acceptStatus').textContent = '';
  byId('dossier').querySelector('.dossier-action button')?.focus();
};
dialog.addEventListener('close', () => {
  const previous = activeContract;
  activeContract = undefined;
  confirmation.hidden = true;
  byId('acceptStatus').textContent = '';
  [...byId('contracts').querySelectorAll('button')]
    .find(button => button.dataset.contractId === previous)?.focus({ preventScroll: true });
});

byId('acceptForm').onsubmit = async event => {
  event.preventDefault();
  if (acceptButton.disabled || !activeContract) return;
  const id = activeContract;
  const reference = doc(db, 'contracts', id);
  acceptButton.disabled = true;
  try {
    await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists() || !canAccept(snapshot.data())) throw new Error('unavailable');
      transaction.update(reference, {
        acceptedBy: identity.callsign,
        acceptedTeam: identity.teamId,
        acceptedAt: serverTimestamp()
      });
    });
  } catch (error) {
    if (activeContract === id) byId('acceptStatus').textContent = error.message === 'unavailable'
      ? 'A oferta já foi atribuída.'
      : 'O registro não confirmou a operação. Tente novamente.';
  } finally {
    acceptButton.disabled = false;
  }
};

for (const button of document.querySelectorAll('[data-panel]')) {
  button.onclick = () => {
    for (const item of document.querySelectorAll('[data-panel]')) {
      byId(item.dataset.panel).hidden = item !== button;
      if (item === button) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  };
}

async function openTerminal(profile) {
  identity = profile;
  const teamRef = doc(db, 'teams', identity.teamId);
  const team = await getDoc(teamRef);
  if (!team.exists()) throw new Error('missing-team');
  byId('pilotName').textContent = identity.callsign;
  byId('teamName').textContent = team.data().name;
  byId('rosterTitle').textContent = team.data().name;
  byId('makeInvite').hidden = team.data().owner !== auth.currentUser.uid;
  byId('teamInvite').hidden = byId('makeInvite').hidden;
  profileForm.elements.realName.value = profile.realName ?? '';
  profileForm.elements.licenseLevel.value = profile.licenseLevel ?? '';
  profileForm.elements.mechName.value = profile.mechName ?? '';
  byId('access').hidden = true;
  byId('playerTerminal').hidden = false;
  byId('missionStatus').textContent = 'Consultando o registro Meridian…';
  for (const stop of subscriptions) stop();
  subscriptions = [
    onSnapshot(collection(db, 'contracts'), snapshot => {
      contracts = new Map(snapshot.docs.map(entry => [entry.id, { ...entry.data(), id: entry.id }]));
      renderContracts();
      if (dialog.open) renderDossier();
    }, reportError),
    onSnapshot(query(collection(db, 'pilots'), where('teamId', '==', identity.teamId)), snapshot => {
      byId('roster').replaceChildren(...snapshot.docs.map(entry => {
        const pilot = entry.data();
        const row = element('li');
        const own = entry.id === auth.currentUser.uid;
        const name = element('div');
        name.append(element('strong', pilot.callsign));
        if (pilot.realName) name.append(element('small', pilot.realName));
        row.append(name, element('span', Number.isInteger(pilot.licenseLevel) ? 'LL ' + pilot.licenseLevel : 'LL —'),
          element('span', pilot.mechName || 'Mecha —'), element('span', own ? 'Você' : 'Piloto', 'roster-role'));
        return row;
      }));
    }, reportError),
    onSnapshot(collection(db, 'dispatches'), snapshot => {
      const items = snapshot.docs.map(entry => entry.data());
      items.sort((a, b) => (b.publishedAt?.seconds ?? 0) - (a.publishedAt?.seconds ?? 0));
      byId('bulletins').replaceChildren(...items.map(message => {
        const card = element('article', '', 'transmission');
        if (message.channel) card.append(element('p', message.channel, 'section-label'));
        card.append(element('h2', message.title), element('p', message.body));
        if (message.inUniverseDate) card.append(element('p', message.inUniverseDate, 'section-label'));
        return card;
      }));
      if (!items.length) byId('bulletins').textContent = 'Nenhuma transmissão no canal da Omninet.';
    }, reportError)
  ];
}

function showAccess(mode, message = '') {
  accessMode = mode;
  const registering = mode === 'register';
  const titles = {register: 'Registrar equipe', login: 'Identifique-se', invite: 'Você foi convocado'};
  byId('accessTitle').textContent = titles[mode] ?? 'Terminal Meridian';
  byId('accessActions').hidden = Boolean(mode);
  enroll.hidden = !mode;
  byId('teamField').hidden = !registering;
  enroll.elements.team.disabled = !registering;
  enroll.elements.team.required = registering;
  byId('enrollSubmit').textContent = registering ? 'Criar equipe' : 'Entrar';
  byId('passwordAnimation').hidden = true;
  accessStatus.textContent = message;
  if (mode) (registering ? enroll.elements.team : enroll.elements.callsign).focus();
}

byId('registerTeam').onclick = () => showAccess('register', 'Escolha o nome da equipe e o seu codinome.');
byId('loginPilot').onclick = () => showAccess('login', 'Informe o codinome registrado neste navegador.');
byId('backToAccess').onclick = () => showAccess(invitedTeam ? 'invite' : undefined,
  invitedTeam ? 'Convite para ' + invitedTeam + '.' : '');

async function animateAccess() {
  const animation = byId('passwordAnimation');
  const output = animation.querySelector('output');
  animation.hidden = false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    output.textContent = '••••••••';
    return;
  }
  for (let count = 1; count <= 8; count++) {
    output.textContent = '•'.repeat(count);
    await new Promise(resolve => setTimeout(resolve, 55));
  }
}

profileForm.onsubmit = async event => {
  event.preventDefault();
  const values = new FormData(profileForm);
  const rawLevel = values.get('licenseLevel');
  const button = profileForm.querySelector('button');
  const status = byId('profileStatus');
  button.disabled = true;
  try {
    await updateDoc(doc(db, 'pilots', auth.currentUser.uid), {
      realName: values.get('realName').trim(),
      mechName: values.get('mechName').trim(),
      licenseLevel: rawLevel === '' ? null : Number(rawLevel)
    });
    status.textContent = 'Ficha atualizada.';
  } catch {
    status.textContent = 'Não foi possível salvar a ficha. Tente novamente.';
  } finally {
    button.disabled = false;
  }
};

byId('makeInvite').onclick = async event => {
  const button = event.currentTarget;
  const status = byId('inviteStatus');
  button.disabled = true;
  try {
    const code = crypto.randomUUID();
    const batch = writeBatch(db);
    batch.set(doc(db, 'invites', code), {teamId: identity.teamId, active: true});
    await batch.commit();
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('convite', code);
    const input = byId('inviteLink');
    input.value = url.href;
    byId('inviteLinkLabel').hidden = false;
    input.focus();
    input.select();
    try {
      await navigator.clipboard.writeText(url.href);
      status.textContent = 'Link copiado. Envie aos pilotos da sua equipe.';
    } catch {
      status.textContent = 'Copie o link acima e envie aos pilotos da sua equipe.';
    }
  } catch {
    status.textContent = 'Não foi possível gerar o convite. Tente novamente.';
  } finally {
    button.disabled = false;
  }
};

enroll.onsubmit = async event => {
  event.preventDefault();
  const data = new FormData(enroll);
  const callsign = data.get('callsign').trim();
  const registering = accessMode === 'register';
  const code = inviteCode;
  const name = data.get('team')?.trim().replace(/\s+/g, ' ');
  const teamKey = name?.toLowerCase();
  if (!callsign) {
    accessStatus.textContent = 'Informe seu codinome.';
    return;
  }
  if (registering && !/^[a-z0-9à-öø-ÿ][a-z0-9à-öø-ÿ _.-]{1,47}$/.test(teamKey ?? '')) {
    accessStatus.textContent = 'Use 2 a 48 caracteres no nome da equipe. Letras, números, espaços, ponto, hífen e sublinhado são aceitos.';
    return;
  }
  const button = enroll.querySelector('button');
  button.disabled = true;
  byId('backToAccess').disabled = true;
  try {
    const uid = auth.currentUser.uid;
    const profileRef = doc(db, 'pilots', uid);
    const existing = await getDoc(profileRef);
    if (existing.exists()) {
      const profile = existing.data();
      if (callsign.toLowerCase() !== profile.callsign.toLowerCase()) {
        accessStatus.textContent = 'Este codinome não corresponde ao piloto registrado neste navegador.';
        return;
      }
      await animateAccess();
      await openTerminal(profile);
      return;
    }
    if (accessMode === 'login') {
      accessStatus.textContent = 'Nenhum piloto registrado neste navegador. Registre uma equipe ou abra o convite da sua equipe.';
      return;
    }
    if (registering) {
      const teamRef = doc(db, 'teams', teamKey);
      try {
        await runTransaction(db, async transaction => {
          const team = await transaction.get(teamRef);
          if (team.exists()) throw new Error('duplicate-team');
          transaction.set(teamRef, {name, owner: uid});
          transaction.set(profileRef, {teamId: teamKey, callsign});
        });
      } catch (error) {
        accessStatus.textContent = error.message === 'duplicate-team'
          ? 'Já existe uma equipe com esse nome.'
          : 'O terminal não conseguiu registrar a equipe. Tente novamente.';
        return;
      }
      await animateAccess();
      await openTerminal({callsign, teamId: teamKey});
      return;
    }
    const invite = await getDoc(doc(db, 'invites', code));
    const teamId = invite.data()?.teamId;
    if (typeof teamId !== 'string' || !teamId) throw new Error('invite');
    const batch = writeBatch(db);
    batch.set(doc(db, 'enrollment', uid), { invite: code });
    batch.set(profileRef, { teamId, callsign });
    await batch.commit();
    await animateAccess();
    await openTerminal({ callsign, teamId });
  } catch {
    accessStatus.textContent = 'O terminal não validou este convite. Confira o código ou tente novamente.';
  } finally {
    button.disabled = false;
    byId('backToAccess').disabled = false;
  }
};

byId('retryAccess').onclick = () => location.reload();
if (!firebaseConfig) {
  accessStatus.textContent = 'Terminal indisponível. O registro Meridian ainda não foi conectado.';
} else {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    onAuthStateChanged(auth, async session => {
      try {
        if (!session) {
          await signInAnonymously(auth);
          return;
        }
        const profile = await getDoc(doc(db, 'pilots', session.uid));
        if (profile.exists()) {
          showAccess(undefined);
          byId('registerTeam').disabled = true;
          enroll.elements.callsign.value = profile.data().callsign;
          return;
        }
        if (!inviteCode) {
          showAccess(undefined);
          return;
        }
        try {
          if (!/^[A-Za-z0-9_-]{16,128}$/.test(inviteCode)) throw new Error('invite');
          const invite = await getDoc(doc(db, 'invites', inviteCode));
          const team = await getDoc(doc(db, 'teams', invite.data().teamId));
          invitedTeam = team.data().name;
          showAccess('invite', 'Convite para ' + invitedTeam + '. Informe seu codinome para entrar.');
          byId('backToAccess').hidden = true;
        } catch {
          showAccess(undefined, 'Convite indisponível. Solicite um novo link à sua equipe.');
        }
      } catch {
        accessStatus.textContent = 'Não foi possível estabelecer a sessão com a Meridian.';
        byId('retryAccess').hidden = false;
      }
    });
  } catch {
    accessStatus.textContent = 'Não foi possível conectar ao registro Meridian.';
    byId('retryAccess').hidden = false;
  }
}
