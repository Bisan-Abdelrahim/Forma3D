// Supabase Edge entry point; application frontend remains plain JavaScript.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { invitationHandler } from './handler.js';

Deno.serve(invitationHandler({env:Deno.env.toObject(),createClient}));
