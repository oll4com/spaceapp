-- Plan clipboard:eGnPLOrIPPAU Φ6 (16): the free or granted Space Gateway pool a Vault key joins is typed in `gateway_provider`; the code never reads the words of `label` again.
-- Keys already kept: filled once, here, by the label words the code used until now. A label naming two providers stays null, as before.
ALTER TABLE vault_handoff_keys ADD COLUMN IF NOT EXISTS gateway_provider text;
UPDATE vault_handoff_keys k SET gateway_provider = named.provider
  FROM (SELECT v.id, min(p.provider) AS provider FROM vault_handoff_keys v JOIN (VALUES
      ('INCEPTION', '\yinception\y|\ymercury\y'), ('JINA', '\yjina\y'), ('MIXEDBREAD', '\ymixedbread\y|\ymxbai\y'), ('AGENTROUTER', '\yagent ?router\y'),
      ('FREEAI', '\yfree\.ai\y|\yfreeai\y'), ('AZURE_OPENAI', '\yazure openai\y|\yaoai\y'), ('ZAI', '\yz\.ai\y|\yzai\y|\yzhipu\y'), ('SILICONFLOW', '\ysilicon ?flow\y'),
      ('MISTRAL', '\ymistral\y|\ycodestral\y'), ('BEDROCK', '\ybedrock\y'), ('VERTEX', '\yvertex\y'), ('ADAPTION', '\yadaption\y'), ('AMD_TOKEN_LAB', '\yamd\y|token ?lab'),
      ('GROQ', '\ygroq\y'), ('NVIDIA', '\ynvidia\y|\ynvapi\y'), ('CLOUDFLARE_AI', '\ycloudflare\y.*\y(workers ai|ai)\y'), ('GOOGLE_AI', '(?<![./~])\ygemini\y|\yai studio\y')
    ) AS p(provider, words) ON v.label ~* p.words GROUP BY v.id HAVING count(*) = 1) named
  WHERE named.id = k.id AND k.gateway_provider IS NULL;
