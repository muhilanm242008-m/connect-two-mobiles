import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';
import { planFor } from './plans.js';
export const supabase = config.supabaseUrl && config.supabaseKey
  ? createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: false } }) : null;

// Returns { userId, plan } for a Supabase access token, or a free anonymous identity.
export async function identify(token) {
  if (!supabase || !token) return { userId: null, plan: 'free' };
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return { userId: null, plan: 'free' };
    const { data: p } = await supabase.from('profiles').select('plan, plan_expires_at').eq('id', data.user.id).maybeSingle();
    let plan = p?.plan || 'free';
    if (plan !== 'free' && p?.plan_expires_at && new Date(p.plan_expires_at) < new Date()) plan = 'free';
    return { userId: data.user.id, plan };
  } catch { return { userId: null, plan: 'free' }; }
}
