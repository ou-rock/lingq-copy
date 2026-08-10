/**
 * Test environment setup.
 *
 * The LLM client skips providers that have no credentials, so tests that stub
 * `fetch` still need a key present or the request is rejected before any call is
 * made. These are placeholders — every test stubs the network.
 */
process.env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'sk-test-placeholder';
process.env.ARK_API_KEY = process.env.ARK_API_KEY || 'ark-test-placeholder';
process.env.LING1T_API_KEY = process.env.LING1T_API_KEY || 'ling1t-test-placeholder';

// Isolate tests from any Anthropic-compatible env inherited from the host
// process (e.g. a Claude Code session exports ANTHROPIC_AUTH_TOKEN /
// ANTHROPIC_BASE_URL). Without this the Anthropic provider would be active and
// shadow DeepSeek/Ark in the provider list, making these tests non-deterministic.
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.ANTHROPIC_BASE_URL;
delete process.env.ANTHROPIC_MODEL_FLASH;
delete process.env.ANTHROPIC_MODEL_PRO;
