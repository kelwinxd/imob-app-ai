# Staging com recibo — documentação do sistema

Estado do código em 18/11/2026 (commit `f0c0df7`). Este documento descreve **o que está implementado hoje**: funcionalidades, regras de negócio, dados e rotas. O porquê das decisões está no [plano técnico](PLANO-TECNICO.md) e no [planejamento](Staging%20com%20recibo%20—%20planejamento%20do%20projeto.md); como rodar está no [README](README.md). A seção final lista o que falta para fechar o MVP.

---

## 1. Visão geral

App para corretores fazerem staging virtual (decoração por IA) de fotos de imóveis vazios, com comprovação:

- **Selo** gravado na foto dizendo o que foi adicionado pela IA.
- **Página pública** (`/i/:slug`) com a marca do corretor, dados do anúncio e as fotos decoradas, acessível por link e QR code.
- **Trava de estrutura** que reprova ou marca para revisão variações em que a IA mexeu em paredes, janelas, portas etc.
- **Dossiê PDF** com hashes SHA-256 dos originais e das finais, prompts, modelos, vereditos e o hash do registro de eventos encadeado.

Regra central: **a IA só gera as fotos e dá sugestões (cômodo, trava). Selo, página, QR, dossiê e registro são código determinístico.**

### Peças

| Pacote | Papel |
| --- | --- |
| `apps/api` | Express + Drizzle (Postgres) + pg-boss (fila). Rotas REST, jobs, página pública em HTML do servidor |
| `apps/web` | Vite + React 19 + Tailwind + React Query. Painel do corretor (mobile-first) |
| `packages/core` | Lógica reaproveitada pela API e pelo script: IA (OpenAI), prompt, geração, trava, selo, formatos de portal, página pública, dossiê, cadeia de hashes |
| `packages/shared` | Enums, regras e schemas zod usados pelo front e pela API |
| `packages/core/prompts/templates.json` | Instruções versionadas (versão atual `v5`) |
| `scripts/concierge` | CLI da etapa 0: mesmo resultado a partir de uma pasta de fotos, sem o app |

### Infra em desenvolvimento

- Postgres 17 via `docker compose` na porta **5440**.
- API na **4600**; web na **5300**. O Vite repassa `/api` e `/i/` para a API.
- Arquivos em disco em `data/storage/` (`LocalStorage`). A interface `Storage` está pronta para um S3/R2, mas ainda não existe essa implementação.
- O worker roda **no mesmo processo** da API (`RUN_WORKER=true`), com concorrência `WORKER_CONCURRENCY` (padrão 2, máx. 8). `src/worker.ts` permite rodá-lo separado.
- `AI_MOCK=true` (`npm run dev:mock`) simula a IA sem gastar créditos; o front mostra um aviso quando está simulado.

---

## 2. Conceitos

| Conceito | No código | O que é |
| --- | --- | --- |
| Usuário | `users` | Corretor com e-mail e senha. Não existe conta/equipe: cada usuário vê só os próprios dados |
| Minha marca | `company_profiles` | Nome da empresa, cor, logo, WhatsApp, telefone, CRECI |
| Imóvel | `properties` | Título + dados do anúncio (finalidade, preço, área, quartos, banheiros, vagas, bairro, cidade, descrição) |
| Foto | `photos` | Foto original enviada, com cópias de trabalho, visualização e miniatura, hash e cômodo |
| Decoração | `stagings` | Uma "versão" decorada do imóvel: estilo, padrão, cores, referências, pedido livre, quais fotos entram. Um imóvel pode ter várias, cada uma com seu link público |
| Geração | `generations` | Uma chamada de geração para uma foto numa decoração (prompt, modelo, tamanho, entrada exata) |
| Variação | `variations` | Cada imagem gerada (1 a 3 por geração), com o veredito da trava |
| Final | `staging_photos.final` | Variação escolhida já com selo, mais os arquivos de cada portal |
| Evento | `audit_events` | Registro só de inserção, encadeado por hash, **por imóvel** |

---

## 3. Fluxo do corretor

### 3.1 Conta e marca

1. **Cadastro** (`/cadastro`): nome, e-mail e senha (mín. 8 caracteres). O login já é feito na hora.
2. **Login** (`/login`): sessão em cookie `imob_sid` httpOnly, válida por 30 dias.
3. **Minha marca** (`/perfil`): nome da empresa (obrigatório), cor (hex), WhatsApp e telefone (DDD + número, 10 a 13 dígitos), CRECI e logo (PNG/JPG/WEBP, até 2 MB, convertido para PNG). O perfil conta como "completo" quando está salvo e tem WhatsApp ou telefone.
   - Sem perfil salvo, a página pública usa o nome do usuário e a cor padrão `#8a5a2b`.

### 3.2 Imóvel (`/imoveis/:id`), em 3 passos

1. **Fotos**: upload em lote. Cada foto é guardada, a IA sugere o cômodo e aponta alertas de privacidade. O corretor confirma ou corrige o cômodo.
2. **Anúncio**: preço, finalidade (venda/aluguel), área, quartos, banheiros, vagas, bairro, cidade, descrição.
3. **Decorações**: lista em cards; criar, abrir, excluir.

### 3.3 Decoração (`/imoveis/:id/decoracoes/:stagingId`), em 3 passos

1. **Estilo**: estilo, padrão, até 3 cores de móveis, até 4 imagens de referência de móveis, pedido livre opcional (até 300 caracteres) e quais fotos decorar.
2. **Escolha**: gerar de 1 a 3 variações por foto; ver o veredito da trava e os detalhes; escolher uma variação por foto; refazer fotos específicas.
3. **Publicar**: prévia da página ao lado, tema da página (automático/claro/escuro), publicar, depois baixar QR, dossiê e ZIPs por portal. Um switch liga e desliga o link público sem apagar nada.

---

## 4. Regras de negócio

### 4.1 Fotos

- Formatos aceitos: **JPG, PNG, WEBP**. HEIC é recusado com a orientação de converter para JPG.
- Até **20 fotos por imóvel** e **25 MB por foto**.
- O **original é gravado byte a byte** e relido para conferir o SHA-256. Ele nunca é alterado.
- Derivados: `working.png` (orientada, sem EXIF/GPS, usada na IA), `view.jpg` (1600 px) e `thumb.jpg` (640 px).
- Após o upload, a foto fica `classifying` e entra na fila `photo-classify`.
- **Classificação (IA de visão)** devolve: cômodo, confiança, ocupado, pessoas, documentos/telas, objetos pessoais, observação.
  - O cômodo sugerido vira o `roomConfirmed` inicial, se o corretor ainda não tiver escolhido um.
  - Se falhar, a foto fica `failed`. O corretor pode tentar de novo ou simplesmente escolher o cômodo, e aí ela passa a `ready`.
  - Não é possível mudar o cômodo enquanto a foto ainda está `classifying`.
- **Alertas exibidos**: confiança < 0,6 ("confirme o cômodo"), cômodo já mobiliado (remoção de móveis não suportada), pessoas, documentos/telas legíveis, objetos pessoais.
- **Inclusão padrão numa decoração**: a foto entra marcada se **não** estiver ocupada, **não** tiver pessoas e **não** tiver documentos/telas.
- Cômodos: sala, quarto, cozinha, banheiro, sala de jantar, varanda, escritório, área de serviço, outro.

### 4.2 Decoração: opções

- Estilos: moderno, escandinavo, clássico, industrial, minimalista, praiano.
- Padrões: econômico, médio, alto. O padrão limita o tipo de móvel no prompt.
- Cores de móveis: 11 opções, no máximo 3.
- Referências: até 4 imagens (convertidas para JPG de 1280 px), enviadas ao modelo junto com a foto.
- Uma foto só pode ser marcada se for **elegível**: `ready` e com cômodo confirmado.
- Nome padrão: "Decoração N".

### 4.3 Pedido livre: três barreiras

1. **Regras fixas** (`instructionRuleViolation`, no front e na API), que recusam:
   - verbo de mudança perto de um elemento fixo (parede, janela, porta, piso, teto, bancada, armário embutido, revestimento, vista…). "Sofá encostado na parede" passa; "derrube a parede" não;
   - pessoas ou animais ("mesa para 4 pessoas" é permitido);
   - textos, logos, contatos, URLs;
   - tentativas de "ignorar as instruções";
   - mudanças de luz, horário ou clima.
2. **Revisão por IA** (`reviewInstruction`) quando o texto muda: se a IA disser que está fora do escopo, devolve 422 com o motivo. Se a revisão falhar, também recusa (422), porque não aceita sem revisar.
3. No prompt, o pedido vai entre aspas angulares, sem quebras de linha, e as **regras de preservação vêm por último** para prevalecer sobre ele. Depois da geração, a trava de estrutura ainda roda.

### 4.4 Geração

- Exige estilo e padrão definidos e nenhuma foto do imóvel ainda em classificação.
- Sem `photoIds`, gera só as fotos que **precisam**: marcadas e sem geração atual, com falha, ou cuja geração atual foi feita com outro estilo, padrão, cômodo, cores, pedido ou conjunto de referências. Se nada precisar, devolve 409 `NOTHING_TO_GENERATE`.
- 1 a 3 variações (padrão 3). **Uma chamada por variação**, cada uma com uma disposição de móveis diferente (3 layouts no template).
- **Tamanho**: mesma proporção da foto, lado maior de 1536 px (lados múltiplos de 16). A entrada exata enviada ao modelo é guardada com o hash.
- **Geração parcial**: se parte das chamadas falha, as que deram certo são aproveitadas e a foto mostra um aviso ("1 de 3 variações não foram geradas…").
- Escolha padrão: a primeira variação não reprovada.
- Gerar de novo zera o estado de publicação da decoração (`publishState = none`), e ela precisa ser publicada de novo.
- Erros da OpenAI são traduzidos para mensagens legíveis (`describeAiError`), e o request id é logado.
- Enquanto alguma foto está gerando, não dá para mudar o visual (estilo, padrão, cores, pedido, referências) nem excluir a decoração.

### 4.5 Trava de estrutura (`trava-v2`)

O veredito final de cada variação é o **pior** entre duas camadas:

| Camada | Como | Resultado |
| --- | --- | --- |
| Visão (`VISION_MODEL`) | Compara original × gerada: paredes, janelas, portas, piso, teto, perspectiva, luz natural; lista `itens_adicionados` | aprovado / revisar / reprovado |
| Bordas (sem IA) | Correlação dos mapas de borda na faixa superior da imagem | `≥ 0,55` aprovado, abaixo disso **revisar** (nunca reprova) |

- **Reprovada**: não pode ser escolhida (422 `VARIATION_REJECTED`) nem publicada.
- **Revisar**: pode ser escolhida só com confirmação explícita (`confirmReview`). A confirmação fica registrada no evento e no dossiê.
- O limiar de 0,55 **ainda não foi calibrado** com imóveis reais.

### 4.6 Publicação

- Só é permitida com status `choosing`, `published` ou `publish_failed`, ou seja, todas as fotos marcadas geradas e **uma variação escolhida para cada foto**.
- Roda na fila `staging-publish` (concorrência 1). Para cada foto:
  - selo composto na variação escolhida → `final.jpg` com SHA-256;
  - 5 formatos de portal, todos com selo: Zap e Viva Real (1920×1440), OLX (1600×1200), Instagram feed (1080×1350) e stories (1080×1920), estes dois com fundo desfocado. **As dimensões são provisórias.**
- Fotos que estavam publicadas e foram desmarcadas perdem o `final`.
- Gera o QR (600 px) do link público.
- **Verifica a cadeia de eventos** do imóvel antes do dossiê; se estiver quebrada, a publicação falha.
- Gera o dossiê PDF, grava o SHA-256 dele e registra o evento `dossie`.
- O slug é aleatório, com 10 caracteres de um alfabeto sem ambíguos, e **é mantido** nas republicações: o QR impresso continua válido.
- Mudar a inclusão de uma foto, escolher outra variação ou gerar de novo volta a decoração para "não publicada", e ela precisa ser publicada de novo.

**Texto do selo:** `Móveis ilustrativos (IA): sofá, tapete e plantas · dominio/i/slug`. Até 4 itens; com mais, usa "e outros". Sem itens: "Decoração ilustrativa (IA)".

### 4.7 Página pública `/i/:slug`

- HTML renderizado no servidor, `X-Robots-Tag: noindex`, sem login.
- Mostra marca (logo, nome, cor, WhatsApp, telefone, CRECI), dados do anúncio e **apenas as fotos decoradas com selo**. As originais **não** aparecem na página: ficam só no dossiê (a coluna `page_compare` foi removida na migração `0005_sem_antes_depois`).
- Marca e dados do anúncio são lidos **na hora**: editar o perfil ou o anúncio atualiza a página sem publicar de novo. As fotos só mudam ao republicar.
- **Link desativado** (`publicEnabled = false`): a página responde 404 com uma tela "indisponível" com a marca, e fotos e logo também param de abrir. Ligar e desligar gera eventos.
- Há uma **prévia autenticada** (`/api/stagings/:id/preview`) com as variações escolhidas, mesmo antes de publicar.

### 4.8 Dossiê PDF

Capa com imóvel, decoração, estilo, padrão, link e QR. Para cada foto:

- miniatura e SHA-256 do original, nome do arquivo, data de recebimento, dimensões e presença de EXIF;
- cômodo sugerido × confirmado;
- final com selo e o SHA-256 dela;
- modelo, qualidade, tamanho, versão das instruções e prompt completo (com as cores e os hashes das referências);
- veredito da trava com os detalhes, as outras variações e os vereditos delas;
- se o operador confirmou uma revisão.

Ao final vai o **hash do último evento** da cadeia (`auditHead`).

### 4.9 Registro de eventos (cadeia de hashes)

- Uma cadeia por imóvel. Cada evento guarda `ts`, `action`, `payload` (texto exato), `prev_hash` e `hash`.
- Um lock na linha do imóvel serializa eventos simultâneos.
- Ações registradas: `receber_foto`, `classificar`, `criar_decoracao`, `gerar`, `escolher_variacao`, `publicar_foto`, `pagina_publica`, `dossie`, `ativar_pagina`, `desativar_pagina`, `excluir_decoracao`.

### 4.10 Exclusões

- **Excluir decoração**: bloqueado enquanto ela está gerando ou publicando. Apaga do banco (em cascata) os arquivos da decoração (finais, portais, QR, dossiê, referências) e as gerações dela. Registra `excluir_decoracao`. O link público deixa de existir.
- **Excluir imóvel**: bloqueado se alguma decoração estiver gerando ou publicando. **Apaga tudo de forma definitiva, inclusive originais, dossiês e a cadeia de eventos.**
- Não existe exclusão nem reordenação de foto individual.

### 4.11 Segurança

- Senhas com argon2. No login com e-mail inexistente, um hash fictício é verificado para o tempo de resposta não revelar quais e-mails têm conta.
- O cookie guarda um token aleatório; o banco guarda só o SHA-256 dele. Sessões expiradas são limpas a cada novo login.
- Rate limit de 30 tentativas por 15 minutos em cadastro e login.
- Helmet, JSON até 100 kB, toda entrada validada com zod, IDs validados como UUID.
- Todo recurso é filtrado pelo dono (`userId`) por join até o imóvel.
- A chave da OpenAI fica só no servidor.

### 4.12 Jobs interrompidos

- Cada fila tem um tempo máximo por job: classificar 5 min, gerar 10 min, publicar 10 min. Se o processo morre no meio, o pg-boss libera o job depois desse prazo.
- A cada 30 s, o worker procura fotos `classifying`, fotos de decoração `generating` e decorações `publishing` sem nenhum job vivo (`created`, `retry` ou `active`) na fila. Uma linha só vira `failed` se aparecer órfã em **duas varreduras seguidas**, para não derrubar uma geração que acabou de ser gravada e ainda vai ser enfileirada.
- Mensagens mostradas: "a análise foi interrompida…", "A geração foi interrompida… Gere esta foto de novo.", "A publicação foi interrompida… Publique de novo.". A partir daí valem os caminhos normais de nova tentativa, e o slug é mantido na republicação.

### 4.13 Créditos e pagamento

**Regras**
- **1 crédito libera 1 imóvel.** O débito acontece na **primeira geração** do imóvel, antes de enfileirar qualquer chamada à IA. Sem saldo, a API responde 402 `PAYMENT_REQUIRED` e nada é gerado. Depois de liberado (`properties.unlocked_at`), novas decorações e gerações daquele imóvel não cobram.
- Se a primeira geração falhar, o imóvel continua liberado e o corretor tenta de novo sem pagar outra vez.
- Conta nova ganha `SIGNUP_BONUS_CREDITS` (padrão 1). A migração `0007` deu o mesmo bônus às contas existentes e liberou os imóveis que já tinham gerado.
- O saldo nunca é guardado: é a soma de `credit_ledger` (`bonus_cadastro`, `compra`, `estorno`, `liberar_imovel`). Os índices únicos parciais impedem crédito duplicado por pagamento e débito duplicado por imóvel. Um lock na linha do usuário serializa débitos simultâneos (testado: duas gerações ao mesmo tempo com 1 crédito → uma passa e a outra recebe 402).
- Pacotes (`CREDIT_PACKAGES`, **preços provisórios**): Avulso, 1 crédito, R$ 39; Corretor, 5 créditos, R$ 149; Imobiliária, 25 créditos, R$ 599. O valor e os créditos ficam gravados no pedido.
- Estados do pagamento: `pending` → `approved` | `rejected` | `cancelled`, e `approved` → `refunded` (estorno ou chargeback lança créditos negativos; o saldo pode ficar negativo). Um aprovado nunca volta para pendente ou recusado; estorno é final. Valor divergente do pedido não libera créditos.
- O evento `liberar_imovel` entra na cadeia de eventos do imóvel.

**Arquitetura (Strategy)** em `apps/api/src/features/billing/`:

| Arquivo | Papel |
| --- | --- |
| `gateways/payment-gateway.ts` | Interface `PaymentGateway`: `createCheckout`, `parseWebhook`, `getPayment`, `findPayment` |
| `gateways/mercadopago.gateway.ts` | Checkout Pro via **Orders API** (`POST /v1/orders`, `GET /v1/orders/{id}`), Pix e cartão, validação da assinatura `x-signature` (HMAC-SHA256) do evento `order`, mapeamento de status (`processed` = aprovado). A Preferences API não é usada: o Mercado Pago a marca como descontinuada |
| `gateways/mock.gateway.ts` | Provedor falso: página `/pagamento/simulado/:id` com Aprovar/Recusar. Proibido em produção |
| `gateways/index.ts` | Registro das estratégias, escolhida por `PAYMENT_PROVIDER`. Provedor novo = 1 classe + 1 linha aqui |
| `billing.service.ts` | Checkout, sincronização e webhook; só conhece a interface |
| `credits.service.ts` | Livro-caixa: saldo, bônus e débito por imóvel |

**Fluxo:** o corretor escolhe o pacote → é criado um pedido `pending` → o navegador vai para o checkout do provedor → o provedor devolve para `/creditos?pagamento=<id>` → a tela consulta `POST /billing/payments/:id/sync` a cada 2,5 s por até 2 min. Em paralelo, o webhook `POST /api/billing/webhook/:provider` (sem login, com assinatura conferida) faz o mesmo. Nos dois caminhos **o status é relido do provedor**, nunca aceito do corpo da notificação, e aplicar o mesmo pagamento duas vezes não muda nada.

**Configurar o Mercado Pago:**
1. No [painel de integrações](https://www.mercadopago.com.br/developers/panel/app), crie uma aplicação **Checkout Pro** com tipo de API **Orders**. O nome não importa para o código.
2. Copie o **Access Token de teste** (começa com `APP_USR`) para `MP_ACCESS_TOKEN`.
3. Em **Configuração de Webhooks** (chave Teste/Produção), cadastre `https://<domínio>/api/billing/webhook/mercadopago` com o evento **Order (Mercado Pago)** e copie a assinatura secreta para `MP_WEBHOOK_SECRET`. A URL do webhook vem do painel, não do código.
4. Teste com o **comprador de teste** (Contas de teste → Comprador), em aba anônima, com cartão de teste (ex.: Mastercard 5480 8328 0103 3311, CVV 123, 11/30). O nome do titular `APRO` (CPF 12345678909) aprova e `OTHE` recusa.

O retorno automático só funciona em https. Para testar no computador, use um túnel (`cloudflared tunnel --url http://localhost:5300`) e coloque o endereço dele em `PUBLIC_BASE_URL`; o Vite já aceita `*.trycloudflare.com` e `*.ngrok-free.app`. Sem túnel, o crédito entra pela consulta da tela de retorno. O e-mail da conta do app não é enviado ao Mercado Pago: quem paga se identifica na página dele.

---

## 5. Estados

**Foto**: `classifying` → `ready` | `failed`.

**Imóvel** (derivado): `draft` (sem fotos) · `processing` (alguma classificando) · `ready`.

**Foto na decoração**: `pending` → `generating` → `generated` | `failed`.

**Decoração** (derivado, em `deriveStagingStatus`):

```
draft ──(estilo+padrão)──► ready ──gerar──► generating ──► choosing ──publicar──► publishing ──► published
                                                              ▲                        └──► publish_failed
                                                              └──── qualquer mudança volta para choosing
```

---

## 6. Modelo de dados

| Tabela | Principais campos |
| --- | --- |
| `users` | id, name, email (único), password_hash |
| `sessions` | id (sha256 do token), user_id, expires_at |
| `company_profiles` | user_id (PK), company_name, brand_color, whatsapp, phone, creci, logo_key |
| `properties` | id, user_id, title, description, purpose, price, bedrooms, bathrooms, parking_spots, area_m2, neighborhood, city |
| `photos` | id, property_id, position, source_name, original/working/view/thumb_key, sha256, dimensões originais, exif_present, status, error, classification (jsonb), room_confirmed |
| `stagings` | id, property_id, name, style, standard, furniture_colors, custom_instructions, page_theme, public_enabled, publish_state, publish_error, slug (único), published_at, qr_key, dossier_key, dossier_sha256, audit_head |
| `staging_references` | id, staging_id, key, sha256 |
| `staging_photos` | (staging_id, photo_id), include, status, error, current_generation_id, chosen_variation_id, review_confirmed, final (jsonb) |
| `generations` | id, staging_id, photo_id, model, quality, size, template_version, room, style, standard, options, prompt, input_key, input_sha256, usage |
| `variations` | id, generation_id, photo_id, index, key, preview_key, sha256, verdict, check (jsonb), edge_score |
| `audit_events` | id, property_id, ts, action, payload (texto), prev_hash, hash |
| `payments` | id, user_id, provider, checkout_ref, provider_payment_id, package_id, credits, amount_cents, status, raw, approved_at |
| `credit_ledger` | id, user_id, delta, reason, payment_id, property_id |

`properties` também tem `unlocked_at` (quando o crédito do imóvel foi debitado).

As migrações (`apps/api/drizzle/`) são aplicadas automaticamente quando a API sobe. A fila pg-boss usa o schema `pgboss` no mesmo banco.

---

## 7. API

Tudo sob `/api` exige sessão, exceto `/api/health` e `/api/auth/register|login|logout`.

| Método | Rota | Função |
| --- | --- | --- |
| GET | `/api/health` | `{ ok, aiMock }` |
| POST | `/api/auth/register` · `/login` · `/logout` | Conta e sessão |
| GET | `/api/auth/me` | Usuário atual |
| GET / PUT | `/api/profile` | Ler / salvar marca |
| GET / POST / DELETE | `/api/profile/logo` | Logo |
| GET / POST | `/api/properties` | Listar / criar imóvel |
| GET / PATCH / DELETE | `/api/properties/:id` | Detalhe / editar anúncio / excluir |
| POST | `/api/properties/:id/photos` | Upload (multipart `photos`) |
| PATCH | `/api/photos/:id` | Confirmar cômodo |
| POST | `/api/photos/:id/classify` | Refazer a classificação que falhou |
| GET | `/api/photos/:id/thumb` · `/view` | Imagens |
| POST | `/api/properties/:id/stagings` | Criar decoração |
| GET / PATCH / DELETE | `/api/stagings/:id` | Detalhe / editar opções, tema, link / excluir |
| GET | `/api/stagings/:id/preview` | Prévia HTML da página |
| PATCH | `/api/stagings/:id/photos/:photoId` | Marcar/desmarcar foto |
| POST / GET / DELETE | `/api/stagings/:id/references[/:refId]` | Referências de móveis |
| POST | `/api/stagings/:id/generate` | `{ variations?, photoIds? }` |
| POST | `/api/stagings/:id/photos/:photoId/choose` | `{ variationId, confirmReview? }` |
| GET | `/api/variations/:id/preview` · `/image` | Variações |
| GET | `/api/stagings/:id/photos/:photoId/final` | Final com selo |
| POST | `/api/stagings/:id/publish` | Publicar |
| GET | `/api/stagings/:id/downloads/dossier.pdf` · `qrcode.png` · `portals/:portal.zip` | Downloads |
| GET | `/api/billing` | Saldo, pacotes e compras |
| POST | `/api/billing/checkout` | `{ packageId }` → `{ payment, checkoutUrl }` |
| GET / POST | `/api/billing/payments/:id` · `/:id/sync` | Pedido / consultar o provedor agora |
| POST | `/api/billing/payments/:id/simulate` | `{ status }`: só com o provedor simulado |
| POST | `/api/billing/webhook/:provider` | Notificação do provedor (sem login) |
| GET | `/i/:slug` · `/i/:slug/logo.png` · `/i/:slug/img/:photoId/decorada.jpg` | Página pública |

Erros sempre no formato `{ error: { code, message, details? } }`, com mensagens em português.

---

## 8. Configuração (`.env`)

| Variável | Padrão | Uso |
| --- | --- | --- |
| `OPENAI_API_KEY` | — | Obrigatória fora do modo simulado |
| `IMAGE_MODEL` | `gpt-image-2` | Geração |
| `VISION_MODEL` | `gpt-5.4-mini` | Classificação, trava, revisão do pedido |
| `IMAGE_QUALITY` | `medium` | `low` / `medium` / `high` |
| `DATABASE_URL` | `postgres://imob:imob@localhost:5440/imob` | Postgres |
| `API_PORT` | `4600` | |
| `PUBLIC_BASE_URL` | `http://localhost:5300` | Base do link público, do selo e do QR |
| `STORAGE_DIR` | `data/storage` | Pasta dos arquivos |
| `AI_MOCK` | `false` | IA simulada |
| `RUN_WORKER` | `true` | Worker no mesmo processo da API |
| `WORKER_CONCURRENCY` | `2` | Gerações simultâneas (1–8) |
| `PAYMENT_PROVIDER` | `mock` | `mock` (simulado; proibido em produção) ou `mercadopago` |
| `MP_ACCESS_TOKEN` | — | Token do Mercado Pago (obrigatório com `mercadopago`) |
| `MP_WEBHOOK_SECRET` | — | Segredo da assinatura dos webhooks (obrigatório com `mercadopago`) |
| `SIGNUP_BONUS_CREDITS` | `1` | Créditos grátis por conta nova |

---

## 9. O que falta para terminar o MVP

Comparação entre o código atual e o escopo do [planejamento](Staging%20com%20recibo%20—%20planejamento%20do%20projeto.md) e do [plano técnico](PLANO-TECNICO.md). A ordem é por importância.

### 9.1 Funcionalidades do MVP que não existem

| # | Item | Situação |
| --- | --- | --- |
| 1 | ~~**Cobrança**~~ | Implementada em 20/11/2026 (seção 4.13). Falta: testar o Mercado Pago com credenciais de teste reais, confirmar os preços nas entrevistas e definir o endereço público do webhook no deploy |
| 2 | **Storage em nuvem** (R2/S3) | Só `LocalStorage`, em disco. Sem bucket de originais com bloqueio de exclusão, sem URL pré-assinada. Hoje o upload passa pela API (multer em memória, até 20 × 25 MB) |
| 3 | **Deploy** | Sem Dockerfile da API/web, sem script de start de produção na raiz, sem build servindo o front. Em produção, `/i/` e `/api` precisam de um proxy reverso para a API (hoje é o Vite que faz isso), e `PUBLIC_BASE_URL` precisa ser o domínio curto final |
| 4 | **Cota e limite de gasto no app** | Sem cota diária de gerações por usuário e sem rate limit na página pública e nas rotas de geração (o plano prevê os dois) |

### 9.2 Decisões de produto em aberto

- **Antes/depois na página pública.** O planejamento coloca a página "original ao lado da gerada" como diferencial (modelo AB 723), mas a migração `0005_sem_antes_depois` removeu isso: hoje a página mostra só as decoradas e o original fica só no dossiê. O selo ainda remete ao link como se o original estivesse lá. Decidir se volta.
- **Exclusão de imóvel apaga originais e dossiês.** Isso conflita com "originais nunca são apagados" e com a retenção do dossiê como prova (Procon/CRECI). Avaliar exclusão lógica ou retenção mínima, definida com advogado.
- **Contas/equipes.** O plano tem `accounts` com vários usuários e papéis (plano Imobiliária). Hoje cada usuário é isolado.

### 9.3 Robustez

- ~~**Jobs travados.**~~ Resolvido em 20/11/2026 com a varredura de `apps/api/src/recovery.ts` (seção 4.12). Ainda não há novas tentativas automáticas com backoff: o corretor refaz pela tela.
- **Custo por geração.** `usage` (tokens) é gravado, mas não há `cost_usd` nem painel de custo e margem.
- **Logs estruturados** (pino) e observabilidade.
- ~~**Sem testes automatizados ou CI.**~~ Resolvido em 26/11/2026 (seção 10). Ainda não há lint nem testes de ponta a ponta no navegador (Playwright).
- `npm audit` aponta 7 vulnerabilidades moderadas nas dependências.

### 9.4 Conta e usuário

- Recuperação de senha, verificação de e-mail, troca de senha, exclusão de conta (LGPD).
- Excluir e reordenar fotos individuais de um imóvel.

### 9.5 Calibração antes do piloto (já citada no README)

- Calibrar o limiar de bordas (0,55) com variações boas e ruins de imóveis reais.
- Conferir as dimensões reais de cada portal (`PORTALS` em `packages/shared/src/domain.ts`).
- Medir o custo real de um imóvel em `medium` e `high` e refazer a conta de margem.

### 9.6 Fora do código

- **Portão 1 do planejamento:** teste concierge com 3–5 imóveis reais e 10–15 corretores (≥ 3 histórias espontâneas de reclamação, ≥ 5 aceitando pagar o piloto). O script `npm run concierge` já está pronto para isso.
- Consulta jurídica antes de vender como "proteção jurídica", e para definir a retenção de dados.

---

## 10. Testes e CI

Vitest, em dois projetos (`vitest.config.ts`). Todos usam **IA e pagamento simulados**: não gastam créditos e não precisam de chaves.

```bash
npm test                    # tudo
npm run test:unit           # só unidade (segundos, sem banco)
npm run test:integration    # só integração (precisa do Postgres: npm run db:up)
npm run test:watch          # modo contínuo enquanto programa
```

**Unidade** (arquivos `*.test.ts` ao lado do código):

| Arquivo | O que garante |
| --- | --- |
| `packages/shared/src/instructions.test.ts` | Pedido livre: aceita decoração, recusa mexer em paredes/janelas/piso, pessoas, textos, luz e "ignore as regras" |
| `packages/shared/src/billing.test.ts` | Pacotes coerentes, checkout só com pacote existente, alertas de privacidade e inclusão padrão das fotos |
| `packages/core/src/seal.test.ts` | Texto do selo (repetidos, "e outros", sem itens) e carimbo na imagem |
| `packages/core/src/audit-chain.test.ts` | Cadeia de eventos detecta alteração, remoção e evento forjado |
| `packages/core/src/generation.test.ts` | Pior veredito vence, escolha padrão pula reprovadas, bordas mandam para revisão, proporção da geração, prompt com preservação por último, geração parcial |
| `apps/api/src/features/stagings/stagings.model.test.ts` | Status derivado da decoração e quando é preciso gerar de novo |
| `apps/api/src/features/billing/gateways/mercadopago.gateway.test.ts` | Assinatura do webhook, corpo da order, mapeamento de status da Orders API |

**Integração** (`apps/api/test/`): sobe a API real (rotas, fila e worker) num banco separado, `imob_test`, criado sozinho na primeira execução. O banco de desenvolvimento (`imob`) não é tocado. Cada teste cria a própria conta.

| Arquivo | O que garante |
| --- | --- |
| `credits.test.ts` | Bônus de cadastro, débito só na primeira geração do imóvel, 402 sem saldo, corrida com 1 crédito |
| `payments.test.ts` | Checkout, aprovação idempotente, recusa, estorno final, aviso atrasado não desfaz aprovado, valor divergente, webhook |
| `flow.test.ts` | Fluxo completo até a página pública, downloads, republicar mantém o link, desligar o link, exclusão |
| `recovery.test.ts` | Jobs interrompidos voltam para falha após duas varreduras, sem derrubar jobs vivos |
| `security.test.ts` | Uma conta não acessa nada de outra (404), rotas sem login (401), login sem revelar se o e-mail existe |

**CI** (`.github/workflows/ci.yml`): a cada push e pull request, roda typecheck, testes de unidade e build do front num job, e os testes de integração com um Postgres do próprio GitHub em outro. Não usa segredos.
