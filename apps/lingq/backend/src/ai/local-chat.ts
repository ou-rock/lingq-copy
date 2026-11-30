export const LOCAL_CHAT_ID = 'local-chat';
export const LOCAL_CHAT_LABEL = '本地模型';

export function localChatSelected(): boolean {
  return process.env.LANGROCK_CHAT_MODE?.trim().toLowerCase() === 'local';
}

/** Only server environment is authoritative; never take an endpoint from a request. */
export function localChatConfig() {
  const base = process.env.LANGROCK_LOCAL_CHAT_BASE_URL?.trim();
  const model = process.env.LANGROCK_LOCAL_CHAT_MODEL?.trim();
  if (!base || !model) return null;
  try {
    const url = new URL(base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    const prefix = url.pathname.replace(/\/+$/, '');
    url.pathname = (prefix.endsWith('/v1') ? prefix : prefix + '/v1') + '/chat/completions';
    return { url: url.href, model, apiKey: process.env.LANGROCK_LOCAL_CHAT_API_KEY?.trim() };
  } catch {
    return null;
  }
}
