# Meridian Registry

O mural local abre pelo `index.html`. O terminal de pilotos abre pelo `player.html` via HTTP ou HTTPS.

## Conectar o terminal

1. No Firebase, crie um projeto, registre um aplicativo Web e copie a configuração pública em `js/firebase-config.js`. Esse arquivo recebe a configuração do aplicativo Web, sem chaves de conta de serviço.
2. Habilite o provedor **Anônimo** no Firebase Authentication e crie um banco Firestore em modo de produção.
3. Na pasta do projeto, publique o Hosting e as regras com a Firebase CLI. Use o ID do projeto que você configurou.

```powershell
firebase login
firebase deploy --only hosting,firestore:rules --project SEU_ID_DE_PROJETO
```

## Registrar equipes pelo terminal

Abra `player.html`, clique em **Registrar equipe** e informe o nome da equipe e seu codinome. O nome é único, independentemente de maiúsculas e espaços repetidos. Em **Minha equipe**, o fundador pode gerar e compartilhar um convite. Quem abrir o link só precisa preencher o próprio codinome.

## Preparar a campanha no Firestore

Crie os documentos pelo Console do Firebase, usando os IDs e tipos abaixo. O console permite publicar contratos e boletins e cadastrar equipes e convites manualmente.

| Coleção e ID | Campos |
| --- | --- |
| `teams/autarch-01` | `name` (string), por exemplo `Órbita Cinza` |
| `invites/{código}` | `teamId` (string), por exemplo `autarch-01`, e `active` (boolean) |
| `contracts/estacao-de-fronteira` | `title`, `issuer`, `type`, `brief`, `reward`, `location`, `deadline` (strings) |
| `dispatches/boletim-01` | `title`, `body`, `channel`, `inUniverseDate` (strings), `publishedAt` (timestamp para ordenação) |

Gere um código aleatório por equipe. O ID do documento aceita 16 a 128 caracteres entre letras, números, hífen e sublinhado. Por exemplo, no PowerShell, use `[guid]::NewGuid().ToString("N")`. Compartilhe a URL de Hosting com `/player.html?convite=SEU_CODIGO` ou envie o código em separado. O piloto escolhe o codinome no primeiro acesso. O codinome é único e serve para entrar em qualquer navegador. Desativar um convite bloqueia novas entradas por ele.

Para publicar um contrato, use a coleção `contracts`. Todos os pilotos cadastrados podem ler essa coleção, então mantenha rascunhos e anotações do mestre em outra coleção. Em `type`, use `Convencional`, `Compulsório` ou `Emergencial`. Para um compulsório, `assignedTeam` pode ficar vazio até que uma equipe seja designada; enquanto estiver vazio, nenhum jogador pode aceitá-lo. Para uma oferta convencional, esse campo é opcional. Cada linha de `brief` vira um objetivo numerado. Os campos opcionais `situationTitle`, `situation`, `terms`, `threat`, `crew`, `authority`, `image` (URL HTTPS) e `imageAlt` complementam o dossiê. O booleano `featured` indica destaque no mural.

As regras validam participações por convite e restringem a escrita de pilotos aos próprios cadastros e ao aceite de contratos disponíveis. O aceite usa uma transação e registra o codinome, a equipe e o horário no banco. Os dados locais da demonstração permanecem no navegador onde foram criados. Para disponibilizar esses contratos no terminal, cadastre-os na coleção publicada.

## Ativar o painel do mestre

No Firebase Authentication, mantenha o acesso Anônimo e habilite também **E-mail/senha**. Crie o usuário de mestre com o e-mail interno `amaral@meridian.omni`, defina a senha no Console do Firebase e copie seu UID. No Console do Firestore, crie um documento na coleção `masters` com esse UID como ID. Um campo `role` do tipo string com valor `mestre` serve para identificar o registro. Apenas administradores do projeto Firebase podem conceder esse acesso pelo console.

Depois do deploy, abra `/master-login.html`, informe o usuário **Amaral** e digite a senha cadastrada. O painel pode publicar contratos, registrar NPCs, marcar equipes ou pilotos existentes como NPCs e registrar aceites. Para a RedLine, marque a equipe como NPC antes de escolhê-la na atribuição. Para um NPC independente, crie um piloto sem equipe ou marque um independente existente como NPC.

O horário informado ao publicar usa o fuso do navegador do mestre. O contador usa o relógio do visitante para exibição, e as regras aplicam o horário do servidor aos aceites feitos por jogadores. O limite de vagas é aplicado dentro da transação de aceite. Contratos antigos continuam com o fluxo exclusivo. As inscrições dos contratos novos ficam vinculadas a quem assinou no momento do aceite.

## Login por codinome

Em **Registros existentes** do painel do mestre, clique em **Habilitar login dos pilotos existentes** após publicar esta versão. Isso cria o índice de codinomes e mantém os IDs originais das fichas, das equipes e dos aceites. O painel informa codinomes ambíguos. Resolva os duplicados no Firestore antes de repetir a operação. Se um dos duplicados já tiver um índice, preserve o codinome do piloto referenciado pelo índice e renomeie os demais.

O codinome concede acesso ao perfil de jogo, inclusive à edição e ao aceite. O painel do mestre usa credenciais próprias e autorização na coleção `masters`.

## Mural de contratos

A aba **Disponíveis** exibe as ofertas que o piloto ou sua equipe pode aceitar. O botão de aceite fica no rodapé do dossiê. Ao confirmar, o contrato aparece em **Aceitos**, incluindo os contratos exclusivos, compulsórios e inscrições em contratos abertos. Uma oferta aberta continua disponível para os demais participantes enquanto houver vagas. Na visão do mestre, as abas separam os contratos ainda sem aceite dos que já possuem ao menos um aceite.

## Publicações programadas e arquivamento

Em **Área do mestre** escolha **Publicar agora**, **Salvar rascunho** ou **Programar publicação**. O horário do formulário usa o fuso do navegador. As anotações do mestre ficam em `contractNotes` e a fila em `publicationQueue`. As duas coleções têm acesso exclusivo do mestre.

A rotina `processMeridianPublications` roda a cada minuto. Ela publica a fila e encaminha contratos pagos a **Arquivados** a partir de 12 horas após o último pagamento elegível. Em contratos abertos, espera o fim das inscrições e o pagamento de todos os aceites elegíveis. Em contratos competitivos, considera o vencedor. Desarquivar pelo painel pausa o arquivamento automático. Os pagamentos e estornos seguem disponíveis no Financeiro.

Para habilitar a rotina, o projeto Firebase precisa do plano Blaze com Cloud Functions e Cloud Scheduler. A partir da pasta do repositório, com Node.js 22:

```powershell
npm install --prefix functions
firebase deploy --only functions,hosting,firestore:rules --project meridian-omni
```
