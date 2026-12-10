-- The user's own Ollama / LM Studio as keyless Space Gateway key pools (plan clipboard:ProxdWUf5jYV step 1α). Widens the two provider CHECKs of 0434.
ALTER TABLE space_gateway_accounts DROP CONSTRAINT IF EXISTS space_gateway_accounts_provider_check,
  ADD CONSTRAINT space_gateway_accounts_provider_check CHECK (provider IN ('CODEX','CLAUDE','ANTIGRAVITY','COPILOT','OPENAI_API','ANTHROPIC_API','DEEPSEEK',
    'OPENROUTER','GOOGLE_AI','KIMI','QWEN','GROQ','NVIDIA','CLOUDFLARE_AI','ADAPTION','AMD_TOKEN_LAB','INCEPTION','JINA','MIXEDBREAD','AGENTROUTER','FREEAI','AZURE_OPENAI','ZAI','SILICONFLOW','OVH','MISTRAL',
    'BEDROCK','VERTEX','LOCAL','OLLAMA','LMSTUDIO'));
ALTER TABLE space_gateway_sticky_bindings DROP CONSTRAINT IF EXISTS space_gateway_sticky_bindings_provider_check,
  ADD CONSTRAINT space_gateway_sticky_bindings_provider_check CHECK (provider IN ('CODEX','CLAUDE','ANTIGRAVITY','COPILOT','OPENAI_API','ANTHROPIC_API','DEEPSEEK',
    'OPENROUTER','GOOGLE_AI','KIMI','QWEN','GROQ','NVIDIA','CLOUDFLARE_AI','ADAPTION','AMD_TOKEN_LAB','INCEPTION','JINA','MIXEDBREAD','AGENTROUTER','FREEAI','AZURE_OPENAI','ZAI','SILICONFLOW','OVH','MISTRAL',
    'BEDROCK','VERTEX','LOCAL','OLLAMA','LMSTUDIO'));
