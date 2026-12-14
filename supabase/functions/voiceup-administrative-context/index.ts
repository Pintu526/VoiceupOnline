import { corsHeaders } from '../_shared/voiceup.ts';
import { requireAdministrativeSession } from '../_shared/administrativeSessionAccess.ts';
import { administrativeContext } from '../_shared/administrativeContext.ts';

Deno.serve((req) => administrativeContext(req, scope => requireAdministrativeSession(req, scope), corsHeaders));
