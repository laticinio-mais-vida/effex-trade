# EFFEX Trade na internet: effextrade.maisvida.cloud

O painel fica em **https://effextrade.maisvida.cloud**. O app dos promotores fala com a API em
**https://effextrade.maisvida.cloud/api**. A primeira parte deste guia é a rotina de quem cuida dos dados. A
[parte técnica](#parte-técnica-para-quem-cuida-do-servidor) é para quem mexe no servidor.

## Clientes vindos do ERP

Os clientes vêm da **cópia do banco do ERP**, a mesma que o BI Mais Vida lê
(`C:\Users\Micro\Documents\banco de dados\LATICINIOMAISVIDALTDA.GDB`).

1. Depois que a cópia do banco chegar ao computador, dê dois cliques em:

   `C:\Users\Micro\Desktop\EFFEX - TRADE\sync\sincronizar-clientes.bat`

2. A janela mostra o resumo, por exemplo:

   ```
   11121 clientes no ERP (3143 ativos, 2198 deles com localização). Cópia do banco de 16/11/2026 às 08:43.
   10296 vendas de 16/09/2026 a 16/11/2026: 2498 clientes, 52614 itens, R$ 12.570.191,86.
   Sincronização concluída:
     12 novos, 47 alterados, 39 inativados, 4 reativados
     Vendas de 16/09/2026 a 16/11/2026 guardadas: 10296 vendas de 2498 clientes
     Produtos das vendas no catálogo: 29 (29 novos, 0 alterados)
     Mix (o que cada cliente comprou no período): 2498 clientes, 18200 produtos no total, 18200 entraram e 0 saíram
   ```

   Os produtos e o mix acima são os da primeira sincronização que monta o mix, quando tudo entra. Nas seguintes, os
   números de novos, alterados, entraram e saíram mostram só o que mudou desde o envio anterior.

3. Aperte uma tecla para fechar. Não precisa deixar nada aberto.

O que acontece no site:

| No ERP | No EFFEX Trade |
|---|---|
| Cliente novo | Aparece em Clientes, sem localização |
| Nome fantasia, razão social, cidade, UF ou situação mudou | Muda igual |
| Cliente inativado (ou apagado) | Fica inativo, mas continua no roteiro e nos dias do promotor (a loja pode comprar pelo CNPJ de outra da rede). Para deixar de atender, tire-o do roteiro |
| Cliente reativado | Volta a ficar ativo |
| Latitude e longitude (campos LATITUDADE e LONGITUDE do cadastro do cliente; sem elas, as de entrega) | Viram a localização do cliente, enquanto ninguém a corrigir no EFFEX |
| Vendas dos últimos 2 meses (notas de venda a cliente não canceladas, com os produtos) | Aparecem no cadastro do cliente, em Clientes; a cada sincronização o período inteiro é trocado |
| Produto vendido no período (código CODIGO e nome do cadastro PRODUTOS) | Entra em Produtos e mix; código e nome mudam igual |
| O que cada cliente comprou no período | Vira o mix dele: os produtos que o promotor procura nas fotos de depois. O que é do mix e não aparece, ele confirma como ruptura |

**Vendas:** o período vai de 2 meses antes até o último dia com venda na cópia do banco (com a cópia de hoje, até
hoje). O valor é o de cada item na nota, sem descontar devoluções, como o faturamento do BI Mais Vida. No painel, em
Clientes, a linha "Atualizado do ERP em …" mostra o período guardado, e o cadastro de cada cliente do ERP mostra o que
ele comprou (por produto e nota a nota) e o mix.

**Mix:** é refeito a cada sincronização com o que cada cliente comprou no período: produto que o cliente deixou de
comprar sai, produto novo entra. Não há mais importação de mix nem cadastro de produto pelo painel: tudo vem do ERP.
O produto que o promotor não deve procurar na gôndola (ex.: queijo de 4 kg vendido para o balcão) se **desativa no
painel, em Produtos e mix**: ele sai do mix de todos os clientes na hora, e a sincronização não o reativa. Se a leitura
das vendas falhar, o mix fica como estava.

**Localização:** vem do ERP, mas pode ser corrigida no painel, em Clientes (no mapa, um por um, ou pela planilha, vários
de uma vez). **Depois de corrigida no EFFEX, a sincronização não a muda mais**, mesmo que o ERP mande outra. O resumo da
janela mostra quantas ficaram assim ("localizações editadas no painel mantidas"). Importar a planilha baixada sem mudar
a coordenada de um cliente não conta como correção. Coordenada vazia no ERP nunca apaga a localização que o cliente já
tem. No painel, a lista e a planilha baixada mostram de onde veio cada localização (ERP ou painel).

Coordenadas genéricas do ERP (vários clientes no mesmo ponto, como o centro de um distrito) entram como estão: corrija
essas no painel, senão o check-in do promotor nesses clientes cai fora da cerca.

Nome, razão social, cidade, UF e situação dos clientes do ERP ficam travados no painel: para mudar, mude no ERP e
sincronize de novo. Também não dá para cadastrar cliente pelo painel: cadastre no ERP. A sincronização nunca mexe nos
roteiros nem nas visitas.

O painel mostra em Clientes: "Atualizado do ERP em … (cópia do banco de …)". Cada execução também fica anotada em
`sync\sincronizar.log`.

### Se a sincronização não funcionar

A janela mostra `NÃO SINCRONIZOU:` e o motivo.

| Mensagem | O que fazer |
|---|---|
| `falha ao ler o banco` | O serviço *Firebird Server - DefaultInstance* está parado, ou a cópia ainda está sendo gravada. Espere a cópia terminar e rode de novo. |
| `sem conexão com https://effextrade.maisvida.cloud/api` | Internet do computador ou site fora do ar. Abra o site no navegador. |
| `o relógio do computador que envia está mais de 15 minutos diferente` | Acerte a hora do Windows: Configurações › Hora e idioma › **Sincronizar agora**. |
| `Assinatura inválida` | A chave do `sync\config.ini` não é a mesma do servidor (veja [Trocar a chave](#trocar-a-chave-da-sincronização)). |
| `... clientes ativos do ERP ficariam inativos de uma vez` | Trava contra cópia do banco quebrada: mais de 30% dos clientes sumiriam. Confira a cópia. Se estiver certo, rode no Prompt de Comando, na pasta `sync`: `sincronizar-clientes.bat --forcar`. |
| `falta a senha do banco` / `falta a chave` | O `sync\config.ini` está incompleto (modelo em `sync\config.exemplo.ini`). |
| `Atenção: as vendas não foram lidas (...)` | Os clientes foram assim mesmo, e o site continua com as vendas do envio anterior. O motivo vem entre parênteses (ex.: uma tabela de vendas mudou no ERP): mande para quem cuida do sistema. |
| `o servidor não guardou as vendas` | O site ainda está na versão anterior, que aceita o pacote mas ignora as vendas. Publique a versão nova (`deploy\publicar.ps1`) e rode de novo. |
| `o servidor não montou o mix dos clientes` | O site ainda está na versão que guarda as vendas mas não monta o mix. Publique a versão nova (`deploy\publicar.ps1`) e rode de novo. |
| `Aviso: ... produto(s) com código repetido no ERP` | Dois produtos com o mesmo CODIGO no ERP: o segundo entra no EFFEX com o código interno junto (ex.: `A71007-33`). A sincronização foi feita; se for engano no ERP, corrija lá. |
| `A venda ... fora do período` / `aparece duas vezes` | Erro na leitura das vendas: nada foi gravado (nem os clientes). Mande a mensagem para quem cuida do sistema. |

---

## Parte técnica (para quem cuida do servidor)

### Onde está cada coisa

O servidor é o mesmo do BI (`187.127.54.201`, Ubuntu 24.04, `ssh bi-vps` do computador da empresa, com a chave
`~/.ssh/id_ed25519_vps`). Ele também roda o app de promotoria (`estoque.maisvida.cloud`), o BI, a Evolution API e o
RAG. **Não mude fuso, firewall nem portas.**

| O quê | Onde |
|---|---|
| Tudo do EFFEX | `/opt/effex-trade` |
| Código da API (a versão anterior fica em `api.anterior`) | `/opt/effex-trade/api` |
| Painel montado | `/opt/effex-trade/web` |
| Fotos | `/opt/effex-trade/uploads` |
| Atualizações do app (enviadas por `deploy\atualizar-app.ps1`) e APKs (por `deploy\publicar-apk.ps1`, em `updates/apk/android`); veja [app_android.md](app_android.md) | `/opt/effex-trade/updates` |
| Segredos da API: `DATABASE_URL`, `JWT_SECRET`, `SYNC_KEY`, `CORS_ORIGIN`, `TRUST_PROXY`, `TZ_APP` (e `OSRM_URL`, o servidor de rotas) | `/opt/effex-trade/api.env` |
| Servidor de rotas: mapa (`dados/atual`) e `preparar-mapa.sh` (veja [Servidor de rotas](#servidor-de-rotas-osrm)) | `/opt/effex-trade/osrm` |
| Senha do banco | `/opt/effex-trade/banco.env` |
| `docker-compose.yml`, scripts | `/opt/effex-trade/deploy` |
| Containers | `effex_api` (Node 24, até 512 MB), `effex_web` (Caddy com o painel, 64 MB), `effex_banco` (PostgreSQL 18, 256 MB, volume `effex-trade_effex_banco_dados`), `effex_osrm` (servidor de rotas, até 6 GB) |
| HTTPS | bloco no fim de `/opt/app-promotoria/Caddyfile` (container `estoque_caddy`) |
| Cópias de segurança | `/opt/backups/effex-trade` |

Nenhum container do EFFEX abre porta para a internet. O Caddy do app de promotoria recebe `effextrade.maisvida.cloud`,
manda `/api/*` (sem o `/api`) para `effex_api:3333` e o resto para `effex_web:80`. O banco e o servidor de rotas só são
vistos pela API.

### Comandos do dia a dia

```bash
cd /opt/effex-trade/deploy
docker compose ps                     # está rodando?
docker compose logs api --tail 50     # últimas mensagens (sincronizações, erros)
docker compose logs osrm --tail 20    # servidor de rotas
docker compose restart api            # reiniciar (ex.: depois de mudar o api.env)
docker stats --no-stream              # memória
```

### Publicar uma versão nova

No computador, no PowerShell, na pasta do projeto:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\publicar.ps1
```

Ele monta o painel, envia a API e o painel e roda `deploy/instalar.sh` no servidor, que:

1. faz a cópia de segurança do banco;
2. troca o código (o anterior fica em `/opt/effex-trade/api.anterior`);
3. refaz a imagem e sobe os containers (as migrações do banco rodam sozinhas na subida da API);
4. espera a API responder.

`api.env`, `banco.env`, fotos e banco não são tocados. **Nunca rode `npm run db:seed` nem `db:reset` no servidor**: eles
apagam tudo (o seed se recusa a rodar em produção).

Para voltar à versão anterior do código:

```bash
cd /opt/effex-trade && rm -rf api && mv api.anterior api && cd deploy && docker compose up -d --build
```

Se a versão nova mudou o banco (migração nova em `apps/api/prisma/migrations`), restaure também a cópia do banco feita
antes da publicação (abaixo).

### Primeira instalação (já feita em 29/10/2026)

1. No servidor, criar a pasta e os segredos (senhas em hexadecimal, que não precisam de escape na `DATABASE_URL`):

   ```bash
   mkdir -p /opt/effex-trade/{deploy,web,uploads} && cd /opt/effex-trade
   SENHA=$(openssl rand -hex 24)
   echo "POSTGRES_PASSWORD=$SENHA" > banco.env
   cat > api.env <<EOF
   DATABASE_URL=postgresql://effex:$SENHA@effex_banco:5432/effex
   JWT_SECRET=$(openssl rand -hex 32)
   SYNC_KEY=$(openssl rand -hex 32)
   CORS_ORIGIN=https://effextrade.maisvida.cloud
   TRUST_PROXY=true
   TZ_APP=America/Bahia
   OSRM_URL=http://osrm:5000
   EOF
   chmod 600 api.env banco.env
   ```

2. Copiar a `SYNC_KEY` para a linha `chave =` do `sync\config.ini` do computador da empresa.
3. Publicar (`deploy\publicar.ps1`).
4. Criar o administrador (pede a senha duas vezes; também cria os motivos de justificativa padrão). Já conectado no
   servidor (prompt `root@srv1911183`):

   ```bash
   docker exec -it effex_api npm run criar-admin
   ```

   Ou direto do PowerShell do computador da empresa (o apelido `bi-vps` só existe nele, em `~/.ssh/config`):

   ```powershell
   ssh -t bi-vps docker exec -it effex_api npm run criar-admin
   ```

   O mesmo comando troca a senha de um login que já existe (`npm run criar-admin -- LOGIN`).
5. DNS: registro **A** `effextrade` → `187.127.54.201` na zona `maisvida.cloud`.
6. HTTPS: acrescentar o bloco de `deploy/caddy-bloco.txt` no fim do Caddyfile (veja [HTTPS](#https-caddy)).
7. Cópia de segurança diária (veja abaixo).

### HTTPS (Caddy)

O Caddyfile é do app de promotoria e cuida do HTTPS de todos os sistemas do servidor. Cuidados:

- Faça uma cópia antes: `cp -p /opt/app-promotoria/Caddyfile /opt/app-promotoria/Caddyfile.bak-$(date +%Y%m%d%H%M%S)`.
- O arquivo é montado sozinho no container: acrescente **no fim, sem trocar o arquivo** (editores que gravam um arquivo
  novo fazem o container continuar vendo o antigo):
  `cat /opt/effex-trade/deploy/caddy-bloco.txt >> /opt/app-promotoria/Caddyfile`.
  Confira com `docker exec estoque_caddy tail -20 /etc/caddy/Caddyfile`.
- Valide e só então recarregue (os outros sites não saem do ar):

  ```bash
  docker exec estoque_caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && \
  docker exec estoque_caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  ```

- Os blocos do EFFEX, do BI, da Evolution API e do RAG não estão no git do app de promotoria: se alguém refizer o
  Caddyfile a partir de lá, eles somem.

### Servidor de rotas (OSRM)

Dá os km pelas ruas do relatório, a sugestão de ordenação dos roteiros e o encaixe nas ruas do km percorrido (GPS)
([infra/osrm/README.md](../infra/osrm/README.md)). Roda no próprio VPS como o container `effex_osrm` (serviço `osrm` do
`docker-compose.yml`), só na rede `interno`: nenhuma porta aberta, só a API o alcança, em `http://osrm:5000`. O mapa
(OpenStreetMap, recorte de BA + ES) fica em `/opt/effex-trade/osrm/dados`; o que está em uso é `dados/atual`.

Instalação (já feita em 30/10/2026):

1. Do computador, copie o script: `scp infra\osrm\preparar-mapa.sh bi-vps:/opt/effex-trade/osrm/`.
2. No servidor, instale o `osmium-tool` (`apt install osmium-tool`) e prepare o mapa. Levou 18 minutos (o download é
   de 1,3 GB) e usa no máximo 2 processadores e 12 GB de memória (o pico foi de 10 GB):
   `cd /opt/effex-trade/osrm && bash preparar-mapa.sh`.
3. Coloque `OSRM_URL=http://osrm:5000` no `api.env` e rode `docker compose up -d api` (o `up` relê o `api.env`).
4. Publique (`deploy\publicar.ps1`): o container sobe junto com os outros. Sem mapa, ele fica esperando a pasta
   `dados/atual` aparecer, e a API usa linha reta enquanto isso.

Para conferir de dentro da API (deve responder `"code":"Ok"` com a distância em metros):

```bash
docker exec effex_api node -e "fetch('http://osrm:5000/route/v1/driving/-38.5014,-12.9714;-38.4567,-12.9990?overview=false').then(r=>r.text()).then(console.log)"
```

No ar, o `effex_osrm` usa uns 2,3 GB (limite de 6 GB no `docker-compose.yml`).

O mapa é atualizado todo dia 1º, à 1h do servidor (UTC; 22h do último dia do mês em Salvador), pelo cron do servidor
(`crontab -l`), antes das cópias de segurança. Para sobrar memória para o preparo, o OSRM fica parado nesses cerca de 20
minutos (o relatório usa linha reta e o km percorrido espera) e volta com o mapa novo; se o preparo falhar, volta com o
anterior, que continua em `dados/atual`. O mapa trocado fica em `dados/anterior` até a atualização seguinte:

```
0 1 1 * * cd /opt/effex-trade/osrm && docker stop effex_osrm > /dev/null; bash preparar-mapa.sh >> /var/log/effex-osrm.log 2>&1; docker start effex_osrm > /dev/null
```

Se o relatório disser "em linha reta" ou o km percorrido ficar "a calcular" por muito tempo: `docker compose ps` (o
`effex_osrm` está no ar?), `docker compose logs osrm --tail 20` e o comando de conferir acima. Na migração para outro
VPS, copie também `/opt/effex-trade/osrm` (ou prepare o mapa de novo lá).

### Cópia de segurança

`deploy/backup_banco.sh` grava um `pg_dump` por dia em `/opt/backups/effex-trade` (14 dias) e espelha as fotos em
`/opt/backups/effex-trade/fotos`. A publicação também faz uma cópia antes de trocar o código. No cron (`crontab -e`):

```
45 3 * * * bash /opt/effex-trade/deploy/backup_banco.sh >> /var/log/effex-backup.log 2>&1
```

Restaurar o banco (perde o que foi gravado depois da cópia):

```bash
docker exec -i effex_banco pg_restore -U effex -d effex --clean --if-exists < /opt/backups/effex-trade/effex-AAAA-MM-DD.dump
cd /opt/effex-trade/deploy && docker compose restart api
```

Essas cópias ficam no próprio servidor: protegem contra erro no sistema, não contra perder o servidor. De vez em
quando, baixe uma para o computador:

```powershell
scp "bi-vps:/opt/backups/effex-trade/effex-*.dump" "$env:USERPROFILE\Documents\backups-effex\"
```

As fotos crescem com o uso (algumas centenas de KB cada). Acompanhe o disco com `df -h /`.

### Importar o histórico do TradePro

O relatório de tempos compara cada visita com a mediana dos 3 meses anteriores. Até o EFFEX juntar o próprio histórico,
essa base vem do "Relatório de Roteiros" do TradePro. Sem ele, a aba Tempos não sinaliza nada nas primeiras semanas.
O arquivo pode ter vários meses e precisa ter todos os estados juntos (BA e ES); as contas "(TESTE)" ficam de fora.

Reimportar troca, **no período do arquivo, só as linhas dos colaboradores que estão no arquivo**: o mesmo arquivo duas
vezes não duplica, e quem não veio no arquivo (ex.: quem saiu e o TradePro não exporta mais) fica como está. Os meses
fora do período do arquivo também não mudam.

**Os promotores são ligados pela tabela de vínculos conferida**, não pelo nome: uma linha por código do colaborador no
TradePro (coluna "Cod."), com o login do promotor no EFFEX ou "sem usuário" (quem saiu ou não tem usuário: as linhas
entram sem promotor e contam só para as medianas dos clientes). A simulação gera a tabela com a sugestão (pelo nome e
pelo histórico já gravado); a importação para valer só roda com ela, e para se algum código do arquivo não estiver na
tabela, se um login não existir ou não for de promotor, ou se o mesmo login estiver em dois códigos.

**Antes, no cadastro:**

- **Supervisores:** o supervisor vê o histórico dos promotores da equipe dele ligados pela tabela. As linhas sem usuário
  aparecem para o supervisor cujo nome começa com o que vem na coluna de supervisor do TradePro ("JOAO" casa com "João"
  e com "João Silva"); se nenhum casar, só o administrador vê.
- **Clientes:** o histórico liga o cliente pelo **CPF/CNPJ**. Cliente do EFFEX sem CPF/CNPJ é comparado só com a média
  geral (o "*" no relatório). Preencha pelo painel (Clientes > Baixar planilha > coluna `cpf_cnpj` > Importar planilha)
  ou pela sincronização do ERP.

**1. No computador:** exporte do TradePro o Relatório de Roteiros do período. O arquivo vem em `.xls` antigo, que o
importador não lê: abra no Excel e use **Salvar como > Pasta de Trabalho do Excel (.xlsx)**. Dê um nome simples, sem
espaços (ex.: `roteiro-2026-09-a-12.xlsx`).

**2. Envie ao servidor** (PowerShell, na pasta do arquivo):

```powershell
scp roteiro-2026-09-a-12.xlsx bi-vps:/tmp/
```

**3. No servidor** (`ssh bi-vps`), faça uma cópia de segurança do banco e passe o arquivo para dentro do container
da API:

```bash
bash /opt/effex-trade/deploy/backup_banco.sh
docker cp /tmp/roteiro-2026-09-a-12.xlsx effex_api:/tmp/
```

**4. Simule e gere a tabela de vínculos** (só lê, não grava nada no banco):

```bash
docker exec -w /app effex_api npm run importar-historico -- /tmp/roteiro-2026-09-a-12.xlsx --simular --gerar-vinculos /tmp/vinculos.csv
docker cp effex_api:/tmp/vinculos.csv /tmp/
```

Confira no resumo o período, o total de linhas e a **comparação** por colaborador (linhas no banco hoje -> linhas no
arquivo): "NÃO está no arquivo" fica como está; "o arquivo tem MENOS linhas que o banco" pede atenção antes de importar.
Para a lista dos CPF/CNPJ sem cliente, acrescente `--naovinculados /tmp/sem-cliente.csv`.

**5. Confira a tabela** no computador (`scp bi-vps:/tmp/vinculos.csv .`, abra no Excel): na coluna "Login no EFFEX",
confirme a sugestão, troque pelo login certo ou escreva "sem usuário". Salve (.csv ou .xlsx; a primeira aba precisa ter
as colunas "Código TradePro" e "Login no EFFEX"), envie de volta e simule com ela:

```bash
docker cp /tmp/vinculos-conferido.xlsx effex_api:/tmp/
docker exec -w /app effex_api npm run importar-historico -- /tmp/roteiro-2026-09-a-12.xlsx --simular --vinculos /tmp/vinculos-conferido.xlsx
```

**6. Importe**, o mesmo comando sem `--simular`:

```bash
docker exec -w /app effex_api npm run importar-historico -- /tmp/roteiro-2026-09-a-12.xlsx --vinculos /tmp/vinculos-conferido.xlsx
```

**Quem saiu e o TradePro não exporta mais:** o TradePro tira do Relatório de Roteiros o colaborador desativado, e os
últimos dias dele ficam só nos exports antigos (procure em Downloads o `relatorio_roteiro*.xls` mais recente que ainda
o tem). Para não perder esses dias, salve um arquivo só com as linhas dele (o título, o cabeçalho e as linhas do
colaborador, os valores como estão no export), monte uma tabela de vínculos só com o código dele ("sem usuário") e repita
os passos 5 e 6 com os dois. A troca vale só para ele e só no período do arquivo: na simulação, ele deve ser o único
trocado, e todos os outros aparecem como "NÃO está no arquivo".

**7. Apague as cópias** (o histórico e a tabela têm nomes de clientes e promotores). Guarde a tabela conferida só no
computador, fora do projeto: ela serve para uma próxima importação.

```bash
docker exec effex_api sh -c 'rm -f /tmp/roteiro-*.xlsx /tmp/vinculos*.csv /tmp/vinculos*.xlsx /tmp/sem-cliente.csv'
rm -f /tmp/roteiro-*.xlsx /tmp/vinculos*.csv /tmp/vinculos*.xlsx /tmp/sem-cliente.csv
```

**8. Confira** no painel, em **Tempos de roteiro**, um dia do período importado: a fonte aparece como TradePro e o
topo mostra a referência com o número de visitas.

Não precisa reiniciar a API: a referência é recalculada sozinha em até 10 minutos.

### Trocar a chave da sincronização

1. Gere uma chave: `python -c "import secrets; print(secrets.token_urlsafe(32))"`.
2. Troque `SYNC_KEY=` em `/opt/effex-trade/api.env` e `chave =` no `sync\config.ini` do computador.
3. `cd /opt/effex-trade/deploy && docker compose up -d api` (o `up` relê o `api.env`; o `restart` não).

### Esqueci a senha do administrador

No servidor: `docker exec -it effex_api npm run criar-admin -- admin`. Do PowerShell do computador:

```powershell
ssh -t bi-vps docker exec -it effex_api npm run criar-admin -- admin
```

### Migrar para outra VPS ou outro domínio

Todos os dados estão em dois lugares: o **banco** e a **pasta de fotos**. O endereço das fotos fica gravado no banco
sem o domínio, então nada se perde. A pasta de atualizações do app (`updates`) também vai junto, para os celulares
continuarem recebendo a última sem publicar de novo.

1. No servidor antigo, pare a API (para ninguém gravar durante a mudança) e faça as cópias:

   ```bash
   cd /opt/effex-trade/deploy && docker compose stop api
   bash backup_banco.sh
   tar -czf /tmp/effex-mudanca.tgz -C /opt/effex-trade api.env banco.env uploads updates
   ```

2. No servidor novo (com Docker), faça a [primeira instalação](#primeira-instalação-já-feita-em-29102026), mas, no passo
   1, use o `api.env` e o `banco.env` do antigo (assim ninguém precisa entrar de novo e a chave do `.bat` continua a
   mesma) e as fotos do `tar`. Se lá não houver o Caddy do app de promotoria, a rede `edge` do `docker-compose.yml`
   precisa de outro proxy com HTTPS na frente (um Caddy próprio com o mesmo bloco).
3. Antes de publicar, suba só o banco e restaure a cópia:
   `docker compose up -d banco` e o `pg_restore` de [Cópia de segurança](#cópia-de-segurança); depois publique.
4. Aponte o DNS para o IP novo.
5. **Só se o domínio mudar:**
   - `CORS_ORIGIN` no `api.env`;
   - o nome no bloco do Caddy;
   - `destino` no `sync\config.ini`;
   - no app, `PRODUCTION_API_URL` em `apps/mobile/src/lib/config.ts` e `updates.url` em `apps/mobile/app.json`, num
     APK novo (o endereço das atualizações fica gravado no APK; veja [app_android.md](app_android.md)); quem trocou o
     servidor na tela de login precisa trocar de novo lá;
   - mantenha o domínio antigo apontando (ou redirecionando) para o servidor novo até todos instalarem o APK novo: os
     APKs antigos continuam usando o endereço antigo para a API e para as atualizações.

O painel usa a API pelo caminho relativo `/api`, então ele não precisa ser refeito para um domínio novo.
