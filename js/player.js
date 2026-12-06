import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously, signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  collection, doc, getDoc, getFirestore, onSnapshot, query, runTransaction,
  deleteDoc, serverTimestamp, updateDoc, where, writeBatch
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import { pagedRecords } from './record-list.js?v=1';
import { mountFinance } from './finance.js?v=settlement-validation';

const byId = id => document.getElementById(id);
const accessStatus = byId('accessStatus');
const enroll = byId('enroll');
const dialog = byId('contractDialog');
const confirmation = byId('confirmation');
const acceptButton = byId('confirmAccept');
let db;
let auth;
let identity;
const masterMode = new URLSearchParams(location.search).get('modo') === 'mestre';
let accessMode;
let changingPilotAccount = false;
let rememberedCallsign = '';
const profileForm = byId('pilotProfile');
let invitedTeam;
const inviteCode = new URLSearchParams(location.search).get('convite')?.trim();
let activeContract;
let withdrawing = false;
let contractTab = 'available';
const expandedTeams = new Set();
let directoryRecords = {teams: [], pilots: []};
let contracts = new Map();
let subscriptions = [];
let finance;
let teamRecord;
let teamPilots = [];

function canRepresent() {
  return Boolean(identity && !masterMode && !identity.npc && !identity.retiredTeam
    && (!identity.teamId || (teamRecord?.leaderId ?? teamRecord?.owner) === identity.id));
}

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

function registrationKey() {
  if (masterMode) return '';
  return identity.teamId ? 'team:' + identity.teamId : 'pilot:' + identity.id;
}

function hasAcceptance(contract) {
  if (masterMode) return Boolean(contract.acceptedBy || Object.keys(contract.registrations ?? {}).length);
  if (!identity) return false;
  if (Object.hasOwn(contract.registrations ?? {}, registrationKey())) return true;
  return Boolean(contract.acceptedBy && (identity.teamId
    ? contract.acceptedTeam === identity.teamId
    : !contract.acceptedTeam && (contract.acceptedPilot ? contract.acceptedPilot === identity.id : contract.acceptedBy === identity.callsign)));
}

function registrationBlocked(contract) {
  const entries = contract.registrations ?? {};
  return contract.closesAt?.toMillis() <= Date.now()
    || Object.hasOwn(entries, registrationKey())
    || (contract.open ? contract.capacity > 0 && Object.keys(entries).length >= contract.capacity : Object.keys(entries).length > 0);
}

function eligibleContract(contract) {
  if (masterMode || !identity) return false;
  if (!Object.hasOwn(contract, 'open') && !identity.teamId) return false;
  const audience = identity.teamId ? 'teams' : 'solo';
  return !contract.archived && !identity.npc && !identity.retiredTeam && !contract.acceptedBy && !contract.financeWinner && !registrationBlocked(contract)
    && (contract.audience === 'both' || (contract.audience ?? 'teams') === audience)
    && (!contract.assignedTeam || contract.assignedTeam === identity.teamId)
    && (!isMandatory(contract) || Boolean(identity.teamId && contract.assignedTeam === identity.teamId));
}

function canAccept(contract) {
  return eligibleContract(contract) && canRepresent();
}

function countdown(contract) {
  const remaining = Math.max(0, Math.ceil((contract.closesAt.toMillis() - Date.now()) / 1000));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor(remaining / 60) % 60;
  const seconds = remaining % 60;
  const time = [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':');
  return {time, expired: remaining === 0};
}

function updateClock(container, contract) {
  const {time, expired} = countdown(contract);
  container.classList.toggle('contract-clock-expired', expired);
  container.querySelector('.contract-clock-label').textContent = expired ? 'Inscrições encerradas' : 'Inscrições encerram em';
  container.querySelector('.contract-clock-value').textContent = time;
}

function clock(contract, preview = false) {
  const container = element('div', '', 'contract-clock');
  container.append(element('span', '', 'contract-clock-label'), element('strong', '', 'contract-clock-value'));
  if (!preview) container.dataset.clock = contract.id;
  updateClock(container, contract);
  return container;
}

function status(contract) {
  if (contract.archived) return 'Arquivado';
  const entries = Object.keys(contract.registrations ?? {});
  if (!masterMode && hasAcceptance(contract)) return isMandatory(contract) ? 'Ciência confirmada' : 'Aceito';
  if (!contract.open && (contract.acceptedBy || entries.length)) return isMandatory(contract) ? 'Ciência confirmada' : 'Aceito';
  if (isMandatory(contract) && !contract.assignedTeam) return 'Aguardando equipe';
  if (contract.closesAt?.toMillis() <= Date.now()) return 'Inscrições encerradas';
  if (contract.open && contract.capacity > 0 && entries.length >= contract.capacity) return 'Vagas esgotadas';
  if (contract.open) return Object.hasOwn(contract.registrations ?? {}, registrationKey()) ? 'Inscrição confirmada' : 'Inscrições abertas';
  if (contract.acceptedBy || entries.length) return isMandatory(contract) ? 'Ciência confirmada' : 'Aceito';
  if (isMandatory(contract)) return 'Designado · aguardando ciência';
  return (masterMode || eligibleContract(contract)) ? 'Disponível' : 'Indisponível para você';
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
  const all = [...contracts.values()];
  const archived = all.filter(contract => contract.archived);
  const items = all.filter(contract => !contract.archived);
  const accepted = items.filter(hasAcceptance);
  const available = items.filter(contract => masterMode
    ? !hasAcceptance(contract)
    : !hasAcceptance(contract) && eligibleContract(contract));
  const visible = contractTab === 'archived' ? archived : contractTab === 'accepted' ? accepted : available;
  const featured = contractTab === 'available' ? available.find(contract => contract.featured) : undefined;
  const ordered = featured ? [featured, ...visible.filter(contract => contract !== featured)] : visible;
  byId('openCount').textContent = String(visible.length).padStart(2, '0');
  byId('openLabel').textContent = contractTab === 'archived' ? (visible.length === 1 ? 'Contrato arquivado' : 'Contratos arquivados') : contractTab === 'accepted'
    ? (visible.length === 1 ? 'Contrato aceito' : 'Contratos aceitos')
    : (visible.length === 1 ? 'Contrato disponível' : 'Contratos disponíveis');
  byId('availableCount').textContent = String(available.length);
  byId('acceptedCount').textContent = String(accepted.length);
  byId('archivedCount').textContent = String(archived.length);
  byId('missionStatus').textContent = visible.length ? '' : (contractTab === 'archived' ? 'Nenhum contrato arquivado.' : contractTab === 'accepted'
    ? 'Nenhum contrato aceito neste setor.'
    : 'Nenhum contrato disponível neste setor.');
  byId('contracts').replaceChildren(...ordered.map(contract => {
    const card = element('article', '', contract === featured ? 'contract-summary featured' : 'contract-summary');
    card.dataset.type = contract.type;
    const intro = element('div');
    const issuer = element('p', contract.issuer, 'issuer');
    addIssuerLogo(issuer, contract.logo);
    const payment = !masterMode && hasAcceptance(contract) ? finance?.contractPaymentLabel(contract.id) : '';
    intro.append(issuer, element('h2', contract.title),
      element('span', contract.type + ' · ' + (payment || status(contract)), 'chip'));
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
    if (contract.closesAt) side.prepend(clock(contract));
    card.append(intro, side);
    return card;
  }));
}

function selectContractTab(tab) {
  contractTab = tab;
  for (const button of document.querySelectorAll('[data-contract-tab]')) {
    button.setAttribute('aria-pressed', String(button.dataset.contractTab === tab));
  }
  renderContracts();
}

for (const button of document.querySelectorAll('[data-contract-tab]')) {
  button.onclick = () => selectContractTab(button.dataset.contractTab);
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

function addIssuerLogo(node, source) {
  const logo = publicImage(source, '');
  if (!logo || !node) return;
  logo.className = 'contract-logo';
  node.classList.add('issuer-with-logo');
  node.prepend(logo);
}

function renderDossier() {
  const contract = contracts.get(activeContract);
  if (!contract) {
    if (dialog.open) dialog.close();
    return;
  }

  byId('dossier').replaceChildren(buildDossier(contract, false));
  const action = byId('dossierPrimary');
  const settlement = !masterMode && hasAcceptance(contract) ? finance?.settlementFor(contract.id) : undefined;
  const withdrawal = !masterMode && identity && !identity.npc && !identity.retiredTeam && !settlement
    && !contract.archived && contract.open && Object.hasOwn(contract.registrations ?? {}, registrationKey());
  const allowed = canRepresent();
  const button = byId('dossierPrimaryButton');
  const note = byId('dossierActionNote');
  action.hidden = !eligibleContract(contract) && !withdrawal;
  button.disabled = !allowed;
  note.textContent = allowed || action.hidden ? '' : (withdrawal
    ? 'Apenas o comandante pode desistir pela equipe.' : 'Apenas o comandante pode aceitar pela equipe.');
  button.textContent = withdrawal ? 'Desistir do contrato' : 'Aceitar contrato';
  button.classList.toggle('secondary', Boolean(withdrawal));
  button.onclick = () => {
    withdrawing = Boolean(withdrawal);
    byId('acceptMessage').textContent = withdrawing
      ? (identity.teamId ? 'Retirar a inscrição da sua equipe?' : 'Retirar sua inscrição deste contrato?')
      : (isMandatory(contract) ? identity.callsign + ', confirmar ciência em nome da equipe?'
        : identity.callsign + (identity.teamId ? ', aceitar em nome da equipe?' : ', aceitar por conta própria?'));
    byId('acceptStatus').textContent = '';
    action.hidden = true;
    confirmation.hidden = false;
    acceptButton.focus();
  };
  if (!allowed) confirmation.hidden = true;
  if (!confirmation.hidden) action.hidden = true;
}

function buildDossier(contract, preview) {
  const card = element('article', '', 'contract-paper');
  const title = element('h2', contract.title || 'Título do contrato');
  if (!preview) title.id = 'dossierTitle';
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
    ['Remuneração total', contract.reward, 'contract-reward'], ['Contratante', contract.issuer, 'dossier-issuer'],
    ['Critério', {cooperative: 'Cooperativo · por entrega', competitive: 'Competitivo · primeiro a cumprir'}[contract.rewardMode]],
    ['Risco', contract.threat, 'contract-threat'], ['Efetivo sugerido', contract.crew],
    ['Janela de partida', contract.deadline], ['Origem da obrigação', contract.authority]
  ]));
  addIssuerLogo(sidebar.querySelector('.dossier-issuer dd'), contract.logo);
  if (contract.closesAt) sidebar.append(clock(contract, preview));
  const registrations = Object.values(contract.registrations ?? {});
  if (contract.open || registrations.length) {
    const list = element('ul');
    for (const entry of registrations) list.append(element('li', entry.name));
    sidebar.append(element('h3', 'Quem aceitou', 'contract-accepted-heading'));
    sidebar.append(registrations.length ? list : element('p', 'Nenhuma inscrição registrada.'));
  }
  if (!preview && !masterMode && hasAcceptance(contract)) {
    sidebar.append(element('p', 'Sua inscrição está registrada.', 'dossier-receipt'));
    finance?.appendContractAction(sidebar, contract);
  }
  if (isMandatory(contract) && !contract.assignedTeam) {
    sidebar.append(element('p', 'Aguardando designação de uma equipe.', 'dossier-receipt'));
  }
  if (contract.acceptedBy) {
    const receipt = status(contract) + ' · ' + contract.acceptedBy;
    const ownTeam = contract.acceptedTeam === identity.teamId;
    sidebar.append(element('p', ownTeam ? receipt + ' / ' + byId('teamName').textContent : receipt, 'dossier-receipt'));
    if (!preview) confirmation.hidden = true;
  }
  const notes = masterMode ? (preview ? contract.masterNotes : masterContractNotes.get(contract.id)) : '';
  if (notes?.trim()) {
    const privateNotes = element('section', '', 'master-contract-notes');
    privateNotes.append(element('h3', 'Anotações privadas do mestre', 'section-label'), element('p', notes));
    copy.append(privateNotes);
  }
  columns.append(copy, sidebar);
  card.append(columns);
  return card;
}

byId('closeDossier').onclick = () => dialog.close();
byId('cancelAccept').onclick = () => {
  withdrawing = false;
  confirmation.hidden = true;
  byId('acceptStatus').textContent = '';
  renderDossier();
  byId('dossierPrimaryButton').focus();
};
dialog.addEventListener('close', () => {
  const previous = activeContract;
  activeContract = undefined;
  withdrawing = false;
  confirmation.hidden = true;
  byId('acceptStatus').textContent = '';
  [...byId('contracts').querySelectorAll('button')]
    .find(button => button.dataset.contractId === previous)?.focus({ preventScroll: true });
});

byId('acceptForm').onsubmit = async event => {
  event.preventDefault();
  if (acceptButton.disabled || !activeContract || !canRepresent()) return;
  const id = activeContract;
  const isWithdrawal = withdrawing;
  const reference = doc(db, 'contracts', id);
  acceptButton.disabled = true;
  try {
    await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists()) throw new Error('unavailable');
      if (isWithdrawal) {
        const contract = snapshot.data();
        const registrations = {...contract.registrations};
        const key = registrationKey();
        if (!contract.open || !Object.hasOwn(registrations, key)) throw new Error('unavailable');
        delete registrations[key];
        transaction.update(reference, {registrations});
        return;
      }
      if (!canAccept(snapshot.data())) throw new Error('unavailable');
      if (Object.hasOwn(snapshot.data(), 'open')) {
        const team = identity.teamId
          ? await transaction.get(doc(db, 'teams', identity.teamId))
          : null;
        transaction.update(reference, {
          registrations: {
            ...(snapshot.data().registrations ?? {}),
            [registrationKey()]: {
              name: team?.data()?.name ?? identity.callsign,
              callsign: identity.callsign,
              at: serverTimestamp()
            }
          }
        });
        return;
      }
      transaction.update(reference, {
        acceptedBy: identity.callsign,
        acceptedTeam: identity.teamId,
        acceptedAt: serverTimestamp()
      });
    });
    if (activeContract === id) {
      withdrawing = false;
      confirmation.hidden = true;
      dialog.close();
      selectContractTab(isWithdrawal ? 'available' : 'accepted');
      document.querySelector('[data-contract-tab="' + contractTab + '"]')?.focus();
    }
  } catch (error) {
    if (activeContract === id) {
      const reason = error.code === 'permission-denied'
        ? 'O Firebase recusou o aceite. Confira a designação, a liderança da equipe e as regras publicadas.'
        : error.code === 'unavailable'
          ? 'Não foi possível conectar ao Firebase. Tente novamente.'
          : 'O registro não confirmou a operação. Tente novamente.';
      byId('acceptStatus').textContent = error.message === 'unavailable'
        ? (isWithdrawal ? 'A inscrição já não está disponível.' : 'A oferta já foi atribuída.')
        : reason + (error.code ? ' (' + error.code + ')' : '');
    }
    if (error.code) console.error('Meridian · aceite do contrato:', error.code, error.message);
  } finally {
    acceptButton.disabled = false;
  }
};

let selectedDispatchKind = 'news';
let viewingDispatchKind;
let masterContractNotes = new Map();
let dispatchReadKey;
let dispatchSeen;
let dispatchItems = [];

function startDispatchNotifications(account) {
  dispatchReadKey = 'meridian.dispatches.read.v1:' + account;
  dispatchSeen = undefined;
  dispatchItems = [];
  try {
    const stored = JSON.parse(localStorage.getItem(dispatchReadKey) ?? 'null');
    if (Array.isArray(stored)) dispatchSeen = new Set(stored.filter(id => typeof id === 'string'));
  } catch { /* The badge remains usable for this session. */ }
  refreshDispatchBadge();
}

function saveDispatchSeen() {
  if (!dispatchReadKey || !dispatchSeen) return;
  try { localStorage.setItem(dispatchReadKey, JSON.stringify([...dispatchSeen])); } catch { /* Session state is retained. */ }
}

function refreshDispatchBadge() {
  const badge = byId('dispatchUnread');
  const unread = dispatchSeen ? dispatchItems.filter(item => !dispatchSeen.has(item.id)).length : 0;
  badge.textContent = String(unread);
  badge.hidden = unread === 0;
  for (const kind of ['news', 'notice']) {
    const count = dispatchSeen ? dispatchItems.filter(item => dispatchKind(item) === kind && !dispatchSeen.has(item.id)).length : 0;
    const sectionBadge = byId(kind + 'Unread');
    sectionBadge.textContent = String(count);
    sectionBadge.hidden = count === 0;
  }
  const nav = document.querySelector('[data-panel="dispatch"]');
  nav.setAttribute('aria-label', unread ? 'Transmissões, ' + unread + (unread === 1 ? ' não lida' : ' não lidas') : 'Transmissões');
}

function dispatchKind(item) { return item.kind === 'news' ? 'news' : 'notice'; }

function markDispatchesRead(kind) {
  if (!dispatchSeen) return;
  for (const item of dispatchItems) {
    if (!kind || dispatchKind(item) === kind) dispatchSeen.add(item.id);
  }
  saveDispatchSeen();
  refreshDispatchBadge();
}

function receiveDispatchNotifications(items, fromCache = false) {
  if (!dispatchReadKey) return;
  dispatchItems = items;
  if (!dispatchSeen && !fromCache) {
    // Existing publications precede this feature; the newest one starts unread.
    dispatchSeen = new Set(items.slice(1).map(item => item.id));
    saveDispatchSeen();
  }
  if (!byId('dispatch').hidden && viewingDispatchKind) markDispatchesRead(viewingDispatchKind);
  else refreshDispatchBadge();
}

for (const button of document.querySelectorAll('[data-panel]')) {
  button.onclick = () => {
    for (const item of document.querySelectorAll('[data-panel]')) {
      byId(item.dataset.panel).hidden = item !== button;
      if (item === button) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    viewingDispatchKind = undefined;
    if (button.dataset.panel === 'dispatch') showDispatchSection(selectedDispatchKind, false);
  };
}

function showDispatchSection(kind, markRead = true) {
  selectedDispatchKind = kind;
  viewingDispatchKind = markRead ? kind : undefined;
  byId('bulletins').hidden = kind !== 'notice';
  byId('newsSection').hidden = kind !== 'news';
  for (const button of document.querySelectorAll('[data-dispatch-kind]')) {
    button.setAttribute('aria-pressed', String(button.dataset.dispatchKind === kind));
  }
  if (markRead) markDispatchesRead(kind);
}

for (const button of document.querySelectorAll('[data-dispatch-kind]')) {
  button.onclick = () => showDispatchSection(button.dataset.dispatchKind);
}
byId('markDispatchesRead').onclick = () => markDispatchesRead();
byId('closeDispatchArticle').onclick = () => byId('dispatchArticle').close();

function editorialParagraphs(body) {
  return String(body ?? '').trim().split(/\r?\n\s*\r?\n/).filter(Boolean);
}

function editorialExcerpt(item) {
  if (item.summary?.trim()) return item.summary.trim();
  const lead = editorialParagraphs(item.body)[0]?.replace(/\s+/g, ' ') ?? '';
  return lead.length <= 210 ? lead : lead.slice(0, 207).replace(/\s+\S*$/, '') + '…';
}

function openDispatchArticle(item) {
  const reader = byId('dispatchArticleContent');
  const masthead = element('header', '', 'editorial-masthead');
  masthead.append(element('p', item.channel || 'Transmissões Meridian', 'editorial-publication'));
  const metadata = [item.category || 'Geral', item.inUniverseDate].filter(Boolean).join(' · ');
  const storyHeading = element('header', '', 'editorial-article-heading');
  const heading = element('h2', item.title);
  heading.id = 'dispatchArticleTitle';
  storyHeading.append(element('p', metadata, 'section-label'), heading);
  if (item.summary?.trim()) storyHeading.append(element('p', item.summary.trim(), 'editorial-deck'));
  const cover = publicImage(item.cover, '');
  const body = element('div', '', 'editorial-body');
  body.append(...editorialParagraphs(item.body).map(paragraph => element('p', paragraph)));
  reader.replaceChildren(masthead, storyHeading);
  if (cover) {
    const figure = element('figure', '', 'editorial-cover');
    figure.append(cover);
    reader.append(figure);
  }
  reader.append(body);
  const dialog = byId('dispatchArticle');
  dialog.showModal();
  dialog.scrollTop = 0;
}

function editorialCard(item, featured = false) {
  const card = element('article', '', featured ? 'contract-summary featured editorial-card' : 'contract-summary editorial-card');
  const copy = element('div', '', 'editorial-card-copy');
  const category = [item.category || 'Geral', featured && 'Manchete'].filter(Boolean).join(' · ');
  copy.append(element('p', category, 'section-label'), element('h2', item.title));
  const excerpt = editorialExcerpt(item);
  if (excerpt) copy.append(element('p', excerpt, 'editorial-summary'));
  const side = element('div', '', 'summary-side editorial-card-side');
  const image = publicImage(item.cover, '');
  if (image) side.append(image);
  const metadata = [item.channel, item.inUniverseDate].filter(Boolean).join(' · ');
  if (metadata) side.append(element('p', metadata, 'editorial-card-meta'));
  const button = element('button', 'Ler matéria ↗', 'secondary');
  button.type = 'button';
  button.setAttribute('aria-label', 'Ler matéria: ' + item.title);
  button.onclick = () => openDispatchArticle(item);
  side.append(button);
  card.append(copy, side);
  return card;
}

const editorialArchive = pagedRecords(byId('editorialArchive'), {
  label: 'Buscar por título, editoria ou canal',
  listClass: 'editorial-archive-grid',
  searchText: item => [item.title, item.category, item.channel, item.summary].filter(Boolean).join(' '),
  renderRow(item) {
    const row = element('li');
    row.append(editorialCard(item));
    return row;
  },
});

function renderEditorial(news) {
  const editorial = byId('editorial');
  const headline = news.find(item => item.headline) ?? news[0];
  const otherNews = news.filter(item => item !== headline);
  const older = otherNews.slice(3);
  editorialArchive.update(older);
  byId('editorialArchiveSection').hidden = !older.length;
  if (!headline) {
    editorial.replaceChildren(element('p', 'Nenhuma notícia publicada.', 'editorial-empty'));
    return;
  }
  editorial.replaceChildren(editorialCard(headline, true), ...otherNews.slice(0, 3).map(item => editorialCard(item)));
}

function renderDispatches(items, target = byId('bulletins'), fromCache = false) {
  items = items.filter(item => !item.archived);
  items.sort((a, b) => (b.publishedAt?.seconds ?? 0) - (a.publishedAt?.seconds ?? 0)
    || (b.publishedAt?.nanoseconds ?? 0) - (a.publishedAt?.nanoseconds ?? 0));
  if (target === byId('bulletins')) {
    receiveDispatchNotifications(items, fromCache);
    renderEditorial(items.filter(item => dispatchKind(item) === 'news'));
    items = items.filter(item => dispatchKind(item) === 'notice');
  }
  target.replaceChildren(...items.map(message => {
    const card = element('article', '', 'transmission');
    const kind = {notice: 'Aviso', news: 'Notícia'}[message.kind];
    const label = [kind, message.channel].filter(Boolean).join(' / ');
    if (label) card.append(element('p', label, 'section-label'));
    card.append(element('h2', message.title), element('p', message.body));
    if (message.inUniverseDate) card.append(element('p', message.inUniverseDate, 'section-label'));
    return card;
  }));
  if (!items.length) target.textContent = 'Nenhuma transmissão no canal da Omninet.';
}


function formatDirectoryCount(count) {
  return String(count).padStart(2, '0');
}

function directoryGroups(teams, pilots) {
  const knownTeams = new Set(teams.map(team => team.id));
  const membersByTeam = new Map();
  const independents = [];
  const unassigned = [];
  for (const pilot of pilots) {
    if (!pilot.teamId) independents.push(pilot);
    else if (!knownTeams.has(pilot.teamId)) unassigned.push(pilot);
    else {
      if (!membersByTeam.has(pilot.teamId)) membersByTeam.set(pilot.teamId, []);
      membersByTeam.get(pilot.teamId).push(pilot);
    }
  }
  const groups = [...teams].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(team => {
    const members = membersByTeam.get(team.id) ?? [];
    const kind = team.npc ? 'Equipe NPC' : members.some(pilot => pilot.npc) ? 'Equipe mista' : 'Equipe de jogadores';
    return {key: 'team:' + team.id, name: team.name, kind, members, npc: Boolean(team.npc)};
  });
  if (independents.length) groups.push({key: 'independent', name: 'Pilotos independentes', kind: 'Registro independente', members: independents});
  if (unassigned.length) groups.push({key: 'unassigned', name: 'Pilotos sem equipe ativa', kind: 'Registro sem vínculo ativo', members: unassigned});
  return groups;
}

function normalizeDirectorySearch(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function directoryTable(group) {
  const wrap = element('div', '', 'directory-table-wrap');
  const table = element('table', '', 'directory-table');
  table.setAttribute('aria-label', 'Integrantes de ' + group.name);
  const head = element('thead');
  const headers = element('tr');
  for (const label of ['Identificação', 'Licença', 'Mecha', 'Vínculo']) {
    const th = element('th', label);
    th.scope = 'col';
    headers.append(th);
  }
  head.append(headers);
  const body = element('tbody');
  for (const pilot of [...group.members].sort((a, b) => a.callsign.localeCompare(b.callsign, 'pt-BR'))) {
    const row = element('tr');
    const name = element('th');
    name.scope = 'row';
    name.append(element('strong', pilot.callsign), element('small', pilot.realName || 'Nome não informado'));
    const license = element('td', Number.isInteger(pilot.licenseLevel) ? 'LL ' + pilot.licenseLevel : '—');
    const mech = element('td', pilot.mechName || 'Não informado');
    const role = element('td');
    const npc = group.npc || pilot.npc;
    role.append(element('span', npc ? 'NPC' : 'Jogador', 'directory-role ' + (npc ? 'directory-role-npc' : 'directory-role-player')));
    row.append(name, license, mech, role);
    body.append(row);
  }
  table.append(head, body);
  wrap.append(table);
  return wrap;
}

function renderMasterDirectory() {
  const {teams, pilots} = directoryRecords;
  byId('directoryTeamCount').textContent = formatDirectoryCount(teams.length);
  byId('directoryPilotCount').textContent = formatDirectoryCount(pilots.length);
  byId('directoryIndependentCount').textContent = formatDirectoryCount(pilots.filter(pilot => !pilot.teamId).length);
  byId('directoryNpcCount').textContent = formatDirectoryCount(teams.filter(team => team.npc).length);
  const query = normalizeDirectorySearch(byId('directorySearch').value);
  const groups = directoryGroups(teams, pilots).filter(group => !query
    || normalizeDirectorySearch(group.name + ' ' + group.kind).includes(query)
    || group.members.some(pilot => normalizeDirectorySearch([pilot.callsign, pilot.realName, pilot.mechName].join(' ')).includes(query)));
  byId('directoryList').replaceChildren(...groups.map(group => {
    const item = element('li', '', 'directory-card');
    const details = element('details', '', 'directory-disclosure');
    details.open = Boolean(query) || expandedTeams.has(group.key);
    if (!query) details.ontoggle = () => details.open ? expandedTeams.add(group.key) : expandedTeams.delete(group.key);
    const summary = element('summary', '', 'directory-card-summary');
    const identityBlock = element('span', '', 'directory-card-identity');
    identityBlock.append(element('span', group.kind, 'directory-card-kind'), element('span', group.name, 'directory-card-title'));
    const total = element('span', '', 'directory-card-total');
    total.append(element('strong', formatDirectoryCount(group.members.length)), element('small', group.members.length === 1 ? 'Piloto' : 'Pilotos'));
    const arrow = element('span', '↗', 'directory-card-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    summary.append(identityBlock, total, arrow);
    details.append(summary, group.members.length ? directoryTable(group) : element('p', 'Nenhum integrante registrado nesta equipe.', 'directory-empty'));
    item.append(details);
    return item;
  }));
  byId('directoryStatus').textContent = groups.length ? '' : (query ? 'Nenhum registro corresponde à busca.' : 'Nenhuma equipe ou piloto registrado no terminal.');
}

byId('directorySearch').addEventListener('input', renderMasterDirectory);

function showMaster() {
  identity = {callsign: 'Amaral', npc: true};
  startDispatchNotifications('master');
  byId('access').hidden = true;
  byId('playerTerminal').hidden = false;
  byId('pilotLogout').hidden = false;
  byId('masterNav').hidden = false;
  byId('sessionLabel').textContent = 'Sessão do mestre';
  byId('pilotName').textContent = 'Amaral';
  byId('teamName').textContent = 'Administração';
  byId('rosterTitle').textContent = 'Equipes Meridian';
  byId('teamLabel').textContent = 'Manifesto de companhias';
  document.querySelector('[data-panel="team"]').textContent = 'Equipes';
  byId('pilotProfile').hidden = true;
  byId('rosterHeading').hidden = true;
  byId('roster').hidden = true;
  byId('directoryHeadline').hidden = false;
  byId('directoryIntro').hidden = false;
  byId('masterDirectory').hidden = false;
}

function renderLeadership() {
  const form = byId('transferLeadership');
  const select = form.elements.leader;
  const leader = teamRecord?.leaderId ?? teamRecord?.owner;
  const eligible = teamPilots.filter(pilot => !pilot.npc && pilot.id !== leader);
  const selected = select.value;
  select.replaceChildren(new Option('Selecione um integrante', ''),
    ...eligible.map(pilot => new Option(pilot.callsign, pilot.id)));
  if (eligible.some(pilot => pilot.id === selected)) select.value = selected;
  const name = teamPilots.find(pilot => pilot.id === leader)?.callsign;
  byId('teamCommander').textContent = name ? 'Comandante · ' + name : 'Comandante sem piloto ativo no registro';
  const commander = Boolean(identity?.teamId && canRepresent());
  form.hidden = !commander || !eligible.length;
  byId('makeInvite').hidden = !commander;
  byId('teamInvite').hidden = !commander;
}

byId('transferLeadership').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const leader = form.elements.leader.value;
  if (!leader || !canRepresent() || !identity.teamId) return;
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await updateDoc(doc(db, 'teams', identity.teamId), {leaderId: leader});
    byId('leadershipStatus').textContent = 'Liderança transferida.';
  } catch {
    byId('leadershipStatus').textContent = 'Não foi possível transferir a liderança.';
  } finally {
    button.disabled = false;
  }
};

async function openTerminal(profile) {
  identity = profile;
  const team = identity.teamId ? await getDoc(doc(db, 'teams', identity.teamId)) : null;
  if (team && !team.exists()) throw new Error('missing-team');
  const teamName = team?.data().name ?? 'Mercenário independente';
  teamRecord = team?.data();
  teamPilots = [];
  identity.npc = Boolean(profile.npc || teamRecord?.npc);
  identity.retiredTeam = Boolean(team?.data().archived);
  if (profile.archived) throw new Error('archived-pilot');
  startDispatchNotifications('pilot:' + identity.id);
  byId('pilotName').textContent = identity.callsign;
  byId('teamName').textContent = teamName;
  byId('rosterTitle').textContent = teamName;
  document.querySelector('[data-panel="team"]').textContent = team ? 'Minha equipe' : 'Meu perfil';
  byId('roster').hidden = !team;
  byId('roster').previousElementSibling.hidden = !team;
  byId('teamLeadership').hidden = !team;
  renderLeadership();
  profileForm.elements.realName.value = profile.realName ?? '';
  profileForm.elements.licenseLevel.value = profile.licenseLevel ?? '';
  profileForm.elements.mechName.value = profile.mechName ?? '';
  byId('access').hidden = true;
  byId('playerTerminal').hidden = false;
  byId('pilotLogout').hidden = false;
  byId('missionStatus').textContent = 'Consultando o registro Meridian…';
  for (const stop of subscriptions) stop();
  finance?.close();
  finance = mountFinance({
    db, identity, canRepresent,
    openFinance() {
      dialog.close();
      document.querySelector('[data-panel="finance"]').click();
    },
    onChange() {
      if (contractTab === 'accepted') renderContracts();
      if (dialog.open) renderDossier();
    }
  });
  subscriptions = [
    ...(team ? [onSnapshot(team.ref, snapshot => {
      teamRecord = snapshot.data();
      identity.npc = Boolean(profile.npc || teamRecord?.npc);
      identity.retiredTeam = Boolean(!teamRecord || teamRecord.archived);
      renderLeadership();
      renderContracts();
      finance.refresh();
      if (dialog.open) renderDossier();
    }, reportError)] : []),
    onSnapshot(collection(db, 'contracts'), snapshot => {
      contracts = new Map(snapshot.docs.map(entry => [entry.id, { ...entry.data(), id: entry.id }]));
      renderContracts();
      if (dialog.open) {
        if (!withdrawing && !canAccept(contracts.get(activeContract) ?? {})) confirmation.hidden = true;
        renderDossier();
      }
    }, reportError),
    ...(identity.teamId ? [onSnapshot(query(collection(db, 'pilots'), where('teamId', '==', identity.teamId)), snapshot => {
      teamPilots = snapshot.docs.map(entry => ({...entry.data(), id: entry.id})).filter(pilot => !pilot.archived);
      renderLeadership();
      byId('roster').replaceChildren(...teamPilots.map(pilot => {
        const row = element('li');
        const own = pilot.id === identity.id;
        const name = element('div');
        name.append(element('strong', pilot.callsign));
        if (pilot.realName) name.append(element('small', pilot.realName));
        row.append(name, element('span', Number.isInteger(pilot.licenseLevel) ? 'LL ' + pilot.licenseLevel : 'LL —'),
          element('span', pilot.mechName || 'Mecha —'), element('span', own ? 'Você' : 'Piloto', 'roster-role'));
        return row;
      }));
    }, reportError)] : []),
    onSnapshot(collection(db, 'dispatches'), {includeMetadataChanges: true}, snapshot => {
      renderDispatches(snapshot.docs.map(entry => ({...entry.data(), id: entry.id})), byId('bulletins'), snapshot.metadata.fromCache);
    }, reportError)
  ];
}

let passwordTimer;
let passwordRun;
let passwordVersion = 0;
const callsignInput = enroll.elements.callsign;
const passwordField = byId('illustrativePassword');

function showAccess(mode, message = '') {
  accessMode = mode;
  const registering = mode === 'register';
  const titles = {solo: 'Mercenário independente', register: 'Registrar equipe', login: 'Identifique-se', invite: 'Você foi convocado'};
  byId('accessTitle').textContent = titles[mode] ?? 'Terminal Meridian';
  byId('accessActions').hidden = Boolean(mode);
  enroll.hidden = !mode;
  byId('teamField').hidden = !registering;
  enroll.elements.team.disabled = !registering;
  enroll.elements.team.required = registering;
  byId('enrollSubmit').textContent = registering ? 'Criar equipe' : mode === 'solo' ? 'Registrar piloto' : 'Entrar';
  if (mode === 'register' || mode === 'solo') enroll.elements.callsign.value = '';
  if (mode === 'login' && rememberedCallsign) enroll.elements.callsign.value = rememberedCallsign;
  byId('passwordAnimation').hidden = mode !== 'login';
  resetPasswordAnimation();
  schedulePasswordAnimation();
  accessStatus.textContent = message;
  if (mode) (registering ? enroll.elements.team : enroll.elements.callsign).focus();
}

byId('registerTeam').onclick = () => showAccess('register', 'Escolha o nome da equipe e o seu codinome.');
byId('registerSolo').onclick = () => showAccess('solo', 'Escolha seu codinome.');
byId('loginPilot').onclick = () => showAccess('login', 'Informe seu codinome registrado.');
byId('backToAccess').onclick = () => showAccess(invitedTeam ? 'invite' : undefined,
  invitedTeam ? 'Convite para ' + invitedTeam + '.' : '');

function resetPasswordAnimation() {
  clearTimeout(passwordTimer);
  passwordVersion++;
  passwordRun = undefined;
  passwordField.value = '';
}

function schedulePasswordAnimation() {
  if (accessMode !== 'login' || !callsignInput.value.trim()) return;
  passwordTimer = setTimeout(animateAccess, 420);
}

function animateAccess() {
  clearTimeout(passwordTimer);
  if (accessMode !== 'login' || !callsignInput.value.trim()) return;
  if (passwordRun) return passwordRun;
  const version = passwordVersion;
  passwordRun = (async () => {
    for (let count = 1; count <= 8; count++) {
      if (version !== passwordVersion) return;
      passwordField.value = '•'.repeat(count);
      if (count < 8) await new Promise(resolve => setTimeout(resolve, 110));
    }
  })();
  return passwordRun;
}

callsignInput.addEventListener('input', event => {
  resetPasswordAnimation();
  if (!event.isComposing) schedulePasswordAnimation();
});
callsignInput.addEventListener('compositionend', () => {
  clearTimeout(passwordTimer);
  schedulePasswordAnimation();
});
callsignInput.addEventListener('blur', () => { animateAccess(); });

profileForm.onsubmit = async event => {
  event.preventDefault();
  const values = new FormData(profileForm);
  const rawLevel = values.get('licenseLevel');
  const button = profileForm.querySelector('button');
  const status = byId('profileStatus');
  button.disabled = true;
  try {
    await updateDoc(doc(db, 'pilots', identity.id), {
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

// Uma identidade anônima já vinculada a um piloto continua sendo válida.
// Para registrar outro piloto no mesmo navegador, use uma nova identidade do Firebase.
async function freshPilotAccount(user) {
  if (user && !user.isAnonymous) throw new Error('non-pilot-account');
  changingPilotAccount = true;
  if (user) await signOut(auth);
  return (await signInAnonymously(auth)).user;
}

function addAlias(writer, key, uid) {
  writer.set(doc(db, 'pilotAliases', key), {pilotId: uid});
}

function setPilotSession(writer, key, uid, pilotId) {
  writer.set(doc(db, 'pilotSessions', uid), {key, pilotId});
}

enroll.onsubmit = async event => {
  event.preventDefault();
  const data = new FormData(enroll);
  const callsign = data.get('callsign').trim();
  const registering = accessMode === 'register';
  const code = inviteCode;
  const name = data.get('team')?.trim().replace(/\s+/g, ' ');
  const teamKey = name?.toLowerCase();
  if (!callsign || callsign.includes('/') || /^(__.*__|\\.{1,2})$/.test(callsign)) {
    accessStatus.textContent = 'Informe um codinome válido, sem barra.';
    return;
  }
  if (registering && !/^[a-z0-9à-öø-ÿ][a-z0-9à-öø-ÿ _.&-]{1,47}$/.test(teamKey ?? '')) {
    accessStatus.textContent = 'Use 2 a 48 caracteres no nome da equipe. Letras, números, espaços, ponto, hífen, sublinhado e & são aceitos.';
    return;
  }
  const button = enroll.querySelector('button');
  button.disabled = true;
  byId('backToAccess').disabled = true;
  animateAccess();
  try {
    let user = auth.currentUser ?? await freshPilotAccount(null);
    let uid = user.uid;
    let profileRef = doc(db, 'pilots', uid);
    const key = callsign.toLowerCase();
    const aliasRef = doc(db, 'pilotAliases', key);
    const alias = await getDoc(aliasRef);
    const existing = await getDoc(profileRef);
    if (accessMode === 'login') {
      const batch = writeBatch(db);
      let pilotId = alias.data()?.pilotId;
      if (!pilotId && existing.data()?.callsign.toLowerCase() === key) {
        pilotId = uid;
        addAlias(batch, key, uid);
      }
      if (!pilotId) {
        accessStatus.textContent = 'Codinome não encontrado no registro Meridian.';
        return;
      }
      setPilotSession(batch, key, uid, pilotId);
      await batch.commit();
      const profile = await getDoc(doc(db, 'pilots', pilotId));
      await animateAccess();
      await openTerminal({...profile.data(), id: pilotId});
      return;
    }
    if (alias.exists()) {
      accessStatus.textContent = 'Este codinome já está registrado. Use Login para acessar esse piloto.';
      return;
    }
    if (existing.exists()) {
      if (accessMode !== 'solo' && !registering) {
        accessStatus.textContent = 'Este navegador já criou um piloto. Use Login para acessar um cadastro.';
        return;
      }
      user = await freshPilotAccount(user);
      uid = user.uid;
      profileRef = doc(db, 'pilots', uid);
    }
    if (accessMode === 'solo') {
      const batch = writeBatch(db);
      batch.set(profileRef, {callsign, teamId: ''});
      addAlias(batch, key, uid);
      setPilotSession(batch, key, uid, uid);
      await batch.commit();
      await animateAccess();
      await openTerminal({callsign, teamId: '', id: uid});
      return;
    }
    if (registering) {
      const teamRef = doc(db, 'teams', teamKey);
      try {
        await runTransaction(db, async transaction => {
          const team = await transaction.get(teamRef);
          const reserved = await transaction.get(doc(db, 'teamNames', teamKey));
          if (team.exists() || reserved.exists()) throw new Error('duplicate-team');
          transaction.set(teamRef, {name, owner: uid});
          transaction.set(profileRef, {teamId: teamKey, callsign});
          addAlias(transaction, key, uid);
          setPilotSession(transaction, key, uid, uid);
        });
      } catch (error) {
        accessStatus.textContent = error.message === 'duplicate-team'
          ? 'Já existe uma equipe com esse nome.'
          : 'O terminal não conseguiu registrar a equipe. Tente novamente.';
        return;
      }
      await animateAccess();
      await openTerminal({callsign, teamId: teamKey, id: uid});
      return;
    }
    const invite = await getDoc(doc(db, 'invites', code));
    const teamId = invite.data()?.teamId;
    if (typeof teamId !== 'string' || !teamId) throw new Error('invite');
    const batch = writeBatch(db);
    batch.set(doc(db, 'enrollment', uid), { invite: code });
    batch.set(profileRef, { teamId, callsign });
    addAlias(batch, key, uid);
    setPilotSession(batch, key, uid, uid);
    await batch.commit();
    await animateAccess();
    await openTerminal({ callsign, teamId, id: uid });
  } catch (error) {
    if (error.code === 'auth/network-request-failed') {
      accessStatus.textContent = 'Não foi possível conectar ao registro Meridian. Tente novamente.';
    } else if (error.code === 'auth/too-many-requests') {
      accessStatus.textContent = 'Muitas tentativas de cadastro. Aguarde um pouco e tente novamente.';
    } else if (error.message === 'non-pilot-account') {
      accessStatus.textContent = 'O cadastro precisa de uma sessão de piloto. Reabra o terminal e tente novamente.';
    } else {
      accessStatus.textContent = accessMode === 'login'
        ? 'Não foi possível abrir a ficha deste piloto. Tente novamente.'
        : accessMode === 'solo'
          ? 'Não foi possível registrar o piloto independente. Confira o codinome e tente novamente.'
          : 'Não foi possível concluir o cadastro. Confira os dados e tente novamente.';
    }
  } finally {
    changingPilotAccount = false;
    button.disabled = false;
    byId('backToAccess').disabled = false;
  }
};

async function exitPilot() {
  const button = byId('pilotLogout');
  button.disabled = true;
  try {
    await deleteDoc(doc(db, 'pilotSessions', auth.currentUser.uid));
    for (const stop of subscriptions) stop();
    finance?.close();
    location.replace(location.pathname);
  } catch {
    if (dialog.open) dialog.close();
    byId('terminalStatus').textContent = 'Não foi possível encerrar a sessão. Tente novamente.';
    button.disabled = false;
  }
}

byId('pilotLogout').onclick = exitPilot;

byId('retryAccess').onclick = () => location.reload();
if (masterMode) {
  byId('masterArea').append(byId('masterTemplate').content.cloneNode(true));
  import('./master.js?v=team-name-ampersand').then(({ mountMaster }) => {
    mountMaster({
      show(masterDb) {
        showMaster();
        finance = mountFinance({db: masterDb, master: true});
      },
      hide() {
        finance?.close();
        finance = undefined;
        identity = undefined;
        byId('playerTerminal').hidden = true;
        byId('pilotLogout').hidden = true;
        byId('access').hidden = false;
        if (dialog.open) dialog.close();
      },
      contracts(records) {
        contracts = new Map(records.map(record => [record.id, record]));
        renderContracts();
        if (dialog.open) renderDossier();
      },
      contractNotes(records) {
        masterContractNotes = new Map(records.map(record => [record.id, record.text]));
        if (dialog.open) renderDossier();
      },
      dispatches(records, fromCache) {
        renderDispatches(records, byId('bulletins'), fromCache);
      },
      teams(records, pilots) {
        directoryRecords = {teams: records, pilots};
        renderMasterDirectory();
        finance?.setRoster(records, pilots);
      },
      preview(contract) { byId('masterPreview').replaceChildren(buildDossier(contract, true)); }
    });
  }).catch(() => { accessStatus.textContent = 'Não foi possível abrir a área do mestre.'; });
} else if (!firebaseConfig) {
  accessStatus.textContent = 'Terminal indisponível. O registro Meridian ainda não foi conectado.';
} else {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    onAuthStateChanged(auth, async session => {
      if (changingPilotAccount || identity) return;
      try {
        if (!session) {
          if (!auth.currentUser) await signInAnonymously(auth);
          return;
        }
        const profile = await getDoc(doc(db, 'pilots', session.uid));
        if (changingPilotAccount || identity || auth.currentUser?.uid !== session.uid) return;
        if (profile.exists()) {
          rememberedCallsign = profile.data().callsign;
          showAccess(undefined);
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
          if (team.data()?.archived) throw new Error('invite');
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

const expired = new Set();
setInterval(() => {
  if (!identity) return;
  let changed = false;
  for (const contract of contracts.values()) {
    if (!contract.closesAt || contract.closesAt.toMillis() > Date.now() || expired.has(contract.id)) continue;
    expired.add(contract.id);
    changed = true;
  }
  if (changed) {
    renderContracts();
    if (dialog.open) {
      if (!canAccept(contracts.get(activeContract) ?? {})) confirmation.hidden = true;
      renderDossier();
    }
  }
  for (const node of document.querySelectorAll('[data-clock]')) {
    const contract = contracts.get(node.dataset.clock);
    if (contract?.closesAt) updateClock(node, contract);
  }
}, 1000);
