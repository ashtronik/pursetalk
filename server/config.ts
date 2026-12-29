/** Where everything is. An empty address means "not set up": the app still works and uses its next best way. */
export interface Config {
  appUrl: string;
  deepgram: string;
  pinecone: string;
  pineconeIndex: string;
  box: string;
  /** Calls that need the secret key go through Fly's gateway, which adds it. */
  workos: string;
  /** Sign-in itself needs no secret (PKCE), so it goes straight to WorkOS. */
  workosApi: string;
  workosClient: string;
  gemini: string;
  openrouter: string;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const read = (name: string, otherwise = "") => (env[name] ?? otherwise).replace(/\/+$/, "");
  return {
    appUrl: read("APP_URL", "http://localhost:8080"), deepgram: read("DEEPGRAM_URL"), pinecone: read("PINECONE_URL"), pineconeIndex: read("PINECONE_INDEX", "money-guardian"), box: read("BOX_URL"),
    workos: read("WORKOS_URL"), workosApi: read("WORKOS_API", "https://api.workos.com"), workosClient: read("WORKOS_CLIENT_ID"), gemini: read("GEMINI_URL"), openrouter: read("OPENROUTER_URL"),
  };
}
