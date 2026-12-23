import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';

const defaults = {
  gemini: 'gemini-3.1-flash-lite',
  groq: 'openai/gpt-oss-20b',
};
type Provider = keyof typeof defaults;
export type Engine = { provider: Provider; model: string };

export function engine(): Engine {
  const name = process.env.AI_PROVIDER?.trim().toLowerCase() || 'gemini';
  if (!Object.hasOwn(defaults, name))
    throw new ServiceUnavailableException(
      'Invalid AI_PROVIDER. Choose gemini or groq.',
    );
  const provider = name as Provider;
  const model =
    process.env[provider.toUpperCase() + '_MODEL']?.trim() ||
    defaults[provider];
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(model) ||
    (provider === 'gemini' && !/^[\w.-]+$/.test(model))
  )
    throw new ServiceUnavailableException('Invalid model name.');
  return { provider, model };
}

export function requireKey({ provider }: Engine) {
  const variable = provider.toUpperCase() + '_API_KEY';
  const key = process.env[variable]?.trim();
  if (!key)
    throw new ServiceUnavailableException(
      'Set ' + variable + ' in the API environment.',
    );
  return key;
}

type Prompt = { instructions: string; input: string; schema: object };
type Request = { url: string; headers: Record<string, string>; body: object };
type Adapter = (model: string, key: string, prompt: Prompt) => Request;

function messages(p: Prompt) {
  return [
    { role: 'system', content: p.instructions },
    { role: 'user', content: p.input },
  ];
}
function groqChat(url: string): Adapter {
  return (model, key, p) => ({
    url,
    headers: { Authorization: 'Bearer ' + key },
    body: {
      model,
      messages: messages(p),
      max_completion_tokens: 2048,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'explanation', strict: true, schema: p.schema },
      },
    },
  });
}
const adapters: Record<Provider, Adapter> = {
  gemini: (model, key, p) => ({
    url:
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      model +
      ':generateContent',
    headers: { 'x-goog-api-key': key },
    body: {
      systemInstruction: { parts: [{ text: p.instructions }] },
      contents: [{ role: 'user', parts: [{ text: p.input }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: p.schema,
        maxOutputTokens: 4096,
      },
    },
  }),
  groq: groqChat('https://api.groq.com/openai/v1/chat/completions'),
};

type Reply = {
  candidates?: {
    finishReason: string;
    content?: { parts?: { thought?: boolean; text?: string }[] };
  }[];
  choices?: {
    finish_reason: string;
    message: { refusal?: string; content?: string };
  }[];
};
function extract(provider: Provider, data: Reply) {
  if (provider === 'gemini') {
    const c = data.candidates?.[0];
    if (c?.finishReason === 'STOP')
      return c.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text)
        .join('');
  } else {
    const c = data.choices?.[0];
    if (c?.finish_reason === 'stop' && !c.message.refusal)
      return c.message.content;
  }
  throw new BadGatewayException(
    provider + ' returned a blocked or incomplete answer.',
  );
}

export async function complete(e: Engine, p: Prompt): Promise<unknown> {
  const request = adapters[e.provider](e.model, requireKey(e), p);
  const response = await fetch(request.url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
    headers: { ...request.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(request.body),
  });
  if (response.status === 429)
    throw new ServiceUnavailableException(
      e.provider +
        ' quota or rate limit reached. Try later. No provider switch was attempted.',
    );
  if (!response.ok)
    throw new BadGatewayException(
      e.provider +
        ' returned HTTP ' +
        response.status +
        '. Check model, credentials and access.',
    );
  const text = extract(e.provider, await response.json());
  if (!text) throw new BadGatewayException('Empty AI response.');
  return JSON.parse(text);
}
