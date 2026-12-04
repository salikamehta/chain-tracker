import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
export const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

// One Claude call that must return JSON matching `schema`.
export async function askJSON({ system, messages, schema, effort = 'low', maxTokens = 4000 }) {
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort, format: { type: 'json_schema', schema } },
    // If a safety check declines a request, the API retries it on a suitable model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  });
  if (res.stop_reason === 'refusal') throw new Error('Claude declined this request');
  if (res.stop_reason === 'max_tokens') throw new Error('Claude ran out of room to answer');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(text);
}

// Helper: JSON-schema object where every listed property is required
export const obj = props => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
export const nullable = t => ({ type: [t, 'null'] });
