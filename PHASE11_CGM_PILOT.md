# Fase 11 — piloto limitado de glicose importada

## Escopo

- O fluxo principal aceita o relatório PDF AGP do LibreView. O PDF.js lê texto da primeira página no navegador, sem OCR nem envio a serviço de IA. Layouts reconhecidos em português e inglês salvam período, tempo ativo, faixas, glicose média, GMI, CV e dispositivo.
- O PDF original fica em bucket privado, sob autorização separada. Nome, nascimento, telefone e clínica não são copiados para as métricas nem para o caminho do arquivo. O paciente pode conferir o PDF, revogar o acesso profissional e excluir anexos e métricas.
- Layouts não reconhecidos ficam apenas como anexo. Uso do sensor abaixo de 70% continua visível com aviso.
- CSV é uma opção avançada: o arquivo original é lido no navegador e descartado; só leituras normalizadas são persistidas. Curvas individuais e sobreposição com refeições/GLP-1 não são produzidas pelo PDF.
- A tela não faz monitoramento em tempo real, alarmes, interpretação clínica ou recomendações. Bombas e outros fabricantes não estão incluídos.
- A consulta profissional exige convite ativo, compartilhamento vigente do paciente, autorização clínica do módulo Diabetes e autorização específica para PDF. Leituras são paginadas e auditadas; o profissional não consulta as tabelas diretamente.
- Convites são por conta e papel, têm validade e podem ser revogados. A lista privada não guarda e-mails, não é legível por clientes e não possui políticas de acesso do navegador. O histórico registra concessões, renovações e revogações.
- O histórico de CSV é limitado a 25.000 leituras por paciente. Importações maiores são rejeitadas sem gravação parcial.

## Ambientes

- **Homologação:** projeto `ctcsolobseerqnddahun`, apenas contas sintéticas. Não usar credenciais nem relatórios de pacientes reais.
- **Produção:** projeto oficial `trlwhngxqfgksiponpzk`. A aplicação só ativa o piloto quando o build Vercel é `production`, o Supabase URL é exatamente o projeto oficial e a variável `ENDO_CGM_PILOT_PRODUCTION_ENABLED` está ativa. Pré-visualizações e builds locais não herdam essa ativação.
- Nunca promover a prévia de homologação para produção. A implantação oficial deve ser reconstruída na branch de produção com as variáveis próprias de produção.
- PDFs são lidos por Edge Function autenticada. No projeto oficial, CORS permite apenas os domínios oficiais Endo+ ou uma origem adicional explicitamente configurada; domínios de prévia não são permitidos.

## Convite manual no piloto inicial

1. A pessoa cria sua conta no endereço oficial e confirma que seu perfil está completo.
2. O responsável clínico escolhe a conta em Supabase > Authentication > Users e copia o UUID. Não copie e-mails nem dados clínicos para arquivos ou conversas.
3. No SQL Editor do projeto oficial, conceda acesso com expiração. Repita uma vez para o paciente e, separadamente, para cada profissional autorizado:

```sql
insert into endo_private.cgm_pilot_participants
  (user_id, participant_role, expires_at)
values
  ('SUBSTITUA-PELO-UUID-DA-CONTA'::uuid, 'patient', now() + interval '30 days')
on conflict (user_id, participant_role) do update
set granted_at = now(), expires_at = excluded.expires_at, revoked_at = null;
```

O convite só habilita a área do piloto. Não substitui a autorização explícita do paciente no app, o compartilhamento com o médico, a autorização do módulo Diabetes ou a autorização específica para armazenar PDF. Para revogar um convite:

```sql
update endo_private.cgm_pilot_participants
set revoked_at = now()
where user_id = 'SUBSTITUA-PELO-UUID-DA-CONTA'::uuid
  and participant_role = 'patient'
  and revoked_at is null;
```

Não grave UUIDs de participantes reais no repositório. Conceda papel `professional` somente a profissionais convidados; o código continua exigindo CRM e as permissões do paciente.

## Verificações

- Testes automatizados cobrem parser PDF sintético em português/inglês, formato não reconhecido, dados incompletos, pouco uso do sensor, consentimentos independentes, acesso médico, exclusão, auditoria, limite de histórico e convite com papel, expiração e revogação.
- O build da homologação exige a URL e chave pública do projeto de teste. O build de produção exige a URL oficial e uma chave pública; nenhum segredo pode usar prefixo `VITE_`.
- A organização Supabase está no plano gratuito e o Auth ainda sinaliza a proteção contra senhas vazadas desativada. A documentação do Supabase informa que essa proteção requer o plano Pro ou superior. Não adicione participantes reais até a proteção ser habilitada após a decisão do responsável sobre o plano. A verificação de segurança também mostra tabelas privadas sem políticas de cliente (bloqueio intencional/default-deny).
- O responsável clínico confirmou em 29/11/2026 a revisão clínica das métricas, o texto de consentimento e privacidade/retenção e os testes em iPhone/Safari e Android/Chrome.

Esta configuração é um piloto limitado, com importação não contínua. Não usar para urgências, alertas ou decisões terapêuticas automáticas.
