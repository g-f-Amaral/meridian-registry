const key = 'meridian-demo-1';
const sample = {id:'fronteira',title:'Estação de Fronteira',issuer:'IPS-N',model:'Corporativo',type:'Convencional',location:'Estação de Fronteira',deadline:'A combinar',reward:'Créditos e apoio operacional',brief:'Restabelecer contato com a estação, procurar sobreviventes, recuperar os registros e avaliar a reativação das instalações.',terms:'Transporte, reconhecimento prévio, prioridade de reparos, extração e bônus por resgate podem ser negociados.'};

const read = () => JSON.parse(localStorage.getItem(key) ?? JSON.stringify([sample]));
const save = contracts => localStorage.setItem(key, JSON.stringify(contracts));

const companyKey = key + '-companies';
const readCompanies = () => JSON.parse(localStorage.getItem(companyKey) ?? '[]');

const saveCompanies = companies => localStorage.setItem(companyKey, JSON.stringify(companies));

const readPilot = () => localStorage.getItem(key + '-pilot') ?? '';

const savePilot = pilot => localStorage.setItem(key + '-pilot', pilot);
