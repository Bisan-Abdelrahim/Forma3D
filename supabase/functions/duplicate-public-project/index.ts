import {createClient} from 'npm:@supabase/supabase-js@2.119.2';
import {duplicateHandler} from './handler.js';
Deno.serve(duplicateHandler({env:Deno.env.toObject(),createClient}));
