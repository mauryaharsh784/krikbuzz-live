// Explicit local demo mode for testing without a hosted AI provider.
if (process.env.NODE_ENV === 'production') throw new Error('Use npm start in production.');
process.env.MODERATION_FAIL_MODE = 'rules';
console.log('Demo mode: basic chat filter when AI is unavailable.');
await import('../server/index.ts');
export {};
