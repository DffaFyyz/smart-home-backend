const readSpeechServiceUrl = () => {
   const value = process.env.SPEECH_SERVICE_URL?.trim() || 'http://127.0.0.1:8001';
   const url = URL.parse(value);
   if (
      !url ||
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
   ) {
      throw new Error(
         'SPEECH_SERVICE_URL must be an HTTP(S) URL without credentials, query, or fragment',
      );
   }
   return url.href.replace(/\/+$/, '');
};

const timeoutMs = Number(process.env.SPEECH_SERVICE_TIMEOUT_MS ?? 30_000);
if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
   throw new Error(
      'SPEECH_SERVICE_TIMEOUT_MS must be a positive integer in milliseconds',
   );
}

export const speechService = { url: readSpeechServiceUrl(), timeoutMs };
