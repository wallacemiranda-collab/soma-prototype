# Assinatura do envio de lembretes

Este é apenas um modelo para revisão. Não execute nem crie um cron nesta etapa.
Ele substitui o cabeçalho com token bruto por uma assinatura de curta duração.

## Formato

- `ts`: minutos inteiros desde 1970-01-01 UTC, em texto decimal.
- Mensagem assinada: `endo-reminder-dispatch-v2:<ts>`.
- Assinatura: HMAC-SHA256 da mensagem com o segredo `endo_reminder_dispatch_token`, em hexadecimal minúsculo.
- O despachante aceita o minuto do relógio atual, o anterior ou o seguinte para tolerar diferença entre os relógios do banco e da função. Repetições dentro da janela são aceitas; os claims no banco continuam idempotentes.

## Corpo futuro do cron

O segredo é lido do Vault dentro da instrução e não faz parte dos cabeçalhos enviados. O único valor de autenticação colocado na fila do `pg_net` é a assinatura temporária.

```sql
with dispatch_auth as materialized (
  select
    floor(extract(epoch from date_trunc('minute', statement_timestamp())) / 60)::bigint::text as ts,
    (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'endo_reminder_dispatch_token'
    ) as secret
)
select net.http_post(
  url := 'https://ctcsolobseerqnddahun.supabase.co/functions/v1/endo-reminder-dispatch-v2',
  headers := jsonb_build_object(
    'content-type', 'application/json',
    'x-endo-dispatch-ts', dispatch_auth.ts,
    'x-endo-dispatch-sig', encode(
      extensions.hmac(
        convert_to('endo-reminder-dispatch-v2:' || dispatch_auth.ts, 'UTF8'),
        convert_to(dispatch_auth.secret, 'UTF8'),
        'sha256'
      ),
      'hex'
    )
  ),
  body := '{}'::jsonb
)
from dispatch_auth
where dispatch_auth.secret is not null;
```

Quando aprovado, esse corpo poderá ser usado dentro de `cron.schedule`. Não leia
`net.http_request_queue`: ela contém os cabeçalhos de transporte enquanto a
requisição aguarda envio.

## Rotação, sem executar agora

Antes de criar o cron, Wallace deve autorizar separadamente a rotação do
segredo da homologação. Atualize somente o valor do secret
`endo_reminder_dispatch_token` no Vault da homologação; não o imprima, não o
coloque em arquivo, chat ou cabeçalho do `pg_net`. A função existente lê esse
valor do Vault em cada chamada, então o novo HMAC passa a usar o valor atualizado
sem copiá-lo para o código. Faça uma chamada de validação apenas depois de
revisar o mecanismo e com autorização específica. Mantenha o cron antigo
inativo e a produção intocada.

## Conferência da chave VAPID pública

Antes de habilitar inscrições de aparelhos, confira que
`VITE_REMINDER_VAPID_PUBLIC_KEY` coincide com o secret público
`endo_reminder_vapid_public_key` da homologação. A chave privada nunca deve ser
consultada no cliente ou incluída em logs, testes de navegador ou artefatos de
revisão.
