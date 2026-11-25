const headings = {'Corporativo':['Escopo do serviço','Cláusulas e entregáveis'],'Ordem de serviço':['Objetivo da operação','Apresentação e apoio disponível'],'Chamado comunitário':['O que aconteceu','Apoio da comunidade'],'Proposta particular':['Mensagem do contratante','Condições do acordo']};
const byId = id => document.getElementById(id);

const form = byId('contractForm');
const dialog = byId('contractDialog');


function showView(view) {
  for (const id of ['board', 'editor', 'companies']) byId(id).hidden = id !== view;
  for (const [id, section] of [['boardButton', 'board'], ['editorButton', 'editor'], ['companyButton', 'companies']]) {
    if (section === view) byId(id).setAttribute('aria-current', 'page');
    else byId(id).removeAttribute('aria-current');
  }
  if (view === 'editor') renderPreview();
}
function imageUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}
function setImage(image, value, alt = '') {
  const url = imageUrl(value);
  image.hidden = !url;
  if (!url) return;
  image.alt = alt;
  image.addEventListener('error', () => {
    image.hidden = true;
  });
  image.src = url;
}
function updateCompanies() {
  const select = form.elements.company;
  const selected = select.value;
  select.replaceChildren(new Option('Nome avulso', ''));
  const list = byId('companyList');
  list.replaceChildren();
  for (const company of readCompanies()) {
    select.add(new Option(company.name, company.id));
    const item = document.createElement('li');
    item.textContent = company.name;
    list.append(item);
  }
  if (Array.from(select.options).some(option => option.value === selected)) select.value = selected;
}
function draft() {
  const fields = Object.fromEntries(new FormData(form));
  const company = readCompanies().find(entry => entry.id === fields.company);
  return {...fields, issuer: company?.name ?? fields.issuer?.trim(), logo: company?.logo};
}
function renderPreview() {
  const hasCompany = Boolean(form.elements.company.value);
  byId('issuerLabel').hidden = hasCompany;
  form.elements.issuer.disabled = hasCompany;
  byId('preview').replaceChildren(renderCard(draft(), true));
}
function render() {
  const list = byId('contracts');
  list.replaceChildren();
  const contracts = read();
  const available = contracts.filter(contract => !contract.pilot && contract.type !== 'Compulsório');
  byId('availableCount').textContent = String(available.length).padStart(2, '0');
  byId('availableLabel').textContent = available.length === 1 ? 'Contrato disponível' : 'Contratos disponíveis';
  const featured = contracts.find(contract => contract.featured && !contract.pilot) ?? available[0];
  const ordered = featured ? [featured, ...contracts.filter(contract => contract !== featured)] : contracts;
  for (const contract of ordered) {
    const item = byId('contractSummary').content.cloneNode(true);
    populateHeader(item, contract);
    item.querySelector('article').classList.toggle('featured', contract === featured);
    populateDetails(item.querySelector('dl'), contract);
    const button = item.querySelector('button');
    button.dataset.contractId = contract.id;
    button.setAttribute('aria-label', 'Ver contrato: ' + contract.title);
    button.addEventListener('click', () => openContract(contract.id));
    list.append(item);
  }
}

function populateHeader(item, contract) {
  item.querySelector('article').dataset.type = contract.type;
  const issuer = item.querySelector('.issuer');
  if (issuer) {
    issuer.querySelector('span').textContent = contract.issuer || 'Contratante';
    setImage(issuer.querySelector('img'), contract.logo);
  }
  const title = item.querySelector('h2');
  title.textContent = contract.title || 'Título do contrato';
  const mandatory = contract.type === 'Compulsório';
  const status = contract.pilot
    ? (mandatory ? 'Ciência confirmada' : 'Aceito')
    : (mandatory ? 'Designado' : 'Disponível');
  item.querySelector('.chip').textContent = contract.type + ' · ' + status;
}

function populateDetails(list, contract, full = false) {
  const details = [['Recompensa', contract.reward], ['Local', contract.location], ['Prazo', contract.deadline]];
  if (full) {
    details.splice(1, 1, ['Contratante', contract.issuer], ['Ameaça', contract.threat], ['Efetivo sugerido', contract.crew]);
    details[details.length - 1][0] = 'Janela de partida';
  }
  if (full && contract.type === 'Compulsório') details.push(['Designação', contract.authority]);
  for (const [label, value] of details) {
    if (!value) continue;
    const cell = document.createElement('div');
    if (label === 'Recompensa') cell.className = 'contract-reward';
    if (label === 'Ameaça') cell.className = 'contract-threat';
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    if (label === 'Contratante') {
      const logo = document.createElement('img');
      detail.className = 'issuer';
      logo.alt = '';
      setImage(logo, contract.logo);
      detail.prepend(logo);
    }
    cell.append(term, detail);
    list.append(cell);
  }
  list.hidden = !list.childElementCount;
}

function renderCard(contract, preview = false) {
  const item = byId('contractCard').content.cloneNode(true);
  const get = selector => item.querySelector(selector);
  populateHeader(item, contract);
  populateDetails(get('dl'), contract, true);
  if (!preview) get('h2').id = 'documentTitle';
  const reference = get('.reference');
  setImage(reference, contract.image, contract.imageAlt || 'Imagem de referência do contrato');
  const situation = get('.dossier-situation');
  situation.hidden = !contract.situationTitle?.trim() && !contract.situation?.trim();
  const situationTitle = get('.situation-title');
  situationTitle.hidden = !contract.situationTitle?.trim();
  situationTitle.textContent = contract.situationTitle ?? '';
  const location = get('.dossier-location');
  location.hidden = !contract.location;
  location.textContent = contract.location ?? '';
  situation.querySelector('p').textContent = contract.situation ?? '';
  const objectives = (contract.brief || 'Os objetivos aparecem aqui.').split(/\r?\n/);
  for (const objective of objectives) {
    if (!objective.trim()) continue;
    const item = document.createElement('li');
    item.textContent = objective.trim();
    get('.brief').append(item);
  }
  get('.terms-heading').textContent = headings[contract.model]?.[1] ?? 'Condições';
  get('.contract-terms').hidden = !contract.terms;
  get('.terms').textContent = contract.terms;
  return item;
}
