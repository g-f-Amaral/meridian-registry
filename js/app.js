let pendingId;
const confirmForm = byId('confirmForm');
const startConfirmation = document.createElement('button');
startConfirmation.type = 'button';
const contractFooter = byId('contractFooter');

function showContract(contract) {
  const mandatory = contract.type === 'Compulsório';
  byId('contractDocument').replaceChildren(renderCard(contract));
  byId('contractDocument').querySelector('.dossier-action').append(startConfirmation);
  contractFooter.hidden = !contract.pilot;
  confirmForm.hidden = true;
  startConfirmation.hidden = Boolean(contract.pilot);
  startConfirmation.textContent = mandatory ? 'Confirmar ciência' : 'Aceitar contrato';
  byId('dialogText').textContent = mandatory
    ? 'Confirma que sua equipe está ciente da designação?'
    : 'Confirma o aceite em nome da sua equipe?';
  dialog.setAttribute('aria-labelledby', 'documentTitle');
  byId('contractReceipt').hidden = true;
  byId('viewReceipt').hidden = !contract.pilot;
}

function showReceipt(contract) {
  const item = byId('receiptCard').content.cloneNode(true);
  item.querySelector('h2').textContent = contract.type === 'Compulsório' ? 'Ciência confirmada.' : 'Contrato aceito.';
  item.querySelector('h3').textContent = contract.title;
  const details = [['Equipe', 'Equipe de teste'], ['Confirmado por', contract.pilot], ['Remuneração acordada', contract.reward]];
  for (const [label, value] of details) {
    if (!value) continue;
    const cell = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    cell.append(term, detail);
    item.querySelector('dl').append(cell);
  }
  byId('contractDocument').replaceChildren(item);
  byId('contractDocument').scrollTop = 0;
  dialog.setAttribute('aria-labelledby', 'receiptTitle');
  confirmForm.hidden = true;
  startConfirmation.hidden = true;
  byId('viewReceipt').hidden = true;
  byId('contractReceipt').hidden = false;
  contractFooter.hidden = false;
  byId('receiptTitle').focus();
}

function openContract(id) {
  const contract = read().find(item => item.id === id);
  if (!contract) return;
  pendingId = id;
  showContract(contract);
  byId('contractDocument').scrollTop = 0;
  dialog.showModal();
}

byId('reviewContract').onclick = () => {
  const contract = read().find(item => item.id === pendingId);
  if (contract) {
    showContract(contract);
    byId('contractDocument').scrollTop = 0;
    byId('viewReceipt').focus();
  }
};
byId('viewReceipt').onclick = () => {
  const contract = read().find(item => item.id === pendingId);
  if (contract?.pilot) showReceipt(contract);
};
byId('returnToBoard').onclick = () => dialog.close();
byId('backToContracts').onclick = () => dialog.close();
byId('closeContract').onclick = () => dialog.close();
dialog.addEventListener('close', () => {
  const trigger = Array.from(byId('contracts').querySelectorAll('button'))
    .find(button => button.dataset.contractId === pendingId);
  trigger?.focus({preventScroll: true});
  pendingId = undefined;
});
startConfirmation.onclick = () => {
  startConfirmation.hidden = true;
  contractFooter.hidden = false;
  confirmForm.hidden = false;
  confirmForm.elements.pilot.value = readPilot();
  confirmForm.elements.pilot.focus();
};
byId('cancelConfirmation').onclick = () => {
  confirmForm.hidden = true;
  contractFooter.hidden = true;
  startConfirmation.hidden = false;
  startConfirmation.focus();
};

byId('boardButton').onclick = () => showView('board');
byId('editorButton').onclick = () => showView('editor');
byId('companyButton').onclick = () => showView('companies');
byId('companyForm').onsubmit = event => {
  event.preventDefault();
  const companyForm = event.currentTarget;
  const name = companyForm.elements.companyName.value.trim();
  const logo = companyForm.elements.logo.value.trim();
  const status = byId('companyStatus');
  const companies = readCompanies();
  if (!name || (logo && !imageUrl(logo))) {
    status.textContent = 'Informe um nome e, se usar logo, uma URL HTTP ou HTTPS.';
    return;
  }
  if (companies.some(company => company.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
    status.textContent = 'Já existe uma empresa com esse nome.';
    return;
  }
  saveCompanies([...companies, {id:crypto.randomUUID(), name, logo}]);
  companyForm.reset();
  updateCompanies();
  status.textContent = name + ' cadastrada.';
};
form.addEventListener('input', renderPreview);
form.elements.model.onchange = () => {
  const [brief, terms] = headings[form.elements.model.value];
  byId('briefLabel').firstChild.textContent = brief;
  byId('termsLabel').firstChild.textContent = terms;
};
form.onsubmit = event => {
  event.preventDefault();
  const contract = draft();
  if (!contract.issuer || !contract.title.trim() || !contract.brief.trim()) return;
  if (contract.image && !imageUrl(contract.image)) {
    form.elements.image.setCustomValidity('Use uma URL HTTP ou HTTPS.');
    form.elements.image.reportValidity();
    return;
  }
  save([{...contract,id:crypto.randomUUID()}, ...read()]);
  form.reset();
  form.elements.model.onchange();
  render();
  showView('board');
};
confirmForm.onsubmit = event => {
  event.preventDefault();
  const input = event.currentTarget.elements.pilot;
  const pilot = input.value.trim();
  if (!pilot) {
    input.value = '';
    input.reportValidity();
    return;
  }
  const contracts = read();
  const contract = contracts.find(item => item.id === pendingId);
  if (contract && !contract.pilot) {
    contract.pilot = pilot;
    savePilot(pilot);
    save(contracts);
  }
  if (!contract) {
    dialog.close();
    return;
  }
  showReceipt(contract);
  render();
};
form.elements.image.addEventListener('input', event => event.target.setCustomValidity(''));
window.addEventListener('storage', event => {
  if (event.key === key) {
    render();
    if (dialog.open) {
      const contract = read().find(item => item.id === pendingId);
      if (!contract) dialog.close();
      else if (contract.pilot && (!startConfirmation.hidden || !confirmForm.hidden)) showReceipt(contract);
    }
  }
  if (event.key === companyKey) {
    updateCompanies();
    renderPreview();
  }
});
updateCompanies();
render();
