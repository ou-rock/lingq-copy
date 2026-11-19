/**
 * Test environment setup.
 *
 * The LLM client skips providers that have no credentials, so tests that stub
 * `fetch` still need a key present or the request is rejected before any call is
 * made. These are placeholders — every test stubs the network.
 */
process.env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'sk-test-placeholder';
process.env.ARK_API_KEY = process.env.ARK_API_KEY || 'ark-test-placeholder';
