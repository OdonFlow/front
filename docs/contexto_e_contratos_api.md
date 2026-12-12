# OdontoFlow — contexto e contratos para implementação da API

Documento de passagem do front-end para o Codex responsável pelo backend. Descreve a aplicação existente, suas páginas, ações, objetos JSON, permissões e regras. Baseado no código deste repositório em 25/11/2026.

## 1. Instrução para o Codex que implementar a API

Implemente uma API persistente compatível com os contratos deste documento e com os consumidores Axios do front-end. Inspecione a arquitetura do repositório de backend antes de escolher a implementação; este documento não impõe linguagem, framework, ORM, banco ou provedor de autenticação.

Preserve os nomes dos campos, enums, unidades monetárias, caminhos HTTP e formatos de resposta. Implemente autorização no servidor, isolamento por clínica, validações, transações financeiras, auditoria e testes de integração. Não reproduza o armazenamento local, os cookies acessíveis por JavaScript, as credenciais de exemplo ou outras facilidades da demonstração como solução de produção.

O texto distingue:

- **Contrato atual:** dados e comportamento consumidos pelo front-end hoje. Alterações incompatíveis exigem alteração coordenada dos consumidores.
- **Regra existente:** comportamento implementado pelos Models e pela API simulada.
- **Requisito de produção:** responsabilidade do backend real; quando muda um comportamento da simulação, a diferença é explicitada.

O objetivo desta entrega é implementar o backend, sem redesenhar as páginas. Novos endpoints mais granulares podem existir internamente, mas os endpoints de compatibilidade descritos aqui precisam continuar atendendo o front-end.

## 2. Contexto do produto

OdontoFlow é um sistema de operação de clínicas odontológicas com vários profissionais. Conecta recepção, agenda, cadastro de pacientes, prontuários, catálogo de serviços, caixa operacional, repasses e gestão financeira.

O fluxo central é: cadastrar paciente → agendar atendimento → confirmar chegada → chamar para atendimento → registrar evolução/procedimentos → concluir procedimentos → acertar a comanda no caixa → emitir recibo → conferir/fechar turno → consolidar indicadores, despesas e repasses.

Existem três perfis:

| Perfil técnico | Contexto de uso                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `admin`        | Administração da clínica, equipe, permissões, marca, catálogo, configurações e gestão financeira.                          |
| `dentist`      | Agenda própria, atos clínicos, leitura/cadastro de pacientes e consulta dos próprios repasses.                             |
| `receptionist` | Agenda geral, cadastro de pacientes, leitura de prontuários e operação do caixa; despesas limitadas pelo teto configurado. |

A demonstração usa pacientes e movimentos fictícios. Não há cobrança real em bancos, adquirentes ou Pix, envio externo de e-mail, emissão de nota fiscal, validação externa de CRO nem assinatura digital certificada. O caixa registra pagamentos realizados fora do sistema; `pixVerified` representa confirmação manual do operador.

## 3. Integração HTTP e convenções

### 3.1 Transporte e ativação do backend

O cliente central é `src/shared/lib/http/client.ts`: Axios, timeout de 15 segundos e `withCredentials: true`.

```dotenv
VITE_USE_MOCK_API=false
VITE_API_BASE_URL=http://localhost:3000/api
```

Os endereços são ilustrativos. São configurações públicas de build, sem segredos. A URL base padrão é `/api`; todos os caminhos deste documento são relativos a essa base. Exemplo: `GET /users` significa `GET /api/users` quando a base é `/api`. A flag precisa ser a string exata `false`; caso contrário, o adapter local continua ativo. Reinicie/recompile o Vite após alterar essas variáveis.

Se frontend e backend estiverem em origens diferentes, configure CORS para a origem explícita do frontend com credenciais. A aplicação espera autenticação por cookie de sessão; atualmente não configura header Bearer nem busca um token CSRF. Se a estratégia de produção exigir token CSRF, acrescente a integração correspondente no cliente central. Proteja operações com cookie contra CSRF conforme a estratégia de implantação.

### 3.2 Formatos

- JSON em `camelCase`, exceto upload de imagens, que usa `multipart/form-data`.
- IDs são strings opacas. Não assumir que `p12`, `d1`, `shift-demo` ou outros IDs das fixtures existem em produção.
- As respostas são **diretamente o objeto ou array**, sem envelope `{ data: ... }`, `{ items: ... }` ou paginação. A exceção intencional é o login, que responde `{ session: Session }`.
- Coleções vazias são `[]`; prontuário existente sem conteúdo tem arrays vazios e objetos inicializados. Não usar `null` para substituir arrays.
- Propriedades `?` são opcionais e podem ser omitidas no JSON. `logo`, `icon` e `ClinicBranding.updatedAt` admitem `null` explicitamente.
- Datas civis: `YYYY-MM-DD`. Horário de agenda: `HH:mm`. Durações: minutos inteiros.
- Instantes como `paidAt`, `recordedAt`, `openedAt`, `completedAt` e carimbos de autoria são ISO 8601 com timezone; devolver normalmente UTC com `Z`.
- `Session.expiresAt` e instantes da caixa de e-mails demonstrativa usam **epoch em milissegundos**, não segundos.
- Definir um timezone de negócio por clínica no backend. O mock usa a data local do navegador; a API real precisa manter consistência entre agenda, dia do turno, recebimentos e períodos. Introduzir esse timezone no DTO de configurações exige coordenar o contrato, pois hoje ele não tem esse campo.
- Campos `*Cents` são números inteiros de centavos: `18000` significa R$ 180,00. Evitar ponto flutuante no armazenamento/cálculo monetário.
- **Exceção legada:** `Treatment.price` usa reais (`180`), enquanto `Treatment.unitPriceCents` usa centavos (`18000`). A API deve manter os dois coerentes: `round(price * 100) = quantity * unitPriceCents` quando os campos de catálogo estiverem presentes. Não trocar silenciosamente a unidade de `price`.
- Percentuais usam unidades percentuais: `40` significa 40%, `1.8` significa 1,8%; não representar 40% como `0.4`.
- Campos monetários de resultado, lucro, diferenças de fechamento e margens podem ser negativos. Valores de entrada como preço, desconto e contagem não podem ser negativos.
- Strings opcionais de formulários frequentemente chegam como `""`; por exemplo, `ExpenseInput.dentistId` e `serviceId` vazios significam custo geral. Preservar compatibilidade com isso.

### 3.3 Erros e códigos HTTP

O cliente exibe `response.data.message`. Responder, por exemplo:

```json
{ "message": "O dentista ou paciente já tem consulta nesse horário." }
```

Pode haver campos adicionais como `code` e `fieldErrors`, mas a interface atual só consome a mensagem. Não devolver stack trace, detalhes de credenciais ou mensagens de banco.

| Código | Uso                                                                                                                                                              |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200`  | Leituras e alterações bem-sucedidas.                                                                                                                             |
| `201`  | Criação bem-sucedida; o front aceita também outros códigos 2xx com o mesmo corpo.                                                                                |
| `204`  | Exclusão/logout/atividade sem corpo, quando o consumidor não lê a resposta.                                                                                      |
| `400`  | Entrada inválida ou regra de validação.                                                                                                                          |
| `401`  | Sessão ausente, expirada, revogada ou credenciais inválidas.                                                                                                     |
| `403`  | Permissão, escopo ou teto de despesa insuficiente.                                                                                                               |
| `404`  | Recurso inexistente ou invisível no escopo autorizado.                                                                                                           |
| `409`  | Conflito de agenda, duplicidade, revisão desatualizada, baixa concorrente ou estado incompatível.                                                                |
| `429`  | Bloqueio temporário de login/rate limit.                                                                                                                         |
| `507`  | Falha de armazenamento de marca/preferências no mock. Não simular quota de LocalStorage no backend; usar erro real de armazenamento adequado mantendo `message`. |
| `5xx`  | Falha interna/indisponibilidade, sem aplicar parcialmente operações transacionais.                                                                               |

O mock agrupa algumas validações financeiras/gerenciais como 409 e usa 201 até em certos PUTs. A API real pode classificar melhor 400/409 e usar 200 no PUT, mantendo o payload e a mensagem. O cliente trata ambos como sucesso/erro sem depender dessas particularidades.

Uma resposta 401 em endpoints fora de `/auth/` dispara a expiração da sessão no frontend. Evitar usar 401 para conflito de negócio ou falha genérica de infraestrutura.

## 4. Clínica, identidade e permissões

### 4.1 Escopo obrigatório

`Session.clinicId` e o usuário autenticado determinam o contexto. Todas as entidades persistentes precisam pertencer a uma clínica, inclusive pacientes, prontuários, agendamentos, serviços, turnos, recebimentos, despesas, equipe, permissões e marca.

Embora vários DTOs clínicos não tenham `clinicId`, o backend deve manter esse vínculo internamente. Não confiar em `clinicId`, `operatorId`, nomes de operadores, autoria, valores calculados ou IDs de outro usuário enviados pelo cliente. Validar todas as referências cruzadas dentro da clínica antes de executar a operação.

O mock isola marca/preferências por clínica, mas sua base clínica/financeira é majoritariamente um conjunto demonstrativo compartilhado. **Isso não constitui uma implementação multi-tenant de produção.** A API deve fornecer o isolamento real em cada consulta e escrita.

### 4.2 Chaves de permissão e teto estrutural

A política configurável pode restringir permissões dentro do teto do perfil. Não pode ampliá-lo. Administradores mantêm todas as permissões. A sessão retorna o mapa efetivo completo, com booleanos para todas as chaves.

| Permissão            | Admin | Dentista             | Recepção      |
| -------------------- | ----- | -------------------- | ------------- |
| `agenda.view`        | Sim   | Sim                  | Sim           |
| `agenda.all`         | Sim   | Não                  | Sim           |
| `agenda.edit`        | Sim   | Sim, própria agenda  | Sim           |
| `agenda.cancel`      | Sim   | Sim, própria agenda  | Sim           |
| `patients.view`      | Sim   | Sim                  | Sim           |
| `patients.edit`      | Sim   | Sim                  | Sim           |
| `patients.delete`    | Sim   | Não                  | Não           |
| `records.view`       | Sim   | Sim                  | Sim, leitura  |
| `records.edit`       | Sim   | Sim, autoria própria | Não           |
| `finance.view`       | Sim   | Não                  | Sim           |
| `finance.receive`    | Sim   | Não                  | Sim           |
| `finance.receipt`    | Sim   | Não                  | Sim           |
| `finance.expense`    | Sim   | Não                  | Sim, com teto |
| `management.view`    | Sim   | Não                  | Não           |
| `commissions.own`    | Sim   | Sim                  | Não           |
| `services.view`      | Sim   | Sim                  | Sim           |
| `services.edit`      | Sim   | Não                  | Não           |
| `users.manage`       | Sim   | Não                  | Não           |
| `permissions.manage` | Sim   | Não                  | Não           |
| `settings.manage`    | Sim   | Não                  | Não           |

O quadro representa permissões máximas, não concessões garantidas. Um administrador pode desligar ações de dentistas/recepção na matriz. Destino inicial: admin → gestão financeira; dentista → agenda individual; recepção → agenda geral, com alternativas quando a agenda foi desabilitada.

O vínculo `Patient.dentistId` não é, hoje, um filtro de exclusividade dos prontuários: dentistas com `records.view` podem ler os pacientes da clínica. A restrição de agenda própria não deve ser generalizada silenciosamente a todo o cadastro clínico.

### 4.3 Ocultação de dados por perfil

Sem `management.view`, o mock:

- Zera `Receipt.commissionCents`, `commissionRate`, `clinicCents` e os repasses nos itens.
- Zera comissões nos fechamentos e nos recebíveis pendentes; devolve `FinanceConfiguration.dentistRates = {}` no snapshot operacional.
- Retorna `ClinicalService.commissionRate = 0` e omite `Treatment.commissionRate` nos prontuários.
- Preserva no servidor os percentuais históricos ao receber prontuário de um cliente que não os pode consultar.

Manter essas restrições também nas respostas de escrita, estorno e fechamento, não apenas nas listagens. O endpoint de próprios repasses é uma exceção deliberada: o dentista recebe seus próprios valores, nunca os dos colegas. Não expor credenciais, hashes, tokens de sessão ou estrutura de idempotência em respostas de domínio.

`GET /users` e `GET /settings` têm leitura autenticada no contrato atual porque abastecem seletores e o menu. Não exigir `users.manage`/`settings.manage` para essas leituras e quebrar as páginas operacionais. Retornar somente o DTO público necessário e sempre no escopo da clínica.

## 5. Páginas, contexto e ações

Os parâmetros abaixo são da **URL do frontend**, não automaticamente query parameters de API. Listagens de pacientes, usuários/equipe e serviços são carregadas integralmente e filtradas no navegador. Apenas a data da agenda, os filtros da gestão e o intervalo dos próprios repasses são enviados nas consultas correspondentes.

| Página e parâmetros da URL                                                         | Contexto, consultas e ações                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                                                | Resolve a sessão e redireciona ao destino do perfil. Não exige endpoint de dashboard genérico.                                                                                                                                                                                                                                                      |
| `/login?redirect=&reason=`                                                         | Marca pública + login com e-mail, senha e lembrar acesso. `redirect` é caminho local validado; `reason=expired` informa expiração. Usa `GET /public/branding`, `GET /auth/session`, `POST /auth/login`.                                                                                                                                             |
| `/recuperar-senha`                                                                 | Solicita recuperação por e-mail; mostra confirmação genérica e e-mail mascarado. Usa `POST /auth/recovery`.                                                                                                                                                                                                                                         |
| `/redefinir-senha?token=`                                                          | Define senha a partir de convite ou recuperação de uso único. Usa `POST /auth/reset`.                                                                                                                                                                                                                                                               |
| `/emails-demo`                                                                     | Caixa demonstrativa para abrir links de convite/reset. Usa `GET /auth/demo-mailbox`. Recurso de desenvolvimento, não publicar tokens de recuperação em produção.                                                                                                                                                                                    |
| `/agenda?date=&view=all\|individual&dentist=`                                      | Agenda geral/individual, estatísticas do dia, fila e tempo de espera. Lê usuários, pacientes, configurações, serviços e consultas por data. Cria consulta, mostra detalhes, remarca, confirma chegada, chama paciente, conclui, cancela e registra falta. Usa GET/POST/PUT/PATCH de agendamentos. Dentista só altera sua agenda.                    |
| `/pacientes?q=&dentist=&status=all\|active\|inactive`                              | Busca e filtros, cadastro, detalhes, edição, ativação/inativação, exclusão lógica autorizada, abertura de prontuário e contato por WhatsApp. Usa `/patients` e `/users`; excluir é DELETE, inativar é PUT com `active=false`. WhatsApp é link do cliente, sem endpoint de envio.                                                                    |
| `/prontuarios?patient=&tab=evolution\|anamnesis\|treatment\|prescriptions`         | Identificação, alergias e condições, odontograma FDI, evolução com autoria, anamnese, plano de tratamento, prescrição e impressão. GET/PUT do prontuário completo; usuários, pacientes e catálogo como apoio. Concluir procedimento gera elegibilidade de pendência financeira; pagar/estornar atualiza seu status financeiro. Recepção somente lê. |
| `/dentistas`                                                                       | Cards de profissionais e cadastro rápido de dentista por `POST /users`, além de leitura de usuários/pacientes. Criação deve integrar convite e aparecer na equipe/agenda. A gestão completa da conta fica em `/equipe`.                                                                                                                             |
| `/servicos?q=&category=&status=active\|inactive\|all`                              | Catálogo com preço, duração, categoria, repasse e estado. Lista, busca sem distinção de acentos, cadastra, edita e inativa/reativa por PUT. Somente admin escreve. Usa `/services`; não existe DELETE de serviço no cliente.                                                                                                                        |
| `/financeiro?date=&shift=&receipt=`                                                | Caixa operacional e conferência: histórico de turnos, recebimentos, saldo físico, Pix/cartões, sangrias, estornos, abertura e fechamento, recibo e borderô. Lê snapshot `/finance` completo; filtros de data/turno são locais. Atalho de pequena despesa usa `/finance/expenses`.                                                                   |
| `/financeiro/recebimentos?q=&patient=&treatment=&appointment=`                     | Seleciona paciente/pendências/atendimento, monta comanda com vários serviços e executores, altera quantidade/preço com autorização, desconto/cortesia, divide pagamentos e finaliza. Lê `/finance`, `/patients`, `/users`, `/services`; envia `CheckoutInput` a `/finance/checkout`; mostra recibo retornado.                                       |
| `/gestao-financeira?period=&date=&from=&to=&dentists=&services=&methods=&ranking=` | Visão gerencial exclusiva de admin: KPIs, comparativo, meta, tendência, canais, resultado por dentista, ranking de serviços, extratos e despesas. Consulta `/management/dashboard`; cadastra/edita/cancela despesas; grava meta; exporta Excel e gera DRE/PDF no cliente.                                                                           |
| `/meus-repasses?from=&to=`                                                         | Dentista consulta apenas seus recebimentos/repasses por período e extrato. Usa `/commissions/own`; o usuário é resolvido pela sessão, não pelo query parameter.                                                                                                                                                                                     |
| `/equipe?q=&role=all\|admin\|dentist\|receptionist`                                | Lista, filtra, cria, edita, ativa/inativa contas e reenvia convite/reset. Usa `/team` e `/team/:id/reset`. Preserva histórico ao inativar.                                                                                                                                                                                                          |
| `/permissoes?role=admin\|dentist\|receptionist`                                    | Matriz de permissões por perfil, restauração de padrão, timeout de inatividade, teto de despesas da recepção e logs. GET/PUT `/access/policy`, GET `/access/logs`. Restaurar envia a política padrão no mesmo PUT, sem endpoint próprio.                                                                                                            |
| `/configuracoes`                                                                   | Nome, contatos/endereço, expediente e intervalo de agenda. GET/PUT `/settings`; acesso à identidade visual. Configuração de taxas/repasses usa também o contrato `/finance/configuration`, consumido pelo módulo de caixa.                                                                                                                          |
| `/configuracoes/identidade-visual`                                                 | Admin carrega/substitui/remove logo e ícone, personaliza primária/secundária/terciária/hover, fonte e layout padrão. Upload em multipart, prévia local, salvar com revisão, descartar rascunho ou restaurar padrão. Usa `/clinics/:clinicId/branding` e `/assets`.                                                                                  |
| `/sem-acesso` e rota inexistente                                                   | Mensagens de autorização/rota; não exigem endpoints próprios.                                                                                                                                                                                                                                                                                       |

### 5.1 Elementos globais e ações sem escrita no backend

O menu lateral é recolhível no desktop; sua abertura no celular e o recolhimento usam Zustand, sem endpoint. O ícone sol/lua junto ao perfil alterna `preferredLayout` entre `light_sidebar` e `dark_sidebar` por `PUT /profiles/me/preferences`. O frontend não tem mais a faixa superior de perfil/seletor.

O perfil inicia com `preferredLayout='default'`, seguindo o padrão institucional, até fazer escolha pessoal. `highContrastAlerts` permanece no contrato e é respeitado, embora o controle que o editava tenha sido removido junto com a faixa superior.

Marca pública aparece em login/recuperação; marca autenticada em menu, favicon e documentos. PNG/SVG transparentes devem preservar alpha. A interface já removeu a regra de fundo branco sobre logos/ícones do menu escuro. Não achatar o upload contra fundo branco no backend.

Prévia de marca, zoom/seleção do odontograma, abas, busca local, formulários ainda não salvos, cálculos de exibição, navegação, impressão e exportação não são novos recursos REST. Recibos, prescrições, borderôs, DRE e Excel são renderizados a partir dos dados recebidos; não há endpoints atuais de geração de PDF/Excel nem de emissão fiscal.

## 6. Catálogo HTTP completo

Os tipos de entrada/saída estão definidos na seção 10. Campos de IDs no corpo que também aparecem na URL devem coincidir; o servidor usa o recurso da URL e a identidade da sessão como autoridade.

### 6.1 Acesso e segurança

| Método e caminho                                     | Entrada                                                           | Resposta                                   | Autorização e efeito                                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`                                   | `{ email, password, remember }`                                   | `{ session: Session }` + cookie            | Público; cria sessão autenticada. Não devolver `demoSessionId` na API real.                                                                           |
| `GET /auth/session`                                  | —                                                                 | `Session`; 401 sem sessão                  | Resolve clínica, usuário, permissões efetivas e expiração. Não renova atividade apenas por consulta.                                                  |
| `POST /auth/activity`                                | Sem corpo                                                         | `{}` ou 204                                | Renova atividade da sessão válida.                                                                                                                    |
| `POST /auth/logout`                                  | Sem corpo                                                         | `{}` ou 204                                | Revoga a sessão e expira o cookie; operação idempotente recomendada.                                                                                  |
| `POST /auth/recovery`                                | `{ email: string }`                                               | `{ message: string, maskedEmail: string }` | Público; não revela existência da conta; envia e-mail real em produção.                                                                               |
| `POST /auth/reset`                                   | `{ token: string, password: string }`                             | `{ message: string }`                      | Token válido de convite/reset; consome uma vez e revoga sessões anteriores.                                                                           |
| `GET /auth/demo-mailbox`                             | —                                                                 | `AccessMail[]`                             | Somente demonstração/desenvolvimento. O mock permite acesso público; remover/desabilitar essa exposição em produção e ajustar a página demonstrativa. |
| `GET /team`                                          | —                                                                 | `User[]`                                   | `users.manage`.                                                                                                                                       |
| `POST /team`                                         | `TeamInput`                                                       | `User`                                     | `users.manage`; cria conta convidada e envio de ativação.                                                                                             |
| `PUT /team/:id`                                      | `TeamInput`                                                       | `User`                                     | `users.manage`; editar, ativar/inativar, mudar perfil/e-mail com regras de histórico.                                                                 |
| `POST /team/:id/reset`                               | Sem corpo                                                         | `{ message: string }`                      | `users.manage`; reenvia convite se convidado, reset caso já ativado.                                                                                  |
| `GET /access/policy`                                 | —                                                                 | `PolicyResponse`                           | `permissions.manage`.                                                                                                                                 |
| `PUT /access/policy`                                 | `{ role: Role, policy: PermissionSet, settings: AccessSettings }` | `PolicyResponse`                           | `permissions.manage`; altera um perfil e as configurações globais de segurança da clínica.                                                            |
| `GET /access/logs`                                   | —                                                                 | `AccessLog[]`                              | `permissions.manage`; ordem recente primeiro.                                                                                                         |
| `GET /commissions/own?from=YYYY-MM-DD&to=YYYY-MM-DD` | Intervalo inclusivo                                               | `OwnCommissionsResponse`                   | `commissions.own`; sempre filtrar pelo usuário autenticado.                                                                                           |

### 6.2 Cadastros e clínica

| Método e caminho                    | Entrada                                 | Resposta            | Autorização e efeito                                                                                                                  |
| ----------------------------------- | --------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /users`                        | —                                       | `User[]`            | Autenticado; fornece diretório de profissionais da clínica para os seletores.                                                         |
| `POST /users`                       | `Omit<User, 'id'>`                      | `User`              | `users.manage`; caminho legado de cadastro rápido de dentista. Forçar perfil dentista e integrar o mesmo ciclo de convite de `/team`. |
| `GET /patients`                     | —                                       | `Patient[]`         | `patients.view`; excluir registros com exclusão lógica, mas manter inativos para filtros.                                             |
| `POST /patients`                    | `Omit<Patient, 'id'>`                   | `Patient`           | `patients.edit`; cria cadastro e prontuário vazio na mesma transação.                                                                 |
| `PUT /patients/:id`                 | `Patient` (o cliente pode incluir `id`) | `Patient`           | `patients.edit`; edita campos permitidos. Recepção não altera alergias/condições.                                                     |
| `DELETE /patients/:id`              | Sem corpo                               | `{}` ou 204         | `patients.delete`; exclusão lógica, preservando histórico.                                                                            |
| `GET /appointments?date=YYYY-MM-DD` | Data                                    | `Appointment[]`     | `agenda.view`; sem `agenda.all`, retornar somente a agenda do ator.                                                                   |
| `POST /appointments`                | `Omit<Appointment, 'id'>`               | `Appointment`       | `agenda.edit`; validar conflito, expediente, profissional/paciente e serviço.                                                         |
| `PUT /appointments/:id`             | `Appointment`                           | `Appointment`       | Remarcação/alteração por `agenda.edit`; cancelamento/falta exige também a permissão correspondente ao estado enviado.                 |
| `PATCH /appointments/:id`           | `{ status: AppointmentStatus }`         | `Appointment`       | `agenda.edit` ou `agenda.cancel` para `cancelled`/`no-show`. `waiting` registra `arrivedAt` no servidor.                              |
| `GET /records/:patientId`           | —                                       | `MedicalRecord`     | `records.view`; inclui estado financeiro derivado dos tratamentos.                                                                    |
| `PUT /records/:patientId`           | `MedicalRecord` completo                | `MedicalRecord`     | `records.edit`; alterações clínicas, novos registros e conclusão/reabertura de procedimento com regras de integridade.                |
| `GET /settings`                     | —                                       | `ClinicSettings`    | Autenticado; dados da clínica e expediente.                                                                                           |
| `PUT /settings`                     | `ClinicSettings`                        | `ClinicSettings`    | `settings.manage`; não permite trocar a clínica pelo corpo.                                                                           |
| `GET /services`                     | —                                       | `ClinicalService[]` | `services.view`; inclui inativos para histórico/filtros; repasse ocultado/zerado conforme perfil.                                     |
| `POST /services`                    | `ServiceInput`                          | `ClinicalService`   | `services.edit`.                                                                                                                      |
| `PUT /services/:id`                 | `ServiceInput`                          | `ClinicalService`   | `services.edit`; inclui ativação/inativação.                                                                                          |

### 6.3 Caixa e gestão financeira

| Método e caminho                             | Entrada                         | Resposta                     | Autorização e efeito                                                                                                                        |
| -------------------------------------------- | ------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /finance`                               | Sem filtros de API              | `FinanceSnapshot`            | `finance.view`; configuração operacional, turnos, recibos, sangrias, pendências e atendimentos disponíveis para acerto.                     |
| `POST /finance/checkout`                     | `CheckoutInput`                 | `Receipt`                    | `finance.receive`; comanda com múltiplos serviços, pagamento dividido, desconto/cortesia e baixa transacional idempotente.                  |
| `POST /finance/receipts`                     | `PaymentInput`                  | `Receipt`                    | `finance.receive`; baixa legada de um procedimento com um meio de pagamento. Mantida pelo cliente API mesmo com a UI atual usando checkout. |
| `POST /finance/receipts/:id/reversal`        | `{ reason: string }`            | `Receipt` com `reversal`     | `finance.receive`; estorno integral, com auditoria, sem apagar recibo.                                                                      |
| `POST /finance/shifts`                       | `OpenShiftInput`                | `CashShift`                  | `finance.receive`; abre turno do dia corrente.                                                                                              |
| `POST /finance/withdrawals`                  | `WithdrawalInput`               | `CashWithdrawal`             | `finance.receive`; sangria somente da parcela física em dinheiro.                                                                           |
| `POST /finance/shifts/:id/closing`           | `CloseShiftInput`               | `CashShift` com `closing`    | `finance.receive`; conferência e congelamento do turno.                                                                                     |
| `PUT /finance/configuration`                 | `FinanceConfiguration`          | `FinanceConfiguration`       | `settings.manage`; taxas e repasses padrão para cálculos futuros.                                                                           |
| `POST /finance/expenses`                     | `SmallExpenseInput`             | `Expense`                    | `finance.expense`; recepção sujeita ao teto. Grava despesa gerencial geral, sem retirar automaticamente dinheiro da gaveta.                 |
| `GET /management/dashboard`                  | Query de gestão descrita abaixo | `DashboardData`              | `management.view`; agregações calculadas no servidor.                                                                                       |
| `POST /management/expenses`                  | `ExpenseInput`                  | `Expense`                    | `management.view`; cria despesa e atribuições opcionais.                                                                                    |
| `PUT /management/expenses/:id`               | `ExpenseInput`                  | `Expense`                    | `management.view`; edita despesa não cancelada.                                                                                             |
| `POST /management/expenses/:id/cancellation` | `{ reason: string }`            | `Expense` com `cancellation` | `management.view`; cancela sem apagar histórico.                                                                                            |
| `PUT /management/settings`                   | `ManagementSettings`            | `ManagementSettings`         | `management.view`; meta diária, zero para desativar.                                                                                        |

`finance.receipt` governa a ação de emitir/abrir comprovante na interface; a emissão é local. Não existe endpoint de impressão para exigir essa permissão separadamente. No mock, abertura/fechamento, sangria e estorno compartilham `finance.receive`; não inventar chaves novas sem coordenar a matriz e a sessão do frontend.

Query de `GET /management/dashboard`:

| Campo        | Valores/formato                          | Comportamento                                                               |
| ------------ | ---------------------------------------- | --------------------------------------------------------------------------- |
| `period`     | `day`, `week`, `month`, `year`, `custom` | Padrão `month`.                                                             |
| `date`       | Data civil                               | Âncora; padrão hoje.                                                        |
| `from`, `to` | Datas civis inclusivas                   | Usados para `custom`; manter retorno normalizado mesmo nos outros períodos. |
| `dentists`   | IDs separados por vírgula                | Ex.: `dentists=d1,d2`; vazio significa todos.                               |
| `services`   | IDs/chaves separados por vírgula         | Pode incluir chave histórica `legacy:...` presente nas opções.              |
| `methods`    | `cash,debit,credit,pix`, subconjunto     | Vazio significa todos.                                                      |
| `ranking`    | `profit` ou `revenue`                    | Ordenação do ranking; padrão `profit`.                                      |

O objeto `DashboardSearch` no frontend tem arrays; o cliente Axios converte esses três filtros para strings CSV. Normalizar, deduplicar e validar os valores. O normalizador limita as listas a 100 elementos, com até 200 caracteres por item. Não usar filtros como autorização de acesso.

### 6.4 Marca e preferências

| Método e caminho                          | Entrada                              | Resposta         | Autorização e efeito                                                                                        |
| ----------------------------------------- | ------------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /public/branding`                    | Contexto público da clínica          | `ClinicBranding` | Público; resolver tenant pelo domínio/contexto confiável da aplicação, sem expor dados clínicos.            |
| `GET /clinics/:clinicId/branding`         | ID da clínica                        | `ClinicBranding` | Autenticado e mesma clínica da sessão.                                                                      |
| `POST /clinics/:clinicId/branding/assets` | Multipart: `kind=logo\|icon`, `file` | `BrandAsset`     | `settings.manage`, mesma clínica; prepara arquivo para o rascunho, sem alterar imediatamente a marca ativa. |
| `PUT /clinics/:clinicId/branding`         | `BrandingSaveInput`                  | `ClinicBranding` | `settings.manage`, mesma clínica e revisão compatível; aplica a marca.                                      |
| `GET /profiles/me/preferences`            | —                                    | `UserAppearance` | Autenticado, próprio perfil.                                                                                |
| `PUT /profiles/me/preferences`            | `UserAppearance`                     | `UserAppearance` | Autenticado; o cliente envia também `clinicId`/`userId`, que devem coincidir com a sessão.                  |

## 7. Regras de domínio que o backend precisa reproduzir

### 7.1 Autenticação, equipe e auditoria

Login normaliza e-mail; mensagem de credenciais inválidas não distingue conta inexistente, senha errada, conta inativa ou convite não ativado. Cinco falhas consecutivas bloqueiam por 15 minutos; sucesso zera o contador. Sessão sem lembrar: até 24 horas; com lembrar: até 30 dias, sempre sujeita à inatividade. Padrão de inatividade: 60 minutos; configurável entre 1 e 240. O frontend consulta sessão periodicamente e envia atividade com limitação de frequência; o servidor precisa verificar validade e revogação em cada requisição.

Cookie de produção deve ser emitido pelo servidor, com atributos de segurança adequados ao ambiente, e invalidado no logout. Não copiar o `X-Demo-Session`, `demoSessionId` ou cookie JavaScript da simulação como contrato de produção. Persistir hash do token quando aplicável; nunca devolver material de credencial no DTO `User`/`Session`.

Convite/reset: token imprevisível, de uso único, expiração de 30 minutos; novo envio invalida o anterior. Senha de 8 a 128 caracteres, com maiúscula, minúscula e número. Definição da senha ativa o convite, desbloqueia a conta e revoga sessões existentes. Validar consumo concorrente do token atomicamente.

Equipe: nome de 3 a 150 caracteres, e-mail válido até 150, telefone com ao menos 10 dígitos e até 25 caracteres. Dentistas exigem especialidade e CRO com UF (ex.: `CRO-CE 84213`). E-mail e CRO de dentista não podem duplicar outro usuário no escopo definido pela API; na demonstração a verificação é global. Definir unicidade de identidade de login por tenant de forma compatível com a resolução de clínica no login.

O cadastro rápido de `/dentistas` envia `POST /users` com nome, e-mail, especialidade, CRO e `role='dentist'`, sem telefone. O mock preenche um telefone fictício e força `active=true`, mas a API real não deve inventar contato. Para compatibilidade, permitir cadastro convidado sem telefone por esse caminho ou coordenar a inclusão do campo no formulário antes de torná-lo obrigatório. `/team` já envia o telefone e mantém sua validação própria.

Impedir auto-inativação/rebaixamento do administrador e remoção do último administrador ativo e já ativado. Dentista com histórico não muda para outro perfil: inativar preservando histórico. Alterar e-mail exige novo convite; mudar perfil, e-mail ou inativar revoga sessões. Não aceitar troca de vínculo da clínica pelo corpo de `/team` ou `/users`.

Logs registram ator, ação, instante, dispositivo e IP real segundo configuração confiável de proxy. O mock usa IP simulado e retém somente os últimos 500 registros; retenção real deve ser definida no backend. Não transformar o log demonstrativo em armazenamento de senhas/tokens.

### 7.2 Pacientes, agenda e prontuário

Paciente: nome mínimo de 3 caracteres, nascimento válido e não futuro, telefone com DDD (ao menos 10 dígitos), e-mail vazio ou válido, dentista responsável existente. Criação inclui prontuário vazio com `teeth={}`, anamnese inicializada e arrays vazios. Exclusão é lógica: `deletedAt` preenchido e `active=false`. Não destruir evolução, recibos ou referências históricas.

Ao cadastrar paciente pela recepção, alergias/condições são inicializadas vazias; ao editar por esse perfil, preservar os valores clínicos existentes no servidor. A leitura desses alertas continua necessária à recepção.

Agendamento exige paciente ativo, dentista ativo, data/horário válidos, duração mínima de 15 minutos e intervalo dentro do expediente. Validar sobreposição para **o dentista ou o paciente**, na mesma data. Intervalos adjacentes são permitidos. Consultas existentes canceladas ou com falta não bloqueiam horário. O mock possui nuances de estado no PUT; na API real aplicar uma regra consistente para qualquer escrita que passe a ocupar horário.

`serviceId` é opcional. Quando informado, serviço precisa estar ativo e o nome do procedimento vem do catálogo. Sem ele, usar o texto informado ou `Avaliação / A definir`. A duração sugerida pelo catálogo é aplicada pelo formulário, mas não substitui a validação do servidor.

Estados: `confirmed` → confirmado; `waiting` → chegou/aguardando; `in-progress` → em cadeira; `completed` → concluído; `cancelled` → cancelado; `no-show` → faltou. O PATCH atual recebe só um novo status, sem enum de eventos ou tabela rígida completa de transições. Validar enum, permissões, agenda própria e restrições financeiras. A chegada registra `arrivedAt`; a UI destaca a espera a partir de 15 minutos. Não inventar um endpoint para o contador de espera.

Atendimento com recibo ativo não pode ser remarcado nem voltar a outro status antes do estorno. A conclusão do atendimento na agenda, sozinha, não cria uma receita. A conclusão de um **tratamento** torna-o elegível para pendência de recebimento.

O prontuário usa **PUT do agregado completo**, não PATCH de dente/evolução separados. Validar o paciente da URL e todos os itens aninhados. O frontend gera IDs temporários por UUID para novos itens; aceitar esses IDs válidos e estáveis ou implementar um mapeamento coordenado, para não duplicar registros a cada PUT.

Evoluções registradas são imutáveis e não podem desaparecer do array. Novas evoluções recebem assinatura do servidor: nome, CRO, instante e usuário autenticado. Dentista assina com sua identidade, sem poder trocar a autoria pelo body. Admin pode selecionar um dentista ativo com CRO para um ato; o carimbo também registra o ator administrativo em `signature.userId` conforme o comportamento atual. Não confiar em assinatura recebida do cliente.

Ao vincular um novo tratamento a serviço ativo, congelar nome, preço, quantidade, valor unitário e percentual de repasse do catálogo. Edições futuras no catálogo não alteram tratamentos/recibos históricos. Tratamento legado pode ter texto livre, preço em reais e repasse de configuração como fallback.

`paymentStatus` e `receiptId` são derivados de recibo **não estornado** e não podem ser forjados no PUT. Um procedimento pago não pode ser apagado, reaberto nem ter preço, dente, nome, executor, quantidade ou repasse alterados sem estorno prévio. Preservar percentuais ocultados na resposta quando o editor não tem `management.view`.

Odontograma permanente: dentes FDI 11–18, 21–28, 31–38 e 41–48; chaves de `teeth` são strings. Para tratamentos/itens financeiros, `tooth=0` significa sem dente específico. Não há odontograma decíduo implementado.

Prescrição grava medicamento, instruções, data e profissional; a impressão é local. O backend de produção deve validar profissional, autoria e conteúdo, embora o mock não imponha a mesma imutabilidade completa das evoluções a todos os demais campos do agregado.

### 7.3 Catálogo e configurações

Serviço: nome de 3 a 120 caracteres; unicidade com normalização de acentos/caixa; categorias exatamente iguais ao enum; preço de 0 a 100.000.000 centavos; duração de 15 a 480 minutos em passos de 15; repasse finito de 0 a 100%; `active` booleano. Inativar impede novas seleções, preservando histórico. Serviço gratuito pode existir.

Configuração da clínica: nome não vazio, e-mail válido, abertura anterior ao fechamento e intervalo de agendamento de 15, 30 ou 60 minutos. `id` não pode ser usado para trocar a clínica. A grade preserva visualização de consultas existentes fora do novo expediente; isso não autoriza novas marcações fora dele.

Configuração financeira: taxas de débito/crédito e adicional por parcela entre 0 e 100; taxa de crédito em 12 parcelas não pode ultrapassar 100%; repasse padrão de cada dentista mais a maior taxa possível não pode ultrapassar 100%. Configuração nova vale para cálculos futuros; não recalcular recibos emitidos.

### 7.4 Checkout, dinheiro, parcelas e idempotência

`POST /finance/checkout` é o fluxo principal atual. `POST /finance/receipts` permanece como baixa legada, com um procedimento e um meio de pagamento. Não eliminar esse contrato sem remover/coordenar seu consumidor.

Regras do checkout:

1. Validar `requestId` estável (mínimo 8 caracteres no mock), clínica e fingerprint do payload. Mesma chave + mesmo conteúdo retorna o mesmo recibo, inclusive em requisições concorrentes. Mesma chave + conteúdo diferente retorna conflito. Escopar a chave por clínica. Não recriar baixa após estorno ao repetir a chave antiga; novo acerto usa nova chave.
2. Turno existente, aberto e do dia corrente da clínica. Paciente/prontuário devem existir. Atendimento opcional precisa pertencer ao paciente, não estar cancelado, não ser futuro e não ter recibo ativo.
3. `paidAt` precisa estar dentro do turno e não ser futuro; o mock admite a precisão do minuto de abertura para os formulários. O dia do recebimento precisa coincidir com o dia do turno.
4. Até 100 linhas. Chaves de linha e tratamentos não se repetem. Quantidade de 1 a 100; valor unitário inteiro não negativo até 100.000.000 centavos; dente FDI válido ou zero.
5. Linha com `treatmentId` referencia tratamento concluído, pendente e do paciente. Validar executor e dente contra o prontuário. Linha nova referencia serviço ativo e executor da clínica.
6. Desconto, cortesia, alteração de quantidade/preço de pendência ou preço diferente do catálogo requerem `authorizedBy` e justificativa de pelo menos 5 caracteres. O mock aceita qualquer usuário existente como responsável informado. **Em produção, essa seleção não prova autorização:** validar a permissão/identidade do aprovador por um mecanismo real. Não definir unilateralmente novo payload de aprovação sem coordenar o frontend.
7. `grossCents = soma(quantity * unitPriceCents)`; desconto não supera bruto. Cortesia aplica desconto integral. Para total zero, não aceitar pagamentos; para total positivo, a soma de `payments.amountCents` deve ser exatamente o líquido.
8. Até quatro pagamentos, sem repetir modalidade. Cada valor de pagamento é inteiro positivo. Só crédito permite 1 a 12 parcelas; demais usam 1.
9. Dinheiro: `tenderedCents >= amountCents`; troco = entregue − valor alocado em dinheiro. Apenas o valor líquido de dinheiro entra na gaveta. Destino é normalizado para `Gaveta do caixa`, comprovante vazio.
10. Cartões/Pix: exigir `proof` (NSU/código) e `destination`; Pix exige `pixVerified=true`. Não reutilizar comprovante ativo com mesma modalidade/destino no mesmo dia, normalizando espaços e caixa. Estorno preserva o histórico, mas deixa de contar como recebimento ativo.
11. Taxa débito = `debitRate`; crédito = `creditRate + additionalInstallmentRate * (installments - 1)`; dinheiro/Pix = zero. Taxas são calculadas por pagamento, com arredondamento de centavos.
12. Ratear desconto proporcionalmente ao bruto dos itens pelo método dos maiores restos; desempate pela ordem das linhas. A soma dos descontos deve fechar exatamente. Repasse por item = `round(netCents * commissionRate / 100)`; agrupar por executor para exibir totais.
13. Receita líquida do acerto = bruto − desconto. Parcela de cartão não gera várias baixas nem agenda de recebíveis de adquirente: o sistema considera o valor total quitado no acerto. Taxa é provisionada e não representa conciliação bancária real.
14. Resultado da clínica = líquido − taxas − repasses; rejeitar composição em que taxas + repasses superem o líquido.
15. Em **uma transação**, gerar recibo, snapshots de itens/pagamentos, novos tratamentos quando necessário, concluir itens/atendimento, vincular baixa e registrar idempotência. Qualquer falha deixa todos esses recursos sem alteração parcial.

Avaliação gratuita sem linhas é permitida somente com `courtesy=true` e atendimento válido. O mock cria/reutiliza um tratamento zero de avaliação. Retorna recibo de cortesia, `payments=[]`, sem receita, taxa ou repasse. Um pagamento normal totalmente descontado também exige justificativa/autorização, com resultado zero.

`Receipt` conserva campos legados da primeira linha/pagamento além de `items[]` e `payments[]`. Esses campos de topo não representam todos os executores/meios em uma comanda múltipla. Para cálculos, detalhamento e estorno, preferir os arrays; recibos antigos sem arrays são interpretados como uma linha e um pagamento.

Na baixa legada, desconto deve ser **menor** que o valor bruto; cortesia integral é tratada pelo checkout. A proteção contra baixa duplicada precisa existir no banco mesmo para o endpoint legado, que não envia `requestId`.

### 7.5 Estorno, sangria e fechamento

Somente um turno aberto por clínica no comportamento atual. Abertura usa ator autenticado, saldo inicial inteiro não negativo e dia/instante do servidor. Não criar turno a partir de nome/ID de operador escolhido pelo browser.

Turno de dia anterior pode ser conferido e fechado, mas não recebe novos lançamentos, sangrias ou estornos. Após fechado, nenhuma operação deve reescrever o movimento; conservar o snapshot de fechamento.

Estorno exige recebimento existente, não estornado, turno aberto e do dia, justificativa de pelo menos 5 caracteres. Não apagar o recibo: adicionar `reversal` com ator/instante. Reabrir a pendência dos itens e retirar o recebimento das agregações de receita, taxa e repasse. Em pagamento misto, devolver da gaveta somente a parcela alocada em dinheiro, verificando saldo físico suficiente. O sistema não executa automaticamente cancelamento em adquirente/banco.

Sangria: valor positivo, não superior ao saldo físico esperado; destino `safe` ou `bank`; justificativa mínima de 5 caracteres. Não retirar Pix/cartões nem classificar sangria como despesa gerencial.

Fechamento exige contagem das quatro modalidades (`cash`, `debit`, `credit`, `pix`), mesmo quando alguma vale zero, e assinatura textual com ao menos 3 caracteres. Divergência exige justificativa mínima de 5 caracteres.

```text
expected.cash = openingCents + soma(dinheiro líquido ativo) - soma(sangrias)
expected.debit/credit/pix = soma(pagamentos ativos da modalidade)
differences[method] = counted[method] - expected[method]
totalCents = soma(recebimentos líquidos ativos), sem incluir saldo inicial
```

O snapshot de fechamento preserva esperado, contado, diferenças, totais, taxas, repasses e retiradas. `signature` é nome digitado; `operatorName` é o ator autenticado. Assinatura textual não substitui autoria de sessão.

### 7.6 Despesas, DRE, filtros e próprios repasses

Despesa: descrição de 3 a 150 caracteres, categoria válida, data civil válida não futura, valor positivo até 100.000.000 centavos, referência de até 150 caracteres. Dentista/serviço opcionais precisam existir na clínica. Edição não altera criação/ID; cancelamento exige motivo de pelo menos 5 caracteres e mantém auditoria. Despesa cancelada não pode ser editada novamente.

`POST /finance/expenses` grava a mesma entidade gerencial com atribuições vazias. Recepção não pode exceder `Session.receptionExpenseCapCents` (padrão demonstrativo 10.000 centavos por lançamento). Essa despesa **não movimenta a gaveta**; saída física deve usar a operação de sangria aplicável. O endpoint de pequena despesa devolve `Expense`, embora seu consumidor atual tipifique a resposta como `unknown`.

A gestão usa regime de caixa a partir de `paidAt`, excluindo recibos estornados. Não usa a data da consulta como substituta da receita. Períodos inclusivos; semana de segunda a domingo; mês/ano completos. Período customizado: início ≤ fim e até 3.660 dias. Comparativo: mês/ano anteriores completos ou intervalo imediatamente anterior de mesma duração para dia/semana/customizado.

Fórmulas e métricas esperadas:

```text
revenueCents = soma(líquido recebido)
operatingExpensesCents = despesas operacionais alocadas, sem canceladas
totalExpensesCents = operatingExpensesCents + feesCents
profitCents = revenueCents - commissionCents - totalExpensesCents
marginPercent = revenueCents > 0 ? profitCents / revenueCents * 100 : 0
commissionPercent = revenueCents > 0 ? commissionCents / revenueCents * 100 : 0
attendances = quantidade de recibos distintos no escopo
patients = quantidade de pacientes distintos no escopo
ticketCents = attendances > 0 ? round(revenueCents / attendances) : 0
growthPercent = receita anterior > 0 ? variação percentual da receita : null
goalCents = dailyGoalCents * dias úteis de segunda a sexta no período
goalPercent = goalCents > 0 ? revenueCents / goalCents * 100 : 0
```

`attendances` conta recibos, não todos os agendamentos. Cortesias podem contribuir para atendimentos/pacientes e bruto/desconto, mas não para receita/taxas/repasses; quando se filtra uma modalidade, células de cortesia com `method=null` não passam nesse filtro. Meta é institucional, não proporcional aos filtros de dentista/serviço. Dias úteis atuais não descontam feriados nem seguem configuração de expediente.

Pagamentos mistos são desdobrados em células por recibo × item × modalidade, sem duplicar receita, repasse, taxa ou quantidade. Preservar os totais de itens e pagamentos por rateio inteiro: distribuir valores por saldo restante; último meio recebe os restos. Taxas por meio são rateadas pelos líquidos dos itens; desconto e comissão do item são distribuídos entre seus meios de pagamento. O código de referência é `financialCells` em `management/model/dashboard.ts`.

Despesas com tags restringem os itens elegíveis a dentista/serviço. Despesas gerais usam toda receita elegível do período como peso. Ratear antes de aplicar o filtro visual e somar somente as parcelas selecionadas. Sem receita elegível, registrar `unallocatedExpensesCents`; sem filtros, a clínica continua assumindo a despesa integral, inclusive em período sem receita. Com filtros, custos sem receita entram apenas quando as tags correspondem e não há filtro de meio. Despesas canceladas podem aparecer na lista com `allocatedCents=0` para histórico.

`trend.expensesCents` inclui repasses + taxas + despesas operacionais do bucket, diferindo de `totals.totalExpensesCents`, que não inclui repasses. Série diária até 90 dias, mensal para ano ou intervalos maiores. Resultado por dentista distingue `clinicMarginCents = receita - repasse` de lucro após taxas/despesas. Ranking de serviços soma quantidade por par recibo/tratamento distinto, sem multiplicar por pagamentos. Chaves de serviço legado usam `legacy:` + nome normalizado.

Opções de filtros incluem profissionais e serviços históricos/inativos, para permitir consulta de períodos antigos. Ranking por receita ou lucro é decrescente, com desempate por nome. Percentuais/crescimento não devem virar `NaN`/infinito quando não há receita.

Próprios repasses aplicam o filtro `dentistId = session.user.id` no servidor. Retornam linhas agrupadas por recibo/tratamento, ordenadas por data decrescente e número, com canais descritivos; despesas gerenciais são zeradas (`expensesCents=0`) nessa resposta. Não existe ação implementada de pagar/transferir efetivamente o repasse ao dentista: a tela consulta valores apurados.

### 7.7 Marca e preferências

Logo e ícone aceitam PNG/SVG até 2 MiB por arquivo (`2 * 1024 * 1024`). Validar conteúdo real, dimensões, tipo e SVG estático; rejeitar scripts, eventos, entidades e referências externas ativas. A otimização não deve perder pixels/transparência em PNG. Armazenar por clínica, devolver URL utilizável pelo navegador e pelos documentos. O mock retorna data URL; produção pode retornar URL HTTPS versionada de armazenamento/CDN. Evitar exigir um header de autorização impossível de enviar por `<img src>`; usar entrega controlada apropriada.

O upload só prepara o rascunho. O PUT aplica IDs de arquivos pertencentes à clínica; ignorar URLs/metadados arbitrários do body e resolver o ativo autorizado no servidor. Para remover, usar `logo:null`/`icon:null`. Não apagar arquivos ainda usados por documentos ou outra revisão sem política de retenção definida.

Quatro cores HEX de seis dígitos (`#RRGGBB`): primária, hover da primária, secundária e terciária. `hover` não é a secundária. A UI mostra contraste, mas não bloqueia toda paleta de baixo contraste; os botões preenchidos conservam texto branco por decisão do produto. Não impor novos bloqueios silenciosos de contraste que contradigam essa edição atual.

Fonte `compact`=13px, `standard`=14px, `accessible`=16px. Layout `dark_sidebar` escurece o menu, mantendo o canvas claro; não significa uma implementação de dark mode de toda a página.

Primeira leitura de marca: `revision=0`, `updatedAt=null`, configuração padrão abaixo. Cada PUT compara `revision`, incrementa e devolve a marca salva; conflito retorna 409. Preferências pessoais não incrementam a revisão da marca. Criação/migração de uma marca antiga deve acrescentar os novos campos sem perder imagens, cores/fonte anteriores.

```json
{
  "primary": "#0D9488",
  "hover": "#0F766E",
  "secondary": "#1E293B",
  "tertiary": "#F59E0B",
  "defaultLayout": "dark_sidebar",
  "fontScale": "standard",
  "logo": null,
  "icon": null
}
```

Preferência nova: `{ "preferredLayout": "default", "highContrastAlerts": true }`. GET/PUT retornam também `clinicId` e `userId`. Impedir que o PUT escreva preferências de outro perfil/clínica. TanStack Query é a fonte de estado remoto do frontend; LocalStorage é apenas cache rápido por clínica/usuário, não banco de dados da API real.

## 8. Operações transacionais e estrutura persistente sugerida

A estrutura relacional abaixo é uma sugestão de modelagem, **não um novo contrato HTTP**. Escolher nomes físicos e tecnologia conforme o backend existente. Não persistir o objeto demonstrativo `Database` inteiro como única fronteira de autorização.

| Grupo persistente           | Relações e integridade                                                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clínicas e configurações    | Clínica → expediente, taxas, meta, política de acesso, marca versionada.                                                                                         |
| Usuários/perfis/credenciais | Usuário → clínica; papel, convite/ativação, identidade de login, credencial privada, preferências. Sessões e reset tokens separados, revogáveis.                 |
| Pacientes/prontuários       | Paciente → clínica e dentista responsável; prontuário → paciente; dentes/anamnese/evoluções/tratamentos/prescrições → prontuário.                                |
| Serviços e agenda           | Serviço → clínica; consulta → paciente, executor e serviço opcional. Proteger sobreposição em concorrência.                                                      |
| Turnos/recebimentos         | Turno → clínica e operador; recibo → turno/paciente/consulta opcional; itens → tratamentos/executores com snapshots; pagamentos → recibo.                        |
| Idempotência e comprovantes | Chave única por clínica/requestId e fingerprint; impedir duas baixas ativas do mesmo tratamento ou consulta; garantir unicidade de comprovante ativo por escopo. |
| Movimentos e fechamento     | Sangrias → turno; estorno → recibo; fechamento imutável → turno. Um turno aberto por clínica.                                                                    |
| Despesas                    | Despesa → clínica e dentista/serviço opcionais; cancelamento preserva criação e auditoria.                                                                       |
| Arquivos de marca           | Ativo → clínica; tipo/mime/dimensões/tamanho/URL e estado preparado/aplicado.                                                                                    |
| Auditoria                   | Eventos com clínica/ator/instante; rastrear alterações relevantes sem expor credenciais.                                                                         |

Transações obrigatórias: paciente + prontuário inicial; usuário + convite/revogação; consumo de reset + senha + revogação; checkout completo + idempotência; estorno e liberação de pendências; verificação de saldo + sangria; validação + snapshot de fechamento; compare-and-swap de revisão da marca. Proteger contra duas requisições que leiam o mesmo estado e tentem modificá-lo simultaneamente.

O PUT integral do prontuário ainda não envia revisão/ETag. Não exigir `If-Match` sem alterar o frontend. Implementar validação/atualização transacional e uma política explícita de concorrência; uma evolução para controle otimista exige mudança coordenada do DTO/consumidor, em vez de aceitar perda silenciosa de atos clínicos concorrentes.

## 9. Exemplos completos de escrita

IDs abaixo são ilustrativos e devem existir na mesma clínica da sessão. Datas/instantes precisam ser ajustados ao dia/turno real durante os testes.

### 9.1 Paciente e consulta

```http
POST /patients
Content-Type: application/json
```

```json
{
  "name": "Paciente Exemplo",
  "birthDate": "1990-06-12",
  "email": "paciente@example.com",
  "phone": "85999991234",
  "responsible": "",
  "insurance": "Particular",
  "dentistId": "dentista-1",
  "lastVisit": "",
  "active": true,
  "allergies": "Penicilina",
  "conditions": ""
}
```

```http
POST /appointments
Content-Type: application/json
```

```json
{
  "patientId": "paciente-1",
  "dentistId": "dentista-1",
  "date": "2026-11-25",
  "time": "09:00",
  "duration": 30,
  "procedure": "Profilaxia e Limpeza",
  "status": "confirmed",
  "serviceId": "servico-limpeza",
  "reason": "Consulta de rotina"
}
```

### 9.2 Comanda de R$ 400 com Pix e cartão

Serviços/executores devem existir. Sem desconto/alteração de preço, não é necessária autorização excepcional. `amountCents` é o valor líquido alocado na modalidade, não o valor entregue com troco.

```http
POST /finance/checkout
Content-Type: application/json
```

```json
{
  "requestId": "checkout-exemplo-0001",
  "patientId": "paciente-1",
  "shiftId": "turno-1",
  "lines": [
    {
      "key": "linha-1",
      "serviceId": "servico-limpeza",
      "dentistId": "dentista-1",
      "tooth": 0,
      "quantity": 1,
      "unitPriceCents": 18000
    },
    {
      "key": "linha-2",
      "serviceId": "servico-restauracao",
      "dentistId": "dentista-2",
      "tooth": 16,
      "quantity": 1,
      "unitPriceCents": 22000
    }
  ],
  "payments": [
    {
      "method": "pix",
      "amountCents": 15000,
      "tenderedCents": 15000,
      "installments": 1,
      "proof": "PIX-EXEMPLO-001",
      "destination": "Conta da clínica",
      "pixVerified": true
    },
    {
      "method": "credit",
      "amountCents": 25000,
      "tenderedCents": 25000,
      "installments": 2,
      "proof": "NSU-EXEMPLO-001",
      "destination": "POS Recepção",
      "pixVerified": false
    }
  ],
  "discountCents": 0,
  "courtesy": false,
  "authorizationReason": "",
  "authorizedBy": "",
  "paidAt": "2026-11-25T14:00:00.000Z"
}
```

Resultado esperado com ambos os serviços a 40% de repasse: bruto/líquido de 40.000 centavos; comissão total de 16.000. Com crédito base 3,5% e adicional de 0,5% por parcela adicional: taxa de 4% sobre 25.000 = 1.000; Pix sem taxa; parte da clínica 23.000. A resposta completa é `Receipt`, com snapshots em `items[]` e `payments[]`. Para recepção, os campos de comissão/margem são ocultados ou zerados conforme seção 4.3.

### 9.3 Preferência pessoal

```http
PUT /profiles/me/preferences
Content-Type: application/json
```

```json
{
  "clinicId": "clinica-1",
  "userId": "usuario-1",
  "preferredLayout": "light_sidebar",
  "highContrastAlerts": true
}
```

A resposta possui a mesma estrutura normalizada. Clínica/usuário são validados contra a sessão. Não aceitar que trocar esses campos edite outro perfil.

## 10. Estruturas dos objetos públicos

As definições TypeScript seguintes expressam o JSON consumido pelo frontend; não obrigam que o backend use TypeScript. Tipos de transporte adicionais usados nos exemplos (`PolicyResponse`, próprios repasses e pequena despesa) foram explicitados a partir dos retornos atuais. Modelos privados de credenciais, sessões armazenadas e banco demonstrativo não são DTOs públicos.

### 10.1 Identidade e acesso

```ts
export type Role = "admin" | "dentist" | "receptionist";

export type Permission =
  | "agenda.view"
  | "agenda.all"
  | "agenda.edit"
  | "agenda.cancel"
  | "patients.view"
  | "patients.edit"
  | "patients.delete"
  | "records.view"
  | "records.edit"
  | "finance.view"
  | "finance.receive"
  | "finance.receipt"
  | "finance.expense"
  | "management.view"
  | "commissions.own"
  | "services.view"
  | "services.edit"
  | "users.manage"
  | "permissions.manage"
  | "settings.manage";

export type PermissionSet = Record<Permission, boolean>;

export interface AccessSettings {
  idleMinutes: number;
  receptionExpenseCapCents: number;
}

export interface Session {
  clinicId: string;
  user: User;
  permissions: PermissionSet;
  expiresAt: number;
  idleMinutes: number;
  receptionExpenseCapCents: number;
}

export interface AccessLog {
  id: string;
  at: string;
  email: string;
  userId?: string;
  action: string;
  ip: string;
  device: string;
}

export interface TeamInput {
  name: string;
  email: string;
  phone: string;
  role: Role;
  cro: string;
  specialty: string;
  active: boolean;
}

export interface PolicyResponse {
  policy: Record<Role, PermissionSet>;
  settings: AccessSettings;
}
```

### 10.2 Pacientes, agenda e prontuário

```ts
export interface User {
  clinicId?: string;
  id: string;
  name: string;
  email: string;
  role: "admin" | "dentist" | "receptionist";
  phone?: string;
  active?: boolean;
  invited?: boolean;
  specialty: string;
  cro: string;
}

export interface Patient {
  deletedAt?: string;
  id: string;
  name: string;
  birthDate: string;
  email: string;
  phone: string;
  responsible: string;
  insurance: string;
  dentistId: string;
  lastVisit: string;
  active: boolean;
  allergies: string;
  conditions: string;
}

export type AppointmentStatus =
  "confirmed" | "waiting" | "in-progress" | "completed" | "cancelled" | "no-show";

export interface Appointment {
  id: string;
  patientId: string;
  dentistId: string;
  date: string;
  time: string;
  duration: number;
  procedure: string;
  status: AppointmentStatus;
  arrivedAt?: string;
  serviceId?: string;
  reason?: string;
}

export type ToothStatus = "healthy" | "restoration" | "endo" | "extraction" | "crown" | "implant";

export interface Evolution {
  signature?: { name: string; cro: string; at: string; userId: string };
  id: string;
  patientId: string;
  dentistId: string;
  date: string;
  description: string;
}

export interface Treatment {
  id: string;
  patientId: string;
  tooth: number;
  procedure: string;
  price: number;
  completed: boolean;
  dentistId?: string;
  completedAt?: string;
  paymentStatus?: "pending" | "paid";
  receiptId?: string;
  serviceId?: string;
  quantity?: number;
  unitPriceCents?: number;
  commissionRate?: number;
  appointmentId?: string;
}

export interface Prescription {
  id: string;
  patientId: string;
  date: string;
  medication: string;
  instructions: string;
  dentistId: string;
}

export interface Anamnesis {
  patientId: string;
  complaint: string;
  medications: string;
  previousSurgery: string;
  notes: string;
}

export interface ClinicSettings {
  id?: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  openingTime: string;
  closingTime: string;
  slotDuration: number;
}

export interface MedicalRecord {
  patientId: string;
  teeth: Record<string, ToothStatus>;
  anamnesis: Anamnesis;
  evolutions: Evolution[];
  treatments: Treatment[];
  prescriptions: Prescription[];
}
```

### 10.3 Catálogo

```ts
export const serviceCategories = [
  "Clínica Geral",
  "Ortodontia",
  "Estética",
  "Cirurgia",
  "Implantodontia",
] as const;

export type ServiceCategory = (typeof serviceCategories)[number];

export interface ClinicalService {
  id: string;
  name: string;
  category: ServiceCategory;
  priceCents: number;
  durationMinutes: number;
  commissionRate: number;
  active: boolean;
}

export type ServiceInput = Omit<ClinicalService, "id">;
```

### 10.4 Caixa e checkout

```ts
export type PaymentMethod = "pix" | "debit" | "credit" | "cash";

export interface FinanceConfiguration {
  debitRate: number;
  creditRate: number;
  additionalInstallmentRate: number;
  dentistRates: Record<string, number>;
}

export interface Receivable {
  treatmentId: string;
  patientId: string;
  patientName: string;
  dentistId: string;
  dentistName: string;
  procedure: string;
  tooth: number;
  grossCents: number;
  commissionRate: number;
  serviceId?: string;
  quantity?: number;
  unitPriceCents?: number;
}

export interface PaymentInput {
  treatmentId: string;
  shiftId: string;
  method: PaymentMethod;
  discountCents: number;
  tenderedCents: number;
  installments: number;
  proof: string;
  destination: string;
  paidAt: string;
  pixVerified: boolean;
}

export interface PaymentTotals {
  settledCents: number;
  changeCents: number;
  feeCents: number;
  commissionCents: number;
  clinicCents: number;
  feeRate: number;
}

export interface Receipt extends Receivable, PaymentTotals {
  id: string;
  number: string;
  shiftId: string;
  method: PaymentMethod;
  discountCents: number;
  tenderedCents: number;
  installments: number;
  proof: string;
  destination: string;
  paidAt: string;
  recordedAt: string;
  operatorId: string;
  operatorName: string;
  reversal?: { reason: string; at: string; operatorId: string; operatorName: string };
  items?: ReceiptLine[];
  payments?: ReceiptPayment[];
  appointmentId?: string;
  courtesy?: boolean;
  authorizationReason?: string;
  authorizedBy?: string;
  authorizedByName?: string;
}

export interface ReceiptLine extends Receivable {
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  netCents: number;
  commissionCents: number;
}

export interface PaymentPartInput {
  method: PaymentMethod;
  amountCents: number;
  tenderedCents: number;
  installments: number;
  proof: string;
  destination: string;
  pixVerified: boolean;
}

export interface ReceiptPayment extends PaymentPartInput {
  feeRate: number;
  feeCents: number;
  changeCents: number;
}

export interface CheckoutLineInput {
  key: string;
  treatmentId?: string;
  serviceId?: string;
  dentistId: string;
  tooth: number;
  quantity: number;
  unitPriceCents: number;
}

export interface CheckoutInput {
  requestId: string;
  patientId: string;
  appointmentId?: string;
  shiftId: string;
  lines: CheckoutLineInput[];
  payments: PaymentPartInput[];
  discountCents: number;
  courtesy: boolean;
  authorizationReason: string;
  authorizedBy: string;
  paidAt: string;
}

export type MethodAmounts = Record<PaymentMethod, number>;

export interface CashWithdrawal {
  id: string;
  shiftId: string;
  amountCents: number;
  destination: "safe" | "bank";
  reason: string;
  at: string;
  operatorName: string;
}

export interface CashShift {
  id: string;
  date: string;
  openedAt: string;
  operatorId: string;
  operatorName: string;
  openingCents: number;
  closing?: {
    at: string;
    operatorName: string;
    signature: string;
    expected: MethodAmounts;
    counted: MethodAmounts;
    differences: MethodAmounts;
    reason: string;
    totalCents: number;
    feesCents: number;
    commissionCents: number;
    withdrawnCents: number;
  };
}

export interface FinanceData {
  configuration: FinanceConfiguration;
  shifts: CashShift[];
  receipts: Receipt[];
  withdrawals: CashWithdrawal[];
}

export interface FinanceSnapshot extends FinanceData {
  pending: Receivable[];
  appointments?: Appointment[];
}

export interface OpenShiftInput {
  openingCents: number;
}

export interface WithdrawalInput {
  shiftId: string;
  amountCents: number;
  destination: "safe" | "bank";
  reason: string;
}

export interface CloseShiftInput {
  shiftId: string;
  counted: MethodAmounts;
  reason: string;
  signature: string;
}
```

### 10.5 Gestão financeira

```ts
export const periodKeys = ["day", "week", "month", "year", "custom"] as const;

export type PeriodKey = (typeof periodKeys)[number];

export interface DashboardSearch {
  period: PeriodKey;
  date: string;
  from: string;
  to: string;
  dentists: string[];
  services: string[];
  methods: PaymentMethod[];
  ranking: "profit" | "revenue";
}

export interface DateRange {
  from: string;
  to: string;
}

export const expenseCategories = ["fixed", "supplies", "laboratory", "other"] as const;

export type ExpenseCategory = (typeof expenseCategories)[number];

export interface ExpenseInput {
  description: string;
  category: ExpenseCategory;
  date: string;
  amountCents: number;
  dentistId: string;
  serviceId: string;
  reference: string;
}

export interface Expense extends ExpenseInput {
  id: string;
  createdAt: string;
  updatedAt: string;
  operatorName: string;
  cancellation?: { at: string; reason: string; operatorName: string };
}

export interface ManagementSettings {
  dailyGoalCents: number;
}

export interface IndicatorTotals {
  grossCents: number;
  discountsCents: number;
  revenueCents: number;
  commissionCents: number;
  feesCents: number;
  operatingExpensesCents: number;
  totalExpensesCents: number;
  profitCents: number;
  marginPercent: number;
  commissionPercent: number;
  attendances: number;
  patients: number;
  ticketCents: number;
}

export interface FinancialCell {
  key: string;
  receiptId: string;
  receiptNumber: string;
  date: string;
  paidAt: string;
  patientId: string;
  patientName: string;
  treatmentId: string;
  dentistId: string;
  dentistName: string;
  serviceKey: string;
  serviceName: string;
  method: PaymentMethod | null;
  proof: string;
  installments: number;
  quantity: number;
  grossCents: number;
  discountCents: number;
  revenueCents: number;
  commissionCents: number;
  feeCents: number;
  expenseCents: number;
}

export interface DentistResult {
  id: string;
  name: string;
  attendances: number;
  patients: number;
  revenueCents: number;
  commissionCents: number;
  commissionPercent: number;
  clinicMarginCents: number;
  feesCents: number;
  expensesCents: number;
  profitCents: number;
}

export interface ServiceResult {
  key: string;
  name: string;
  quantity: number;
  revenueCents: number;
  commissionCents: number;
  feesCents: number;
  expensesCents: number;
  profitCents: number;
  revenuePercent: number;
}

export interface ChannelResult {
  method: PaymentMethod;
  revenueCents: number;
  feeCents: number;
  percent: number;
  transactions: number;
}

export interface TrendPoint {
  key: string;
  label: string;
  revenueCents: number;
  expensesCents: number;
  profitCents: number;
}

export interface ExpenseAllocation {
  expense: Expense;
  allocatedCents: number;
}

export interface DashboardData {
  search: DashboardSearch;
  range: DateRange;
  previousRange: DateRange;
  totals: IndicatorTotals;
  previous: IndicatorTotals;
  growthPercent: number | null;
  goalCents: number;
  goalPercent: number;
  settings: ManagementSettings;
  dentists: DentistResult[];
  services: ServiceResult[];
  channels: ChannelResult[];
  trend: TrendPoint[];
  details: FinancialCell[];
  expenses: ExpenseAllocation[];
  unallocatedExpensesCents: number;
  options: { dentists: { id: string; name: string }[]; services: { id: string; name: string }[] };
}
```

### 10.6 Marca institucional

```ts
export type FontScale = "compact" | "standard" | "accessible";

export type AssetKind = "logo" | "icon";

export type LayoutMode = "light_sidebar" | "dark_sidebar";

export interface BrandAsset {
  id: string;
  url: string;
  name: string;
  mime: "image/png" | "image/svg+xml";
  size: number;
  originalSize: number;
  width: number;
  height: number;
}

export interface BrandingInput {
  primary: string;
  hover: string;
  secondary: string;
  tertiary: string;
  defaultLayout: LayoutMode;
  fontScale: FontScale;
  logo: BrandAsset | null;
  icon: BrandAsset | null;
}

export interface ClinicBranding {
  clinicId: string;
  clinicName: string;
  config: BrandingInput;
  revision: number;
  updatedAt: string | null;
}

export interface BrandingSaveInput extends BrandingInput {
  revision: number;
}
```

### 10.7 Preferências pessoais

```ts
export interface AppearanceInput {
  preferredLayout: LayoutMode | "default";
  highContrastAlerts: boolean;
}

export interface UserAppearance extends AppearanceInput {
  clinicId: string;
  userId: string;
}
```

### 10.8 Extrato de repasses e pequena despesa

```ts
export interface CommissionStatementRow {
  key: string;
  date: string;
  receiptNumber: string;
  patientName: string;
  serviceName: string;
  dentistName: string;
  quantity: number;
  grossCents: number;
  discountCents: number;
  revenueCents: number;
  commissionCents: number;
  feesCents: number;
  expensesCents: number;
  channels: string[];
}
export interface OwnCommissionsResponse {
  rows: CommissionStatementRow[];
  revenueCents: number;
  commissionCents: number;
}
export interface SmallExpenseInput {
  description: string;
  amountCents: number;
  date: string;
  category: ExpenseCategory;
  reference: string;
}
```

### 10.9 E-mail demonstrativo (somente desenvolvimento)

```ts
export interface AccessMail {
  id: string;
  to: string;
  name: string;
  kind: "invitation" | "reset";
  token: string;
  expiresAt: number;
  usedAt?: number;
  createdAt: number;
}
```

## 11. Cache e atualização esperada pelo frontend

O backend responde ao estado confirmado da operação, incluindo IDs e campos calculados, para que a UI possa atualizar seu cache. Não responder apenas `{ success: true }` nas mutações que esperam entidade.

| Recurso            | Chaves de Query relevantes                         | Efeito de negócio                                                                                             |
| ------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Diretório e equipe | `['users']`, `['access', 'team']`                  | Novo dentista deve aparecer em seletores, agenda e equipe; mudança de perfil/sessão deve refletir permissões. |
| Pacientes          | `['patients']`                                     | Criação/edição/inativação/exclusão aparecem em listagens; criação já permite buscar prontuário.               |
| Agenda             | `['appointments', date]`                           | Criar/remarcar/status refletem imediatamente a fila e os indicadores do dia.                                  |
| Prontuário         | `['records', patientId]`                           | Salvar devolve autoria/financeiro atualizados; conclusão afeta pendências.                                    |
| Caixa e gestão     | `['finance']` e prefixo `['finance', ...]`         | Checkout, estorno, sangria, fechamento e despesas atualizam consultas financeiras relacionadas.               |
| Gestão             | `['finance', 'management', search]`                | Filtros determinísticos, totais reconciliados com caixa e histórico.                                          |
| Próprios repasses  | `['finance', 'commissions', 'own', search]`        | Novas baixas/estornos afetam o repasse do executor autenticado.                                               |
| Marca              | `['branding', clinicId]`, `['branding', 'public']` | Salvar devolve revisão nova; leitura pública precisa refletir a identidade institucional.                     |
| Aparência          | `['appearance', clinicId, userId]`                 | PUT confirma preferência; falha permite rollback da alteração otimista.                                       |

São chaves internas do frontend, não tabelas ou endpoints extras. A aplicação não usa WebSocket atualmente; sessão/marca têm consultas periódicas e outros módulos refazem consultas após mutações/foco conforme configuração. Não exigir canal em tempo real para a primeira integração.

Troca de usuário limpa o cache de consultas. Como várias chaves clínicas não incluem a clínica, uma futura troca de tenant sem logout exigirá limpar/escopar esses caches no frontend. Não servir dados de uma clínica pela sessão de outra para compensar esse detalhe.

## 12. Limites da demonstração e mudanças que exigem coordenação

1. **Não há paginação no cliente atual.** Arrays completos abastecem filtros e seletores. Se a API adotar paginação, ajustar `.api`, Query e ViewModels conjuntamente; não trocar silenciosamente `Patient[]` por `{ items, total }`.
2. **Não há exclusividade do prontuário pelo dentista responsável.** O filtro de agenda própria não restringe toda a base clínica. Uma política diferente exige revisão do produto e da autorização.
3. **Não há implementação real de aprovação excepcional no checkout.** `authorizedBy` é a seleção de um responsável, não assinatura ou sessão desse aprovador. Implementar verificação efetiva sem confiar nesse ID isolado.
4. **O mock aceita o prontuário inteiro e tem validações clínicas parciais.** Validar todos os objetos aninhados, autoria, IDs e integridade no backend real. Proteger contra substituição/perda concorrente de evoluções.
5. **Alguns IDs são gerados pelo frontend.** Evoluções, tratamentos, prescrições, chaves de comanda e `requestId` precisam de semântica estável. Não duplicar um item já salvo em um novo PUT.
6. **Login multiclínica não tem `clinicId` no body.** Resolver a clínica por domínio/contexto confiável ou definir identidade de e-mail globalmente única. Adicionar seletor de clínica exige extensão coordenada de login/rotas.
7. **Arquivos do mock são data URLs.** Produção precisa validar/processar/armazenar arquivos de verdade; manter `BrandAsset` e o fluxo preparar→aplicar, URLs acessíveis às imagens e alpha preservado.
8. **Caixa de e-mails demonstrativa expõe tokens para teste.** Desabilitar em produção; envio de convite/reset é responsabilidade do backend. A página `/emails-demo` também deve ser removida ou condicionada ao ambiente de demonstração.
9. **`checkoutRequests` é privado.** O mock o mantém dentro de `FinanceData` e pode espalhá-lo no snapshot. Não devolver esse mapa/fingerprints na API de produção; o campo é opcional e não é usado pela UI. A definição pública na seção 10 o omite deliberadamente.
10. **Não existem endpoints de reabrir turno, apagar recebimento, pagar repasse, nota fiscal, cobrança automática, confirmação Pix por webhook ou emissão de PDF.** Não tratá-los como funcionalidades já solicitadas pelo frontend.
11. **Aparência tem histórico de UI.** A faixa superior foi removida; tema é alternado no menu. O contrato continua aceitando `default` e `highContrastAlerts`, embora nem todas as opções tenham controle visível atualmente.
12. **Mock não é banco nem fronteira de segurança.** Retirar `VITE_USE_MOCK_API` da operação real é necessário, mas não substitui autorização e persistência do servidor.

## 13. Ordem sugerida de implementação

1. Fundamentos: contratos, migrações, escopo de clínica, respostas de erro e cliente de integração.
2. Autenticação/sessão, política efetiva, equipe, convite/reset real e auditoria.
3. Marca pública/autenticada e preferências, para o shell e login abrirem corretamente.
4. Configurações, diretório, pacientes com prontuário inicial, catálogo e agenda.
5. Prontuário, autoria, snapshots de catálogo e proteção de tratamentos pagos.
6. Turnos e checkout transacional/idempotente; estorno, sangria e fechamento.
7. Despesas, agregações gerenciais, próprios repasses e consistência dos documentos do frontend.
8. Desabilitar a demonstração e validar os fluxos reais em desktop/celular com os três perfis.

## 14. Critérios de aceite para a API

- Todos os endpoints de produção deste documento existem, respeitam tipos, corpos e contexto de permissão.
- Login devolve cookie e `{ session }`; sessão retorna epoch em milissegundos, permissões efetivas e tenant correto; logout/inativação/reset revogam acesso.
- Qualquer tentativa de usar IDs de outra clínica falha sem vazar dados.
- Cadastro de paciente permite abrir imediatamente prontuário vazio; exclusão lógica preserva histórico.
- Agenda impede concorrência de paciente/profissional e limita dentista à própria agenda.
- Recepção lê alertas/prontuário, mas não escreve atos clínicos ou lê comissões alheias/DRE.
- Evoluções não podem ser alteradas/excluídas/forjadas; assinatura vem do servidor.
- Catálogo alterado não reescreve os snapshots de tratamentos e recibos existentes.
- Duas chamadas de checkout iguais, inclusive concorrentes, geram um recibo; repetição com outra composição conflita; baixa legada também não duplica tratamento pago.
- Pagamento misto preserva centavos, descontos, comissões e taxas; valores de exibição reconciliam com o caixa e a gestão.
- Cortesia não gera receita/taxa/repasse; retorno tem arrays/tipos esperados.
- Estorno reabre pendências, preserva auditoria e respeita devolução de dinheiro; turno fechado bloqueia alterações; turno antigo só pode ser fechado.
- Teto de despesa é aplicado no servidor; despesas/sangrias permanecem conceitos distintos.
- Filtros gerenciais, período anterior, meta, cortesia, prejuízo e períodos sem receita devolvem valores coerentes, sem `NaN` e sem duplicar quantidades por pagamento.
- Marca respeita ownership, revisão e transparência; preferências são isoladas por usuário/clínica.
- Erros de validação/negócio não aplicam alterações parciais e devolvem `message` compreensível.
- Modo real funciona com `VITE_USE_MOCK_API=false`, sem depender de LocalStorage, cookie demo, IDs de fixtures ou senha padrão.

Os testes atuais do front (`tests/*.test.ts`) demonstram regras esperadas, mas muitos executam funções e o adapter local; **não provam que a API real funciona**. Criar testes HTTP/integrados no backend e validar o frontend contra ele. `scripts/check-browser.mjs` usa seletores e fixtures com premissas de demonstração; adaptar seed/ambiente para reaproveitá-lo no backend real. Não executar contra base clínica real com operações destrutivas de teste.

## 15. Fontes de referência no repositório

| Conteúdo                                     | Local                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rotas e parâmetros do frontend               | `src/app/router/router.tsx`                                                                                                                            |
| Cliente, erro HTTP e adapter de demonstração | `src/shared/lib/http/client.ts`, `src/shared/lib/http/mockAdapter.ts`                                                                                  |
| DTOs clínicos e requisições                  | `src/features/clinic/model/types.ts`, `clinic.api.ts`, `validation.ts`                                                                                 |
| Acesso, permissões e autorização             | `src/features/access/model/types.ts`, `access.api.ts`, `access.rules.ts`, `authorization.ts`, `access.mock.ts`, `access.dispatcher.ts`                 |
| Catálogo e snapshots                         | `src/features/services/model/types.ts`, `services.api.ts`, `services.rules.ts`, `services.mock.ts`                                                     |
| Contratos e regras do caixa                  | `src/features/finance/model/types.ts`, `finance.api.ts`, `finance.rules.ts`, `finance.mock.ts`                                                         |
| Checkout, arredondamento e idempotência      | `src/features/finance/model/checkout.rules.ts`, `checkout.mock.ts`                                                                                     |
| Gestão, períodos e despesas                  | `src/features/management/model/types.ts`, `management.api.ts`, `dashboard.ts`, `periods.ts`, `expense.rules.ts`, `management.mock.ts`, `statements.ts` |
| Marca, arquivos e preferências               | `src/features/branding/model/`, `src/features/appearance/model/`                                                                                       |
| Ações de cada página                         | `src/features/*/viewmodel/` e `src/features/*/view/`                                                                                                   |
| Inventário funcional complementar            | `docs/funcionalidades_frontend.md`                                                                                                                     |
| Contexto operacional e integração            | `README.md`                                                                                                                                            |

Em caso de evolução do código após este documento, conferir o consumidor `.api.ts` e os tipos atuais antes de implementar. Registrar divergências e coordenar alterações incompatíveis, em vez de copiar limitações do mock ou inventar contratos que as páginas ainda não consomem.
