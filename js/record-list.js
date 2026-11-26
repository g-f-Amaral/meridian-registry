const normalize = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function pagedRecords(container, {label, listClass, searchText, renderRow, pageSize = 8}) {
  const create = (tag, text) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
  };
  const search = create('input');
  search.type = 'search';
  search.placeholder = label;
  search.setAttribute('aria-label', label);
  const list = create('ul');
  list.className = listClass;
  const footer = create('div');
  footer.className = 'record-pagination';
  const previous = create('button', 'Anterior');
  const next = create('button', 'Próxima');
  for (const button of [previous, next]) {
    button.type = 'button';
    button.className = 'secondary';
  }
  const count = create('span');
  count.setAttribute('role', 'status');
  footer.append(previous, count, next);
  container.append(search, list, footer);
  let records = [];
  let page = 0;

  function render() {
    const needle = normalize(search.value).trim();
    const matching = records.filter(record => !needle || normalize(searchText(record)).includes(needle));
    const pages = Math.max(1, Math.ceil(matching.length / pageSize));
    page = Math.min(Math.max(page, 0), pages - 1);
    const start = page * pageSize;
    list.replaceChildren(...matching.slice(start, start + pageSize).map(renderRow));
    previous.disabled = page === 0;
    next.disabled = page >= pages - 1;
    previous.hidden = next.hidden = pages === 1;
    count.textContent = matching.length
      ? (start + 1) + '–' + Math.min(start + pageSize, matching.length) + ' de ' + matching.length
      : 'Nenhum registro encontrado.';
  }

  search.oninput = () => { page = 0; render(); };
  previous.onclick = () => { page--; render(); };
  next.onclick = () => { page++; render(); };
  return {update(nextRecords) { records = nextRecords; render(); }};
}
