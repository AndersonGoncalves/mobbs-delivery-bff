# Backup do MongoDB de produção

> Achado real da auditoria pré-produção de 06/11/2026: o relatório apontou "nenhuma rotina de
> backup" porque uma auditoria de código não enxerga o que só existe no servidor. A rotina já
> rodava via `crontab` na EC2 antes daquela data — só nunca tinha sido commitada neste repositório
> nem documentada. Este arquivo + `scripts/backup-mongo.sh` fecham essa lacuna.

## O que roda e onde

Instância EC2 de produção (`54.87.117.64`), usuário `ubuntu`, crontab:

```
0 6 * * * /home/ubuntu/backup-mongo.sh >> /home/ubuntu/backup-mongo.log 2>&1
```

O cron aponta hoje pro arquivo solto `/home/ubuntu/backup-mongo.sh`, **fora** do clone do repo em
`/home/ubuntu/mobbs-delivery-bff` — por isso o script nunca tinha sido versionado antes. Este
arquivo (`scripts/backup-mongo.sh`) é a fonte de verdade a partir de agora: qualquer alteração
precisa ser copiada manualmente pro servidor depois (`scp` ou `ssh ... "cat > ..."`). Melhoria
futura óbvia: trocar a linha do cron pra apontar direto pro clone
(`/home/ubuntu/mobbs-delivery-bff/scripts/backup-mongo.sh`), eliminando esse passo manual — não
feito agora pra não mexer em mais infra de produção do que o necessário nesta rodada.

Todo dia às 6h UTC (= **3h de Brasília**; o servidor está em UTC e o Brasil não tem horário de verão desde 2019),
`scripts/backup-mongo.sh`:

> Até 16/12/2026 rodava às 3h UTC (meia-noite de Brasília) — trocado (`specs/0327`) porque loja aberta depois da
> meia-noite ficava com o movimento da noite dividido entre dois backups. 3h de Brasília pega a noite inteira.

1. Roda `mongodump --db mobbs-delivery --archive --gzip` dentro do container
   `mobbs-delivery-bff-mongo-1` e envia o resultado direto pro S3 via stream
   (`docker exec ... | aws s3 cp -`) — nunca grava o dump em disco no host.
2. Salva em `s3://mobbs-delivery-images/backups/mongodb/mobbs-delivery_<timestamp>.archive.gz`.
3. Aplica retenção: todo backup dos últimos 14 dias fica; depois disso, só o mais antigo de cada
   mês (a "foto" mensal) é mantido, e só até 12 meses atrás — o resto é removido.

A instância precisa de uma IAM role (ou credenciais no `~/.aws` do usuário `ubuntu`) com
`s3:PutObject`/`s3:GetObject`/`s3:ListBucket`/`s3:DeleteObject` no bucket
`mobbs-delivery-images`, prefixo `backups/mongodb/*` — já configurado na instância atual.

## ⚠️ Os backups ficam num bucket público — regra de bloqueio obrigatória

Achado no diagnóstico pré-produção de 01/12/2026: o bucket `mobbs-delivery-images` é **público para leitura**
(imagens do cardápio, ajuda, APKs) e a política liberava `s3:GetObject` em `mobbs-delivery-images/*` —
**inclusive `backups/`**. Os dumps do banco (dados de clientes e segredos de integração por restaurante) podiam
ser baixados sem login por quem soubesse o nome (previsível: `mobbs-delivery_<data>_03-00-01.archive.gz`);
a listagem do bucket já era negada (403). Não há como saber se algum foi baixado (sem log de acesso do bucket).

Corrigido no mesmo dia pela política do bucket, com um bloco `Deny` para `backups/*` a quem não é da conta:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "PublicReadOnly", "Effect": "Allow", "Principal": "*", "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::mobbs-delivery-images/*" },
    { "Sid": "DenyPublicBackups", "Effect": "Deny", "Principal": "*", "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::mobbs-delivery-images/backups/*",
      "Condition": { "StringNotEquals": { "aws:PrincipalAccount": "961679469362" } } }
  ]
}
```

Conferido em 01/12: backup sem login → 403; imagens/APK sem login → 200; o servidor continua listando, lendo,
gravando e apagando em `backups/mongodb/`. **Nunca remova o bloco `DenyPublicBackups`** ao editar a política.

Pendente (definitivo): mover os backups para um bucket **próprio e privado** (Block Public Access ligado,
criptografia), separado das imagens — muda `S3_DIR` neste script e a permissão da instância. Por precaução,
renovar os segredos de integração gravados no banco de produção (ex.: refazer o vínculo do Mercado Pago do
BsDelivery).

Retenção: a lista no S3 tem ~16 arquivos por desenho — os diários dos últimos 14 dias (inclusive o dia do corte)
+ o mais antigo de cada mês anterior (ex.: em 01/12/2026: 17/11–01/12 + o de 06/11 como mensal de novembro).

## Homologação (hml) — mesma rotina e mesma retenção (01/12/2026)

Servidor de hml (`ssh.hml.bsdelivery.com.br`, EC2 `i-06473977aa896c822`), usuário `ubuntu`, crontab:

```
PATH=/usr/local/bin:/usr/bin:/bin
0 6 * * * BACKUP_S3_DIR=s3://mobbs-delivery-images-hml/backups/mongodb/ /home/ubuntu/mobbs-delivery-bff/scripts/backup-mongo.sh >> /home/ubuntu/backup-mongo.log 2>&1
```

- Usa o script do **clone** (`git pull` atualiza), com o destino em `BACKUP_S3_DIR`; sem a variável o script
  grava no bucket de produção (comportamento de produção inalterado).
- `PATH` no crontab é obrigatório: o AWS CLI v2 foi instalado em `/usr/local/bin` (o PATH padrão do cron não o vê).
- Credencial: a instance role `mobbs-delivery-hml-ec2-role` (nenhuma chave gravada no servidor) — testado
  gravar/listar/ler/apagar em `backups/mongodb/`.
- O bucket `mobbs-delivery-images-hml` tem o mesmo bloco `DenyPublicBackups` (backup sem login → 403; imagens → 200).
- O servidor de hml costuma ficar **desligado**: o cron só roda nos dias em que ele está ligado às 6h UTC (3h de Brasília).
- Teste de restore em 01/12/2026: backup `mobbs-delivery_2026-12-01_18-38-54.archive.gz` restaurado num `mongo:7`
  descartável — 60 coleções, 555 documentos (44 pedidos, 3 restaurantes), igual ao banco de hml no momento.

## Configurar num servidor novo

Depois de clonar/atualizar o repo em `/home/ubuntu/mobbs-delivery-bff` no servidor:

```bash
chmod +x /home/ubuntu/mobbs-delivery-bff/scripts/backup-mongo.sh
crontab -e
# adicionar a linha:
# 0 6 * * * /home/ubuntu/mobbs-delivery-bff/scripts/backup-mongo.sh >> /home/ubuntu/backup-mongo.log 2>&1
```

Rodar uma vez manualmente pra confirmar que não tem erro antes de confiar no cron:

```bash
/home/ubuntu/mobbs-delivery-bff/scripts/backup-mongo.sh
tail -f /home/ubuntu/backup-mongo.log
```

## Restaurar um backup

**Nunca restaure direto por cima do container de produção** (`mobbs-delivery-bff-mongo-1`) sem
necessidade real — `mongorestore` sem `--drop` mescla em vez de substituir, o que pode deixar o
banco num estado inconsistente. Pra testar/auditar um backup, restaure num container descartável
primeiro (passo a passo abaixo). Só restaure por cima da produção numa recuperação de desastre de
verdade, com o time ciente.

```bash
# 1. Baixa o backup desejado do S3 (listar: aws s3 ls s3://mobbs-delivery-images/backups/mongodb/)
aws s3 cp s3://mobbs-delivery-images/backups/mongodb/mobbs-delivery_<timestamp>.archive.gz /tmp/restore.archive.gz

# 2. Sobe um Mongo descartável, isolado da produção (sem publicar porta, sem volume nomeado)
docker run -d --rm --name mongo-restore-check mongo:7

# 3. Copia o dump pro container e restaura
docker cp /tmp/restore.archive.gz mongo-restore-check:/tmp/restore.archive.gz
docker exec mongo-restore-check mongorestore --archive=/tmp/restore.archive.gz --gzip

# 4. Confere (ajuste a coleção/contagem esperada conforme o que você sabe que deveria estar lá)
docker exec mongo-restore-check mongosh --quiet mobbs-delivery --eval \
  'db.getCollectionNames().length + " coleções, " + db.restaurant.countDocuments() + " restaurante(s)"'

# 5. Derruba o container descartável (--rm já remove ao parar) e limpa o arquivo local
docker stop mongo-restore-check
rm /tmp/restore.archive.gz
```

Pra restaurar de verdade por cima da produção (recuperação de desastre), troque o passo 2 por
apontar pro Mongo real (`docker exec mobbs-delivery-bff-mongo-1 mongorestore --drop ...` com as
credenciais do `.env`) — com o BFF parado antes (`docker compose stop api`) pra ninguém escrever
no banco durante a restauração.

## Teste de restore já realizado

09/11/2026 — restaurado o backup `mobbs-delivery_2026-11-09_18-19-47.archive.gz` num container
`mongo:7` descartável, isolado (`mongo-restore-check`), sem tocar na produção — confirmado depois
que o `mobbs-delivery-bff-mongo-1` real manteve o mesmo uptime (2 semanas) do início ao fim do
teste. **2270 documentos restaurados, 0 falhas.** Contagem por coleção bateu exatamente com o que
o `mongodump` daquele backup reportou (`restaurant`: 1, `customer`: 64, `order`: 140, `payment`:
102, `cashMovementEntry`: 173, `restauranttable`: 107, `product`: 32, `subscriptionEvent`: 1467,
`customer_balance`: 15). Container de teste e arquivo local removidos ao final.

Ressalva: a criação do índice único de `customer_balance` deu timeout nesse teste (t3.micro sob
carga, recurso do container descartável, não da produção) — os 15 documentos da coleção
restauraram normalmente, só o índice não foi recriado a tempo. Não compromete o backup em si (os
dados estão lá), mas, numa restauração de disaster recovery de verdade, vale rodar
`mongorestore` com mais memória disponível (ou `--numParallelCollections=1`) e conferir os índices
depois (`db.getCollectionInfos()` / `db.<collection>.getIndexes()`) antes de liberar o BFF pra
escrever no banco restaurado.
