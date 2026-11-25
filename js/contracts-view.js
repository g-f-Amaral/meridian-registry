const headings = {'Corporativo':['Escopo do serviço','Cláusulas e entregáveis'],'Ordem de serviço':['Objetivo da operação','Apresentação e apoio disponível'],'Chamado comunitário':['O que aconteceu','Apoio da comunidade'],'Proposta particular':['Mensagem do contratante','Condições do acordo']};
const byId = id => document.getElementById(id);

const form = byId('contractForm');
const dialog = byId('confirmation');


function showView(view) {
  for (const id of ['board', 'editor', 'companies']) byId(id).hidden = id !== view;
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
    if (image.classList.contains('reference')) image.parentElement.classList.add('no-image');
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
  for (const contract of read()) list.append(renderCard(contract));
}
function renderCard(contract, preview = false) {
    const item = byId('contractCard').content.cloneNode(true);
    const get = selector => item.querySelector(selector);
    const mandatory = contract.type === 'Compulsório';
    get('article').dataset.type = contract.type;
    get('.issuer span').textContent = contract.issuer || 'Contratante';
    setImage(get('.issuer img'), contract.logo);
    const reference = get('.reference');
    setImage(reference, contract.image, contract.imageAlt || 'Imagem de referência do contrato');
    get('.contract-overview').classList.toggle('no-image', reference.hidden);
    get('h2').textContent = contract.title || 'Título do contrato';
    const status = contract.pilot ? (mandatory ? 'Ciência confirmada' : 'Aceito') : (mandatory ? 'Designado' : 'Disponível');
    get('.chip').textContent = contract.type + ' · ' + status;
    for (const [label, value] of [['⌖ Local',contract.location],['◷ Prazo',contract.deadline],['◈ Recompensa',contract.reward],['Designação',mandatory && contract.authority]]) {
      if (!value) continue;
      const cell = document.createElement('div');
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      cell.append(term, detail);
      get('dl').append(cell);
    }
    get('dl').hidden = !get('dl').childElementCount;
    get('.brief').textContent = contract.brief || 'Os objetivos aparecem aqui.';
    get('.terms-heading').textContent = headings[contract.model][1];
    get('.terms-heading').hidden = !contract.terms;
    get('.terms').textContent = contract.terms;
    const button = get('button');
    button.textContent = mandatory ? 'Confirmar ciência' : 'Aceitar contrato';
    button.hidden = preview || Boolean(contract.pilot);
    button.addEventListener('click', () => {
      pendingId = contract.id;
      byId('dialogTitle').textContent = button.textContent;
      byId('dialogText').textContent = mandatory ? 'Registre a ciência da equipe sobre a designação.' : 'Você está aceitando este trabalho em nome da equipe de teste.';
      byId('confirmForm').elements.pilot.value = readPilot();
      dialog.showModal();
    });
    get('.receipt').hidden = !contract.pilot;
    get('.receipt').textContent = contract.pilot ? 'Equipe de teste · confirmado por ' + contract.pilot : '';
    return item;
}
