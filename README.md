# OCN Check

Duas ferramentas internas da OCN num só app: **Garagem** (se o imóvel tem garagem, pelo IPTU) e **Endereço** (se o carro do locatário pernoita no endereço declarado). Antes se chamava Garage Check e Dado Check.

## Garagem

App de navegador (instalável no celular) que estima, por endereço, se um imóvel na cidade de São Paulo tem garagem, usando o cadastro imobiliário fiscal (IPTU) publicado em dados abertos no GeoSampa (Decreto municipal nº 56.701/2015).

## Como funciona

| Situação no IPTU | Resultado |
|---|---|
| Há vagas de garagem cadastradas como unidades autônomas no número | **Sim** (90–98%): o edifício tem garagem |
| Prédio residencial sem vagas autônomas | Estimativa por ano de construção, padrão e altura. Vagas vinculadas ao apartamento não aparecem separadas no IPTU |
| Casa | Estimativa por testada, área livre do lote, padrão e ano |
| Terreno sem construção | **Não** |
| Outros usos ou outros municípios | Só verificação visual (Street View) |

As pontuações são heurísticas e ainda não foram calibradas com uma amostra rotulada, por isso o app mostra uma faixa em vez de um número exato.

**Privacidade:** o processamento descarta nome e CPF/CNPJ dos contribuintes. Só atributos do imóvel vão para o site.

## Estrutura

- `app/`: o site (HTML, CSS e JS puros, sem build)
- `scripts/build_data.py`: converte o CSV do IPTU em uma base estática (índice de ruas e 1.024 fragmentos JSON)
- `.github/workflows/atualizar-base.yml`: baixa o IPTU, gera a base e guarda numa Release chamada `dados`
- `.github/workflows/publicar-site.yml`: publica o app e a base no GitHub Pages a cada mudança no código
- `tests/make_sample.py`: gera um IPTU sintético para testes

## Colocar no ar (tudo pela interface do GitHub)

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. No GeoSampa (geosampa.prefeitura.sp.gov.br), baixe o arquivo do IPTU do ano mais recente. No mapa, abra a camada **Lote** (Cadastro Fiscal), toque no botão de informações ao lado do nome e depois em download → IPTU. Na versão em lista, o caminho é **Download de Arquivos → 12_Cadastro → IPTU_INTER → XLS_CSV → IPTU_<ano>**.
3. Neste repositório: **Releases → Draft a new release**, tag **`fonte`**, anexe o arquivo baixado e toque em **Publish release**.
4. Pronto: o workflow **Atualizar base do IPTU** começa sozinho e, em 5 a 15 minutos, o site é republicado com a base.

O site fica em `https://<usuario>.github.io/tem-garagem/`. No celular, use **Adicionar à tela inicial**.

O GeoSampa bloqueia downloads automáticos, por isso o arquivo passa pela Release em vez de ser baixado pelo GitHub direto.

**Atualização anual:** edite a Release `fonte`, troque o anexo pelo arquivo do novo ano e salve. O processamento roda de novo.

## Endereço (verificação do endereço do locatário)

Aba de acesso restrito que confere se o carro **pernoita no endereço declarado**, a partir do histórico exportado do rastreador (SmartGPS ou qualquer planilha com data, posição e ignição).

1. **Endereço:** busca no IPTU. A garagem define o raio: com garagem, 150 m (o carro dorme no lote; em condomínio grande a garagem pode ficar longe do ponto); sem dado, 200 m; garagem improvável, 250 m (dorme na rua). Se o mapa só achar a rua, o operador cola as coordenadas do imóvel.
2. **Arquivo:** Excel (.xlsx/.xls) ou CSV. As colunas são reconhecidas sozinhas ou indicadas uma vez (o mapeamento fica salvo no aparelho).
3. **Local de guarda (opcional):** se o contrato informa uma garagem ou estacionamento fora do endereço, as noites lá contam como compatíveis.
4. **Resultado:** para cada dia (das 12h às 12h do dia seguinte), o local onde o carro ficou mais tempo parado com a ignição desligada. Compatível com 60% ou mais dos dias no endereço ou no local de guarda; inconclusivo entre 40% e 60%; divergente abaixo disso; mínimo de 7 dias válidos.
5. **Locais recorrentes:** quando o carro dorme 3 noites ou mais num mesmo ponto fora do endereço, o app identifica o tipo de local (OpenStreetMap + IPTU: garagem, estacionamento, residência…). Locais a até 1 km ou identificados como garagem/estacionamento viram **"Verificar"** (verificação manual), não divergência. O endereço do ponto só aparece se o operador tocar em "Mostrar endereço para verificação", e o laudo registra a consulta.

Critérios versionados (`DC-2`; auditoria em `tests/auditoria/RELATORIO.md`) em `app/dado-engine.js`.
6. **Laudo:** página para imprimir ou salvar em PDF, com operador, contrato, placa, critérios e a impressão digital (SHA-256) do arquivo, sem coordenadas.

**Privacidade:** o arquivo é lido só no aparelho de quem usa. Nada é enviado nem guardado, exceto o mapeamento de colunas. O resultado e o laudo não contêm coordenadas. O endereço declarado (sem nome de pessoa) é enviado ao OpenStreetMap para achar o ponto no mapa; para identificar o tipo dos locais recorrentes, vai ao OpenStreetMap só o ponto, sem nome, placa ou contrato. A cláusula do contrato deve mencionar a verificação do endereço **e do local de guarda do veículo**.

**Demonstração:** funciona sem login, com quatro casos fictícios gerados no próprio aparelho (mora no endereço, endereço falso, motorista que trabalha à noite, carro guardado em estacionamento), e permite declarar um local de guarda fictício.

### Acesso: login Google (Firebase) e Administração

Só contas Google do domínio da empresa (`dominios` em `app/acesso-config.js`) **e** incluídas por um gerente entram. O **dono** (primeiro gerente) é gerente sempre. Gerentes veem a aba **Administração**: incluem e removem pessoas, promovem a gerente e consultam o registro de uso (entradas, saídas, tentativas sem acesso, alterações de acesso e, se ativado, laudos gerados). As regras do Firestore (`firestore.rules`) fazem essa conferência no servidor do Google: a tela só reflete o que elas permitem.

Configuração (uma vez, pelo console do Firebase):

1. **Authentication → Método de login → Google:** ativar. Em **Configurações → Domínios autorizados**, adicionar `ocn-garage-check.github.io`.
2. **Firestore Database:** criar em `southamerica-east1` (São Paulo), modo produção. Na aba **Regras**, colar o conteúdo de `firestore.rules` e publicar.
3. **Firestore → TTL:** criar uma política na coleção `registros`, campo `expira` (os registros somem sozinhos após 12 meses).
4. **Configurações do projeto → Seus apps → Web:** copiar o `firebaseConfig` para `app/acesso-config.js`, junto com o e-mail do dono. O mesmo e-mail do dono está nas regras: se o dono mudar, altere os dois.

O registro de uso é gravado pelo próprio aplicativo: as regras impedem editar ou apagar, mas não garantem que todo acesso gere registro. O console do Firebase (Authentication → Usuários) mostra, por conta, o último login gravado pelo Google.

### Testes

`node tests/dado_check.test.mjs`

## Opcional: foto da fachada

Em **Ajustes** (engrenagem), cole uma chave da Google Maps API com a *Street View Static API* ativa. A foto passa a aparecer no resultado. A chave fica salva só no aparelho.
