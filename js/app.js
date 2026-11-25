let pendingId;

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
byId('confirmForm').onsubmit = event => {
  if (event.submitter?.value !== 'confirm') return;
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
  dialog.close();
  render();
};
form.elements.image.addEventListener('input', event => event.target.setCustomValidity(''));
window.addEventListener('storage', event => {
  if (event.key === key) render();
  if (event.key === companyKey) {
    updateCompanies();
    renderPreview();
  }
});
updateCompanies();
render();
