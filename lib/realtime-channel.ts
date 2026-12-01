// Supabase reuses channels by topic. Async cleanup may still be closing an old
// subscription when React mounts the next effect, so each lifetime needs its own topic.
export function realtimeChannelName(scope:string){return `${scope}:${globalThis.crypto.randomUUID()}`}
