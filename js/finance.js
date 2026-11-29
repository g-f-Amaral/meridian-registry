import {
  addDoc, collection, deleteField, doc, onSnapshot, query, runTransaction, serverTimestamp, setDoc, updateDoc, where
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

import { pagedRecords } from './record-list.js?v=1';

const LIMIT = 1000000000;
const MAX_PILOTS = 8;
const paymentStatus = {
  pending: 'Aguardando autorização', returned: 'Devolvido pelo mestre',
  approved: 'Disponível para rateio', paid: 'Pago', reversed: 'Estornado'
};
const number = new Intl.NumberFormat('pt-BR');
const currency = amount => number.format(amount) + ' CR';
const sum = values => values.reduce((total, value) => total + value, 0);
const byId = id => document.getElementById(id);

function node(tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, action, secondary = true) {
  const control = node('button', text, secondary ? 'secondary' : '');
  control.type = 'button';
  control.onclick = action;
  return control;
}

function field(label, control) {
  const wrapper = node('label', label);
  wrapper.append(control);
  return wrapper;
}

function numericInput(name, value = '') {
  const input = node('input');
  Object.assign(input, {name, type: 'number', min: '0', max: String(LIMIT), step: '1', value: String(value), required: true});
  return input;
}

function textInput(name) {
  const input = node('input');
  Object.assign(input, {name, maxLength: 140, required: true});
  return input;
}

function valueInCredits(value) {
  if (!/^\d+$/.test(String(value))) throw new Error('Informe um valor inteiro em CR.');
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount > LIMIT) throw new Error('O valor informado está fora do limite.');
  return amount;
}

function points(value) {
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) throw new Error('Use porcentagens com até duas casas decimais.');
  const [whole, fractional = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
  if (result > 10000) throw new Error('Cada porcentagem pode ir até 100%.');
  return result;
}

function distribute(total, method, values, count) {
  if (method === 'fixed') {
    const shares = values.map(valueInCredits);
    if (sum(shares) !== total) throw new Error('As parcelas precisam somar o valor restante.');
    return shares;
  }
  const weights = method === 'equal' ? Array(count).fill(1) : values.map(points);
  const denominator = method === 'equal' ? count : 10000;
  if (sum(weights) !== denominator) throw new Error('A soma das porcentagens precisa ser 100%.');
  const shares = weights.map(weight => Math.floor(total * weight / denominator));
  const order = weights.map((weight, index) => ({index, remainder: total * weight % denominator}))
    .sort((first, second) => second.remainder - first.remainder || first.index - second.index);
  for (const {index} of order.slice(0, total - sum(shares))) shares[index]++;
  return shares;
}

function rewardNumber(value) {
  const normalized = String(value ?? '').trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:\s*CR)?$/i.test(normalized)) return '';
  const amount = Number(normalized.replace(/\D/g, ''));
  return amount <= LIMIT ? amount : '';
}

function ledger(settlements, movements, account) {
  const entries = [];
  for (const record of settlements) {
    if (record.status !== 'paid' && record.status !== 'reversed') continue;
    const index = account.pilotId ? record.pilotIds.indexOf(account.pilotId) : -1;
    if (account.pilotId ? index < 0 : record.teamId !== account.teamId) continue;
    const amount = account.pilotId ? record.shares[index] : record.treasury;
    const title = record.title || 'Contrato';
    const description = 'Recompensa original · ' + (record.originalReward || 'Não informada');
    entries.push({title, description, amount, at: record.paidAt, source: 'contract'});
    if (record.status === 'reversed') {
      entries.push({title: 'Estorno · ' + title, description: record.reversalReason, amount: -amount, at: record.reversedAt, source: 'contract'});
    }
  }
  for (const movement of movements) {
    if (account.pilotId ? movement.pilotId !== account.pilotId : movement.teamId !== account.teamId) continue;
    entries.push({
      title: movement.kind === 'credit' ? 'Entrada manual' : 'Saída manual',
      description: movement.description, amount: movement.kind === 'credit' ? movement.amount : -movement.amount,
      at: movement.at, source: movement.kind
    });
  }
  return entries.sort((a, b) => (b.at?.toMillis() ?? 0) - (a.at?.toMillis() ?? 0));
}

function ledgerTable(entries) {
  if (!entries.length) return node('p', 'Nenhuma movimentação registrada.', 'finance-muted');
  const list = node('ul', '', 'finance-ledger');
  for (const entry of entries) {
    const row = node('li');
    const copy = node('div');
    copy.append(node('strong', entry.title), node('small', entry.description));
    if (entry.at) copy.append(node('small', entry.at.toDate().toLocaleString('pt-BR')));
    const amount = node('strong', (entry.amount > 0 ? '+' : '') + currency(entry.amount),
      entry.amount < 0 ? 'finance-debit' : 'finance-credit');
    row.append(copy, amount);
    list.append(row);
  }
  return list;
}

export function mountFinance({db, identity, master = false, canRepresent = () => false, onChange = () => {}, openFinance = () => {}}) {
  const content = byId('financeContent');
  const status = byId('financeStatus');
  const editor = node('dialog', '', 'finance-editor');
  editor.setAttribute('aria-labelledby', 'financeEditorTitle');
  document.body.append(editor);
  const subscriptions = [];
  const snapshotGroups = new Map();
  let settlements = [];
  let movements = [];
  let teams = [];
  let pilots = [];
  let busy = false;

  function watch(group, name, filters = []) {
    const reference = collection(db, name);
    return onSnapshot(filters.length ? query(reference, ...filters) : reference, snapshot => {
      snapshotGroups.set(group, snapshot.docs.map(entry => ({...entry.data(), id: entry.id})));
      const merge = prefix => [...new Map([...snapshotGroups]
        .filter(([key]) => key.startsWith(prefix)).flatMap(([, rows]) => rows)
        .map(row => [row.id, row])).values()];
      settlements = merge('settlement');
      movements = merge('movement');
      render();
      onChange();
    }, () => { status.textContent = 'Não foi possível carregar o Financeiro. Confira a conexão e as regras publicadas.'; });
  }

  function openForm(title, fields, submitLabel, save, setup) {
    if (editor.open) return;
    const form = node('form');
    const heading = node('h2', title);
    heading.id = 'financeEditorTitle';
    const feedback = node('p');
    feedback.setAttribute('role', 'status');
    const submit = node('button', submitLabel);
    submit.type = 'submit';
    const cancel = button('Cancelar', () => editor.close());
    const actions = node('div', '', 'finance-actions');
    actions.append(submit, cancel);
    form.append(heading, ...fields, feedback, actions);
    editor.replaceChildren(form);
    setup?.(form);
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      submit.disabled = true;
      cancel.disabled = true;
      feedback.textContent = '';
      try {
        await save(new FormData(form));
        editor.close();
        status.textContent = 'Operação registrada.';
      } catch (error) {
        const code = error.code;
        const messages = {
          'permission-denied': 'O Firebase recusou a operação. Confira se as regras estão atualizadas e se você está na sessão correta.',
          'unavailable': 'O Firebase está indisponível. Confira a conexão e tente novamente.',
          'aborted': 'O registro foi alterado durante a operação. Atualize o Financeiro e tente novamente.'
        };
        feedback.textContent = code
          ? (messages[code] ?? 'Não foi possível registrar a operação.') + ' (' + code + ')'
          : error.message || 'Não foi possível registrar a operação.';
        if (code) console.error('Meridian · operação financeira:', code, error.message);
      } finally {
        busy = false;
        submit.disabled = false;
        cancel.disabled = false;
      }
    };
    editor.showModal();
  }

  editor.addEventListener('cancel', event => { if (busy) event.preventDefault(); });

  function settlementFor(contractId) {
    const key = identity.teamId ? 'team:' + identity.teamId : 'pilot:' + identity.id;
    return settlements.find(record => record.id === contractId + ':' + key);
  }

  function appendContractAction(container, contract) {
    const record = settlementFor(contract.id);
    if (record) {
      container.append(node('p', paymentStatus[record.status], 'section-label'));
      if (record.status === 'returned' && record.reason) container.append(node('p', record.reason));
      if (record.status === 'approved' && canRepresent()) {
        container.append(button('Abrir Financeiro para dividir', openFinance));
      }
    }
    if (record && record.status !== 'returned') return;
    const key = identity.teamId ? 'team:' + identity.teamId : 'pilot:' + identity.id;
    if (contract.financeWinner && contract.financeWinner !== key) {
      container.append(node('p', 'A recompensa competitiva foi autorizada para outro participante.'));
      return;
    }
    const control = button(record ? 'Reenviar conclusão' : 'Dar baixa e solicitar pagamento', async () => {
      control.disabled = true;
      feedback.textContent = '';
      try {
        const participantKey = identity.teamId ? 'team:' + identity.teamId : 'pilot:' + identity.id;
        const reference = doc(db, 'settlements', contract.id + ':' + participantKey);
        const request = {status: 'pending', requestedAt: serverTimestamp(), requestedBy: identity.id};
        if (record) await updateDoc(reference, request);
        else await setDoc(reference, {
          ...request, contractId: contract.id, participantKey, teamId: identity.teamId || '',
          pilotIds: identity.teamId ? [] : [identity.id], title: contract.title, originalReward: contract.reward ?? ''
        });
        feedback.textContent = 'Conclusão enviada ao mestre.';
      } catch {
        feedback.textContent = 'Não foi possível enviar a solicitação.';
        control.disabled = !canRepresent();
      }
    });
    control.disabled = !canRepresent();
    const feedback = node('p', canRepresent() ? '' : 'Apenas o comandante pode solicitar o pagamento.');
    feedback.setAttribute('role', 'status');
    const actions = node('div', '', 'finance-contract-action');
    actions.append(control, feedback);
    container.append(actions);
  }

  function addMovement(account) {
    const kind = node('select');
    kind.name = 'kind';
    kind.append(new Option('Entrada', 'credit'), new Option('Saída', 'debit'));
    const description = textInput('description');
    openForm('Registrar movimentação', [
      field('Tipo', kind), field('Valor em CR', numericInput('amount')), field('Descrição', description)
    ], 'Registrar', async data => {
      const amount = valueInCredits(data.get('amount'));
      const reason = data.get('description').trim();
      if (!amount || !reason) throw new Error('Informe uma descrição e um valor maior que zero.');
      await addDoc(collection(db, 'creditMovements'), {
        pilotId: account.pilotId ?? '', teamId: account.teamId ?? '',
        kind: data.get('kind'), amount, description: reason, at: serverTimestamp(), createdBy: identity.id
      });
    });
  }

  function paymentEditor(record) {
    const team = Boolean(record.teamId);
    const treasury = numericInput('treasury', 0);
    treasury.max = String(record.amount);
    const method = node('select');
    method.name = 'method';
    method.append(new Option('Dividir igualmente', 'equal'), new Option('Por porcentagem', 'percentage'), new Option('Valor por piloto', 'fixed'));
    const rows = record.pilotIds.map((id, index) => {
      const input = numericInput('share' + index, 0);
      const output = node('output');
      const row = node('div', '', 'finance-share');
      row.append(node('strong', record.pilotNames[index]), input, output);
      return {row, input, output};
    });
    const preview = node('p', '', 'finance-muted');
    const fields = [node('p', 'Autorizado · ' + currency(record.amount))];
    if (team) fields.push(field('Parcela do caixa coletivo em CR', treasury), field('Como dividir entre os pilotos', method));
    fields.push(...rows.map(row => row.row), preview);
    function calculate(data) {
      const reserve = team ? valueInCredits(data.get('treasury')) : 0;
      if (reserve > record.amount) throw new Error('O caixa não pode receber mais que o valor autorizado.');
      const values = rows.map((row, index) => data.get('share' + index));
      return {reserve, shares: distribute(record.amount - reserve, method.value, values, rows.length)};
    }
    openForm('Rateio · ' + record.title, fields, 'Confirmar pagamento', async data => {
      if (!canRepresent()) throw new Error('Apenas o comandante atual pode confirmar o rateio.');
      const {reserve, shares} = calculate(data);
      const reference = doc(db, 'settlements', record.id);
      await runTransaction(db, async transaction => {
        const latest = (await transaction.get(reference)).data();
        if (latest?.status !== 'approved' || latest.amount !== record.amount
          || latest.pilotIds.join('/') !== record.pilotIds.join('/')) throw new Error('O pagamento foi atualizado. Abra o rateio novamente.');
        transaction.update(reference, {status: 'paid', shares, treasury: reserve, paidAt: serverTimestamp()});
      });
    }, form => {
      const refresh = () => {
        for (const [index, row] of rows.entries()) {
          row.input.hidden = method.value === 'equal';
          row.input.disabled = row.input.hidden;
          row.input.step = method.value === 'percentage' ? '0.01' : '1';
          row.input.max = method.value === 'percentage' ? '100' : String(record.amount);
          row.input.setAttribute('aria-label', record.pilotNames[index] + (method.value === 'percentage' ? ' · porcentagem' : ' · valor em CR'));
        }
        try {
          const {shares, reserve} = calculate(new FormData(form));
          for (const [index, row] of rows.entries()) row.output.textContent = currency(shares[index]);
          preview.textContent = 'Pilotos · ' + currency(sum(shares)) + (team ? ' / Caixa · ' + currency(reserve) : '');
        } catch (error) {
          for (const row of rows) row.output.textContent = '—';
          preview.textContent = error.message;
        }
      };
      form.addEventListener('input', refresh);
      refresh();
    });
  }

  function authorize(record) {
    const members = record.teamId ? pilots.filter(pilot => pilot.teamId === record.teamId && !pilot.npc)
      : pilots.filter(pilot => record.pilotIds.includes(pilot.id) && !pilot.npc);
    members.sort((a, b) => a.callsign.localeCompare(b.callsign, 'pt-BR'));
    openForm('Autorizar pagamento', [
      node('p', record.title + ' · Recompensa original ' + (record.originalReward || 'não informada')),
      node('p', 'Pilotos no rateio · ' + (members.map(pilot => pilot.callsign).join(', ') || 'Nenhum')),
      field('Valor autorizado em CR', numericInput('amount', rewardNumber(record.originalReward)))
    ], 'Autorizar', async data => {
      const amount = valueInCredits(data.get('amount'));
      if (!members.length || members.length > MAX_PILOTS) throw new Error('O rateio precisa ter entre 1 e ' + MAX_PILOTS + ' pilotos.');
      const reference = doc(db, 'settlements', record.id);
      const contractReference = doc(db, 'contracts', record.contractId);
      await runTransaction(db, async transaction => {
        const latest = (await transaction.get(reference)).data();
        const contract = (await transaction.get(contractReference)).data();
        if (latest?.status !== 'pending') throw new Error('A solicitação já foi analisada.');
        if (!contract) throw new Error('O contrato não está mais no registro.');
        const profiles = await Promise.all(members.map(pilot => transaction.get(doc(db, 'pilots', pilot.id))));
        if (profiles.some(snapshot => {
          const pilot = snapshot.data();
          return !pilot || pilot.archived || pilot.npc || (latest.teamId && pilot.teamId !== latest.teamId);
        })) throw new Error('A lista de pilotos mudou. Abra a autorização novamente.');
        if (contract.rewardMode === 'competitive') {
          if (contract.financeWinner && contract.financeWinner !== latest.participantKey) {
            throw new Error('Já existe outra equipe ou piloto com pagamento autorizado para este contrato competitivo.');
          }
          transaction.update(contractReference, {financeWinner: latest.participantKey});
        }
        transaction.update(reference, {
          status: 'approved', amount, pilotIds: members.map(pilot => pilot.id),
          pilotNames: members.map(pilot => pilot.callsign), approvedAt: serverTimestamp()
        });
      });
    });
  }

  async function releaseArchivedAcceptance(transaction, latest) {
    const pilotId = latest.pilotIds?.[0];
    if (latest.teamId || latest.pilotIds?.length !== 1 || latest.participantKey !== 'pilot:' + pilotId) {
      throw new Error('Somente o aceite de um piloto independente pode ser removido aqui.');
    }
    const pilot = (await transaction.get(doc(db, 'pilots', pilotId))).data();
    if (pilot && !pilot.archived) throw new Error('Arquive o piloto antes de liberar a vaga.');
    const contractRef = doc(db, 'contracts', latest.contractId);
    const contract = (await transaction.get(contractRef)).data();
    if (!contract?.open) throw new Error('A vaga só pode ser liberada em um contrato aberto.');
    const updates = {};
    if (Object.hasOwn(contract.registrations ?? {}, latest.participantKey)) {
      updates.registrations = {...contract.registrations};
      delete updates.registrations[latest.participantKey];
    }
    if (contract.financeWinner === latest.participantKey) updates.financeWinner = deleteField();
    if (Object.keys(updates).length) transaction.update(contractRef, updates);
  }

  function releaseSlotField() {
    const release = node('input', '', 'finance-release-slot');
    release.type = 'checkbox';
    release.name = 'releaseSlot';
    const label = node('label', '', 'finance-release-label');
    label.append(release, ' Liberar a vaga do piloto arquivado no contrato aberto');
    return label;
  }

  function deletePayment(record) {
    const fields = [node('p', record.title),
      node('p', 'A exclusão é permanente. O pagamento e eventual estorno somem do histórico. Se o pagamento ainda estiver ativo, os créditos serão retirados das contas e do caixa.')];
    if (!record.teamId) fields.push(releaseSlotField());
    openForm('Excluir registro de pagamento', fields, 'Excluir permanentemente', async data => {
      const reference = doc(db, 'settlements', record.id);
      await runTransaction(db, async transaction => {
        const latest = (await transaction.get(reference)).data();
        if (latest?.status !== record.status || !['paid', 'reversed'].includes(latest.status)) {
          throw new Error('O pagamento mudou. Abra o registro novamente.');
        }
        if (data.has('releaseSlot')) await releaseArchivedAcceptance(transaction, latest);
        transaction.delete(reference);
      });
    });
  }

  function changePayment(record, reverse) {
    const fields = [node('p', record.title), field('Motivo', textInput('reason'))];
    if (reverse && !record.teamId) fields.push(releaseSlotField());
    openForm(reverse ? 'Estornar pagamento' : 'Devolver solicitação', fields,
      reverse ? 'Confirmar estorno' : 'Devolver', async data => {
        const reason = data.get('reason').trim();
        if (!reason) throw new Error('Informe o motivo.');
        const reference = doc(db, 'settlements', record.id);
        await runTransaction(db, async transaction => {
          const latest = (await transaction.get(reference)).data();
          if (latest?.status !== (reverse ? 'paid' : 'pending')) throw new Error('A solicitação foi atualizada.');
          if (reverse && data.has('releaseSlot')) {
            await releaseArchivedAcceptance(transaction, latest);
          }
          transaction.update(reference, reverse
            ? {status: 'reversed', reversalReason: reason, reversedAt: serverTimestamp()}
            : {status: 'returned', reason});
        });
      });
  }

  function accountPanel(title, account, allowMovement) {
    const entries = ledger(settlements, movements, account);
    const panel = node('section', '', 'finance-panel');
    const heading = node('div', '', 'finance-panel-heading');
    const copy = node('div');
    copy.append(node('h2', title), node('strong', currency(sum(entries.map(entry => entry.amount))), 'finance-balance'));
    heading.append(copy);
    if (allowMovement) heading.append(button('Registrar entrada ou saída', () => addMovement(account), false));
    const totalContracts = sum(entries.filter(entry => entry.source === 'contract').map(entry => entry.amount));
    const expenses = -sum(entries.filter(entry => entry.source === 'debit').map(entry => entry.amount));
    panel.append(heading, node('p', 'Recebido de contratos · ' + currency(totalContracts) + ' / Despesas · ' + currency(expenses), 'finance-muted'),
      ledgerTable(entries));
    return panel;
  }

  function participantName(record) {
    return record.teamId ? teams.find(team => team.id === record.teamId)?.name ?? record.teamId
      : pilots.find(pilot => pilot.id === record.requestedBy)?.callsign ?? 'Piloto independente';
  }

  function paymentRow(record) {
    const row = node('li');
    const copy = node('div');
    const participant = participantName(record);
    copy.append(node('strong', record.title), node('small', paymentStatus[record.status] + ' · ' + participant));
    copy.append(node('small', 'Recompensa original · ' + (record.originalReward || 'Não informada')));
    if (record.amount != null) copy.append(node('small', 'Valor autorizado · ' + currency(record.amount)));
    if (record.status === 'returned') copy.append(node('small', record.reason));
    if (record.status === 'reversed') copy.append(node('small', record.reversalReason));
    const actions = node('div', '', 'finance-actions');
    if (master && record.status === 'pending') {
      actions.append(button('Autorizar', () => authorize(record), false), button('Devolver', () => changePayment(record, false)));
    }
    if (master && record.status === 'paid') actions.append(button('Estornar', () => changePayment(record, true)));
    if (master && ['paid', 'reversed'].includes(record.status)) actions.append(button('Excluir', () => deletePayment(record)));
    const belongs = identity && record.participantKey === (identity.teamId ? 'team:' + identity.teamId : 'pilot:' + identity.id);
    if (belongs && record.status === 'approved' && canRepresent()) actions.append(button('Dividir recompensa', () => paymentEditor(record), false));
    row.append(copy, actions);

    return row;
  }

  const paymentPanel = node('section', '', 'finance-panel');
  paymentPanel.append(node('h2', master ? 'Solicitações e pagamentos' : 'Recompensas dos contratos'));
  const paymentRecords = pagedRecords(paymentPanel, {
    label: 'Buscar pagamentos por contrato, participante ou situação',
    listClass: 'finance-ledger',
    searchText: record => [record.title, participantName(record), paymentStatus[record.status],
      record.originalReward, record.amount, record.reason, record.reversalReason].filter(Boolean).join(' '),
    renderRow: paymentRow
  });

  function paymentList() {
    const order = {pending: 0, approved: 1, returned: 2, paid: 3, reversed: 4};
    paymentRecords.update([...settlements].sort((a, b) => order[a.status] - order[b.status]
      || (b.requestedAt?.toMillis() ?? 0) - (a.requestedAt?.toMillis() ?? 0)));
    return paymentPanel;
  }

  function adminAccounts() {
    const section = node('section', '', 'finance-panel');
    section.append(node('h2', 'Contas e caixas'));
    for (const pilot of pilots.filter(pilot => !pilot.npc)) {
      const account = {pilotId: pilot.id};
      section.append(accountDetails(pilot.callsign, account));
    }
    for (const team of teams.filter(team => !team.npc)) {
      section.append(accountDetails('Caixa · ' + team.name, {teamId: team.id}, team));
    }
    return section;
  }

  function accountDetails(name, account, team) {
    const entries = ledger(settlements, movements, account);
    const details = node('details', '', 'finance-account');
    details.append(node('summary', name + ' · ' + currency(sum(entries.map(entry => entry.amount)))), ledgerTable(entries));
    if (team) {
      const members = pilots.filter(pilot => pilot.teamId === team.id && !pilot.npc);
      if (members.length) details.append(button('Designar comandante', () => {
        const select = node('select');
        select.name = 'leader';
        select.append(...members.map(pilot => new Option(pilot.callsign, pilot.id)));
        select.value = team.leaderId ?? team.owner ?? '';
        select.required = true;
        openForm('Comandante · ' + team.name, [field('Integrante', select)], 'Designar', async data => {
          const leaderId = data.get('leader');
          const teamReference = doc(db, 'teams', team.id);
          await runTransaction(db, async transaction => {
            const target = (await transaction.get(doc(db, 'pilots', leaderId))).data();
            const latestTeam = (await transaction.get(teamReference)).data();
            if (!target || target.teamId !== team.id || target.npc || target.archived || !latestTeam || latestTeam.npc || latestTeam.archived) {
              throw new Error('O integrante ou a equipe já não está disponível.');
            }
            transaction.update(teamReference, {leaderId});
          });
        });
      }));
    }
    return details;
  }

  function render() {
    if (master) {
      const paymentPanel = paymentList();
      const accounts = adminAccounts();
      if (content.firstElementChild === paymentPanel) content.lastElementChild.replaceWith(accounts);
      else content.replaceChildren(paymentPanel, accounts);
      return;
    }
    const parts = [accountPanel('Conta individual', {pilotId: identity.id}, !identity.npc)];
    if (identity.teamId) parts.push(accountPanel('Caixa coletivo', {teamId: identity.teamId}, canRepresent()));
    parts.push(paymentList());
    content.replaceChildren(...parts);
  }

  status.textContent = '';
  if (master) {
    subscriptions.push(watch('settlement-master', 'settlements'), watch('movement-master', 'creditMovements'));
  } else {
    subscriptions.push(
      watch('settlement-pilot', 'settlements', [where('pilotIds', 'array-contains', identity.id)]),
      watch('movement-pilot', 'creditMovements', [where('pilotId', '==', identity.id)])
    );
    if (identity.teamId) subscriptions.push(
      watch('settlement-team', 'settlements', [where('teamId', '==', identity.teamId)]),
      watch('movement-team', 'creditMovements', [where('teamId', '==', identity.teamId)])
    );
  }
  render();
  return {
    settlementFor, appendContractAction, refresh: render,
    contractPaymentLabel(contractId) { return paymentStatus[settlementFor(contractId)?.status] ?? ''; },
    setRoster(nextTeams, nextPilots) { teams = nextTeams; pilots = nextPilots; render(); },
    close() { for (const stop of subscriptions) stop(); editor.remove(); content.replaceChildren(); }
  };
}
